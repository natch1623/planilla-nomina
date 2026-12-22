-- Valida cada registro que guarda una cuenta con permisos por sección
-- (asistencia, costos). Antes solo se comprobaba que llegara una lista: un
-- registro mal formado quedaba guardado y `decodeStoredData` (src/store.ts)
-- se negaba a abrir la empresa en los demás equipos.
--
-- No modifica datos ni revisiones: solo reemplaza funciones. Se puede volver a
-- correr. Requiere 20261022143152_data_integrity.sql.
--
-- Dos clases de regla:
--   1. Lo que impediría abrir la empresa (sin id, fecha que no es AAAA-MM-DD,
--      colaborador inexistente, monto que no es positivo, adjunto sin
--      archivo…) se rechaza en todo registro nuevo o modificado.
--   2. Lo que la app sí abre pero no debería entrar (31 de febrero, 25:99,
--      textos enormes, montos absurdos, ids repetidos) se rechaza solo si es
--      nuevo: si ese registro ya tenía ese mismo valor, se deja pasar para no
--      bloquear a nadie por datos anteriores.
-- Un registro idéntico al ya guardado no se vuelve a revisar.
-- Los campos opcionales pueden faltar: `normalizeData` los completa.

-- ---------------------------------------------------------------------
-- Piezas
-- ---------------------------------------------------------------------

-- Misma clave de siempre (2026-09-1), sin convertir a fecha: un 31 de febrero
-- guardado antes hacía fallar cualquier guardado. Igual que periodKeyForDate.
create or replace function public.period_key(p_date text)
returns text language sql immutable set search_path = '' as $$
  select case when p_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    then left(p_date, 7) || case when right(p_date, 2)::int <= 15 then '-1' else '-2' end
    else '' end
$$;

create or replace function planilla_private.is_real_date(p_date text)
returns boolean language sql immutable set search_path = '' as $$
  select case when p_date ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' then
    left(p_date, 4)::int >= 1 and right(p_date, 2)::int <= case substr(p_date, 6, 2)::int
      when 2 then case when left(p_date, 4)::int % 4 = 0
        and (left(p_date, 4)::int % 100 <> 0 or left(p_date, 4)::int % 400 = 0) then 29 else 28 end
      when 4 then 30 when 6 then 30 when 9 then 30 when 11 then 30
      else 31 end
    else false end
$$;

-- Fecha y hora ISO, como la escribe `toISOString()`.
create or replace function planilla_private.is_real_timestamp(p_at text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_at ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9]([.][0-9]{1,9})?)?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])?$'
    and planilla_private.is_real_date(left(p_at, 10)), false)
$$;

-- Texto con algo más que espacios, contando los mismos que `trim()` de JS.
create or replace function planilla_private.has_text(p_value jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(p_value) = 'string' and btrim(p_value #>> '{}',
    E' \t\n\r\f\u000b\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff') <> '', false)
$$;

-- ¿El registro ya guardado con ese id tenía este mismo valor? `p_old` es la
-- lista de registros guardados con el id de `p_new` (null si es nuevo).
create or replace function planilla_private.unchanged(p_new jsonb, p_old jsonb, p_field text)
returns boolean language sql immutable set search_path = '' as $$
  select exists(select 1 from jsonb_array_elements(coalesce(p_old, '[]')) o
    where o -> p_field = p_new -> p_field)
$$;

create or replace function planilla_private.check_id(p_new jsonb, p_where text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(p_new) is distinct from 'object' then
    raise exception '%: no es un registro válido', p_where;
  end if;
  if jsonb_typeof(p_new -> 'id') is distinct from 'string' or p_new ->> 'id' = '' or length(p_new ->> 'id') > 200 then
    raise exception '%: falta un identificador válido', p_where;
  end if;
end $$;

create or replace function planilla_private.check_text(p_new jsonb, p_old jsonb, p_field text, p_max int, p_where text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if coalesce(jsonb_typeof(p_new -> p_field), 'null') = 'null' then return; end if;
  if jsonb_typeof(p_new -> p_field) <> 'string' then
    raise exception '%: el campo % debe ser texto', p_where, p_field;
  end if;
  if length(p_new ->> p_field) > p_max and not planilla_private.unchanged(p_new, p_old, p_field) then
    raise exception '%: el campo % es demasiado largo (máximo % caracteres)', p_where, p_field, p_max;
  end if;
end $$;

-- El tope evita números que JSON admite y JavaScript lee como Infinity.
create or replace function planilla_private.check_number(p_new jsonb, p_old jsonb, p_field text, p_where text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if coalesce(jsonb_typeof(p_new -> p_field), 'null') = 'null' then return; end if;
  if jsonb_typeof(p_new -> p_field) <> 'number' then
    raise exception '%: el campo % debe ser un número', p_where, p_field;
  end if;
  if abs((p_new ->> p_field)::numeric) > 1e12 and not planilla_private.unchanged(p_new, p_old, p_field) then
    raise exception '%: el campo % está fuera de rango', p_where, p_field;
  end if;
end $$;

create or replace function planilla_private.check_choice(p_new jsonb, p_field text, p_allowed text[], p_where text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if coalesce(jsonb_typeof(p_new -> p_field), 'null') = 'null' then return; end if;
  if jsonb_typeof(p_new -> p_field) <> 'string' or not (p_new ->> p_field = any(p_allowed)) then
    raise exception '%: el campo % tiene un valor no permitido', p_where, p_field;
  end if;
end $$;

create or replace function planilla_private.check_boolean(p_new jsonb, p_field text, p_where text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if coalesce(jsonb_typeof(p_new -> p_field), 'null') not in ('null', 'boolean') then
    raise exception '%: el campo % debe ser verdadero o falso', p_where, p_field;
  end if;
end $$;

create or replace function planilla_private.check_date(p_new jsonb, p_old jsonb, p_where text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(p_new -> 'date') is distinct from 'string'
    or p_new ->> 'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or not (planilla_private.is_real_date(p_new ->> 'date') or planilla_private.unchanged(p_new, p_old, 'date')) then
    raise exception '%: la fecha no es válida', p_where;
  end if;
end $$;

-- Un id repetido solo se admite si ya estaba repetido otras tantas veces.
create or replace function planilla_private.check_unique_ids(p_new jsonb, p_old jsonb, p_where text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if exists(
    select 1 from (select e ->> 'id' as id, count(*) as n from jsonb_array_elements(p_new) e group by 1 having count(*) > 1) d
    where d.n > (select count(*) from jsonb_array_elements(coalesce(p_old, '[]')) o where o ->> 'id' = d.id)
  ) then
    raise exception '%: hay identificadores repetidos', p_where;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Un registro de cada tipo
-- ---------------------------------------------------------------------
create or replace function planilla_private.check_attachments(p_new jsonb, p_old jsonb, p_where text)
returns void language plpgsql immutable set search_path = '' as $$
declare
  a jsonb;
  v_old jsonb;
begin
  if not (p_new ? 'attachments') then return; end if;
  if jsonb_typeof(p_new -> 'attachments') <> 'array' then
    raise exception '%: los adjuntos no son una lista', p_where;
  end if;
  -- Adjuntos que ya tenía este registro, para tolerar sus valores.
  select jsonb_agg(x) into v_old
    from jsonb_array_elements(coalesce(p_old, '[]')) o,
         jsonb_array_elements(case when jsonb_typeof(o -> 'attachments') = 'array' then o -> 'attachments' else '[]' end) x;
  if jsonb_array_length(p_new -> 'attachments') > greatest(20, coalesce(jsonb_array_length(v_old), 0)) then
    raise exception '%: demasiados adjuntos', p_where;
  end if;
  for a in select value from jsonb_array_elements(p_new -> 'attachments') loop
    perform planilla_private.check_id(a, p_where || ', adjunto');
    perform planilla_private.check_text(a, v_old, 'name', 1000, p_where || ', adjunto');
    perform planilla_private.check_text(a, v_old, 'mime', 500, p_where || ', adjunto');
    perform planilla_private.check_text(a, v_old, 'path', 1000, p_where || ', adjunto');
    perform planilla_private.check_text(a, v_old, 'url', 10000, p_where || ', adjunto');
    -- El archivo incrustado solo cuenta para el tamaño total de la sección.
    perform planilla_private.check_text(a, v_old, 'dataUrl', 2147483647, p_where || ', adjunto');
    perform planilla_private.check_number(a, v_old, 'size', p_where || ', adjunto');
    if not (coalesce(a ->> 'dataUrl', '') like 'data:%' or coalesce(a ->> 'path', '') <> ''
      or coalesce(a ->> 'url', '') ~* '^https?://') then
      raise exception '%: un adjunto no indica dónde está el archivo', p_where;
    end if;
  end loop;
end $$;

create or replace function planilla_private.check_time_entry(p_new jsonb, p_old jsonb, p_employees text[], p_where text)
returns void language plpgsql immutable set search_path = '' as $$
declare
  f text;
begin
  if jsonb_typeof(p_new -> 'employeeId') is distinct from 'string' or not (p_new ->> 'employeeId' = any(p_employees)) then
    raise exception '%: el colaborador ya no existe en la empresa', p_where;
  end if;
  perform planilla_private.check_choice(p_new, 'dayType',
    array['trabajo','feriado','vacaciones','incapacidad','ausencia','descanso'], p_where);
  foreach f in array array['entryTime','exitTime'] loop
    perform planilla_private.check_text(p_new, p_old, f, 5, p_where);
    -- Vacía es válida: el día queda pendiente de completar.
    if coalesce(p_new ->> f, '') !~ '^(([01][0-9]|2[0-3]):[0-5][0-9])?$'
      and not planilla_private.unchanged(p_new, p_old, f) then
      raise exception '%: la hora no es válida', p_where;
    end if;
  end loop;
  perform planilla_private.check_boolean(p_new, 'lunchBreak', p_where);
  perform planilla_private.check_number(p_new, p_old, 'lunchDuration', p_where);
  perform planilla_private.check_number(p_new, p_old, 'overtimeRate', p_where);
  perform planilla_private.check_text(p_new, p_old, 'notes', 10000, p_where);
  perform planilla_private.check_attachments(p_new, p_old, p_where);
end $$;

create or replace function planilla_private.check_cost_record(p_list text, p_new jsonb, p_old jsonb, p_where text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_list = 'costs' then
    perform planilla_private.check_date(p_new, p_old, p_where);
    if not planilla_private.has_text(p_new -> 'recipientName') then
      raise exception '%: falta el nombre de la empresa o persona', p_where;
    end if;
    -- Por debajo de 1e-300 JavaScript puede leer cero y descartar el registro.
    if jsonb_typeof(p_new -> 'amount') is distinct from 'number' or (p_new ->> 'amount')::numeric < 1e-300
      or (p_new ->> 'amount')::numeric > 1e300 then
      raise exception '%: el monto debe ser un número mayor que cero', p_where;
    end if;
    perform planilla_private.check_number(p_new, p_old, 'amount', p_where);
    perform planilla_private.check_number(p_new, p_old, 'quantity', p_where);
    perform planilla_private.check_choice(p_new, 'kind', array['cobro','pago'], p_where);
    perform planilla_private.check_text(p_new, p_old, 'recipientName', 1000, p_where);
    perform planilla_private.check_text(p_new, p_old, 'taxId', 1000, p_where);
    perform planilla_private.check_text(p_new, p_old, 'processedBy', 1000, p_where);
    perform planilla_private.check_text(p_new, p_old, 'concept', 10000, p_where);
    perform planilla_private.check_text(p_new, p_old, 'comment', 10000, p_where);
    perform planilla_private.check_text(p_new, p_old, 'createdAt', 100, p_where);
    if coalesce(p_new ->> 'createdAt', '') <> '' and not planilla_private.is_real_timestamp(p_new ->> 'createdAt')
      and not planilla_private.unchanged(p_new, p_old, 'createdAt') then
      raise exception '%: la fecha de registro no es válida', p_where;
    end if;

  elsif p_list = 'costTemplates' then
    if not planilla_private.has_text(p_new -> 'recipientName') then
      raise exception '%: falta el nombre de la empresa o persona', p_where;
    end if;
    perform planilla_private.check_text(p_new, p_old, 'recipientName', 1000, p_where);
    perform planilla_private.check_text(p_new, p_old, 'taxId', 1000, p_where);
    perform planilla_private.check_boolean(p_new, 'hidden', p_where);

  elsif p_list = 'costOperators' then
    if not planilla_private.has_text(p_new -> 'name') then
      raise exception '%: falta el nombre', p_where;
    end if;
    perform planilla_private.check_text(p_new, p_old, 'name', 1000, p_where);
    -- Huella SHA-256 del PIN; nunca el PIN.
    if jsonb_typeof(p_new -> 'pin') is distinct from 'string' or lower(p_new ->> 'pin') !~ '^[0-9a-f]{64}$' then
      raise exception '%: el PIN no está cifrado correctamente', p_where;
    end if;

  elsif p_list = 'costCashCounts' then
    if jsonb_typeof(p_new -> 'at') is distinct from 'string' or p_new ->> 'at' = ''
      or not (planilla_private.is_real_timestamp(p_new ->> 'at') or planilla_private.unchanged(p_new, p_old, 'at')) then
      raise exception '%: la fecha y hora no son válidas', p_where;
    end if;
    perform planilla_private.check_choice(p_new, 'kind', array['apertura','cierre'], p_where);
    perform planilla_private.check_text(p_new, p_old, 'operatorName', 1000, p_where);
    perform planilla_private.check_text(p_new, p_old, 'notes', 10000, p_where);
    perform planilla_private.check_number(p_new, p_old, 'cashOnHand', p_where);
    if (p_new ->> 'cashOnHand')::numeric < 0 and not planilla_private.unchanged(p_new, p_old, 'cashOnHand') then
      raise exception '%: el efectivo no puede ser negativo', p_where;
    end if;
  else
    raise exception 'Lista desconocida: %', p_list;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Guardado de una sección. Mismo contrato que antes: devuelve la revisión
-- nueva, o null si otra persona guardó primero.
-- ---------------------------------------------------------------------
create or replace function public.save_company_section(
  p_company uuid, p_section text, p_payload jsonb, p_expected_revision bigint)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_data      jsonb;
  v_closed    text[];
  v_employees text[];
  v_entries   jsonb;
  v_fields    text[];
  v_new_size  bigint;
  v_old_size  bigint;
  v_rev       bigint;
  v_label     text;
  v_where     text;
  f           text;
  r           record;
begin
  if not (public.can_write_all(p_company) or public.has_section(p_company, p_section)) then
    raise exception 'No tienes permiso para modificar esta sección';
  end if;

  select data into v_data from public.companies
   where id = p_company and revision = p_expected_revision
   for update;
  if v_data is null then
    return null; -- otra persona guardó antes (o la empresa no existe)
  end if;

  if p_section = 'asistencia' then
    if jsonb_typeof(p_payload -> 'timeEntries') is distinct from 'array' then
      raise exception 'Formato de registros inválido';
    end if;
    v_fields := array['timeEntries'];
  elsif p_section = 'costos' then
    if jsonb_typeof(p_payload -> 'costs') is distinct from 'array' then
      raise exception 'Formato de costos inválido';
    end if;
    v_fields := array['costs','costTemplates','costOperators','costCashCounts'];
  else
    raise exception 'Sección desconocida: %', p_section;
  end if;

  -- El navegador guarda como mucho unos 5 millones de caracteres por sitio:
  -- más que eso ya no se abre en ningún equipo. Si lo guardado ya es más
  -- grande, se admite mientras no crezca.
  select coalesce(sum(length((p_payload -> k)::text)), 0) into v_new_size from unnest(v_fields) k;
  if v_new_size > 5000000 then
    select coalesce(sum(length((v_data -> k)::text)), 0) into v_old_size from unnest(v_fields) k;
    if v_new_size > v_old_size then
      raise exception 'Los datos superan el tamaño máximo permitido';
    end if;
  end if;

  if p_section = 'asistencia' then
    -- Los días de quincenas cerradas no se tocan: se conservan los que hay
    -- y se ignora lo que llegue para esas fechas.
    select coalesce(array_agg(c ->> 'key'), '{}') into v_closed
      from jsonb_array_elements(coalesce(v_data -> 'closedPeriods', '[]')) c
     where c ->> 'key' is not null; -- un null haría perder registros abiertos
    -- Solo los colaboradores que la app reconoce al abrir la empresa.
    select coalesce(array_agg(e ->> 'id'), '{}') into v_employees
      from jsonb_array_elements(coalesce(v_data -> 'employees', '[]')) e
     where jsonb_typeof(e -> 'id') = 'string' and e ->> 'id' <> '' and planilla_private.has_text(e -> 'name');

    for r in
      select n.value as e, n.ordinality as pos, o.records as old
        from jsonb_array_elements(p_payload -> 'timeEntries') with ordinality n
        left join (select s ->> 'id' as id, jsonb_agg(s) as records
                     from jsonb_array_elements(coalesce(v_data -> 'timeEntries', '[]')) s group by 1) o
          on o.id = n.value ->> 'id'
       order by n.ordinality
    loop
      if r.old -> 0 = r.e then continue; end if; -- ya estaba guardado tal cual
      v_where := format('Registro de asistencia %s', r.pos);
      perform planilla_private.check_id(r.e, v_where);
      perform planilla_private.check_date(r.e, r.old, v_where);
      if public.period_key(r.e ->> 'date') = any(v_closed) then continue; end if;
      perform planilla_private.check_time_entry(r.e, r.old, v_employees, format('%s (%s)', v_where, r.e ->> 'date'));
    end loop;

    select coalesce(jsonb_agg(e), '[]') into v_entries from (
      select e from jsonb_array_elements(coalesce(v_data -> 'timeEntries', '[]')) e
       where public.period_key(e ->> 'date') = any(v_closed)
      union all
      select e from jsonb_array_elements(p_payload -> 'timeEntries') e
       where not (public.period_key(e ->> 'date') = any(v_closed))
    ) t;
    perform planilla_private.check_unique_ids(v_entries, v_data -> 'timeEntries', 'Registro de asistencia');
    v_data := jsonb_set(v_data, '{timeEntries}', v_entries);

  else
    foreach f in array v_fields loop
      -- Opcionales: un cliente anterior a ellos no los manda y no se tocan.
      if coalesce(jsonb_typeof(p_payload -> f), 'null') = 'null' then continue; end if;
      v_label := case f when 'costs' then 'Movimiento de caja' when 'costTemplates' then 'Nombre frecuente'
        when 'costOperators' then 'Encargada de turno' else 'Arqueo de caja' end;
      if jsonb_typeof(p_payload -> f) <> 'array' then
        raise exception '%: no llegó una lista', v_label;
      end if;
      for r in
        select n.value as e, n.ordinality as pos, o.records as old
          from jsonb_array_elements(p_payload -> f) with ordinality n
          left join (select s ->> 'id' as id, jsonb_agg(s) as records
                       from jsonb_array_elements(coalesce(v_data -> f, '[]')) s group by 1) o
            on o.id = n.value ->> 'id'
         order by n.ordinality
      loop
        if r.old -> 0 = r.e then continue; end if; -- ya estaba guardado tal cual
        v_where := format('%s %s', v_label, r.pos);
        perform planilla_private.check_id(r.e, v_where);
        perform planilla_private.check_cost_record(f, r.e, r.old, v_where);
      end loop;
      perform planilla_private.check_unique_ids(p_payload -> f, v_data -> f, v_label);
      v_data := jsonb_set(v_data, array[f], p_payload -> f, true);
    end loop;
  end if;

  update public.companies set data = v_data
   where id = p_company
  returning revision into v_rev;
  return v_rev;
end $$;

revoke all on function public.save_company_section(uuid, text, jsonb, bigint) from public, anon;
grant execute on function public.save_company_section(uuid, text, jsonb, bigint) to authenticated;
-- Las piezas internas solo las usa save_company_section.
revoke all on all functions in schema planilla_private from public, anon, authenticated;
