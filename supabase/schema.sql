-- =====================================================================
-- Planilla: esquema de la nube (Supabase)
--
-- Pegar completo en Supabase → SQL Editor → Run. Se puede volver a correr
-- cuantas veces haga falta: actualiza lo que ya existe sin borrar datos.
--
-- Modelo:
--   roles            qué puede hacer cada rango (Administrador, Editor, …).
--   companies        una fila por empresa; `data` es el mismo JSON (AppData)
--                    que la app guarda en el navegador.
--   company_members  quién entra a cada empresa y con qué rango.
--
-- Seguridad: la anon key viaja en el sitio público, así que TODA la
-- protección vive aquí. Sin sesión no se lee nada; con sesión, solo las
-- empresas donde uno es miembro y solo lo que su rango permite.
-- =====================================================================


-- ---------------------------------------------------------------------
-- Rangos
--
-- Un rango combina permisos generales y "secciones". Una sección es una
-- parte acotada de la empresa que se puede ver y editar sin recibir el
-- resto (sobre todo sin salarios):
--   asistencia  colaboradores SIN tarifas ni salarios + registro diario
--   costos      lista de pagos a proveedores / terceros
--
-- Para crear un rango nuevo que combine secciones existentes basta con
-- agregar una fila (Table Editor → roles → Insert). Una sección nueva sí
-- requiere programarla aquí (get/save_company_section) y en la app.
-- ---------------------------------------------------------------------
create table if not exists public.roles (
  role            text primary key,
  label           text not null,
  description     text not null default '',
  -- Ve la empresa completa (salarios incluidos).
  reads_all       boolean not null default false,
  -- Modifica la empresa completa.
  writes_all      boolean not null default false,
  -- Agrega y quita personas, borra la empresa de la nube.
  manages_members boolean not null default false,
  -- Secciones que ve y edita aunque no tenga lo anterior.
  sections        text[] not null default '{}',
  sort            int not null default 100
);

alter table public.roles drop constraint if exists roles_sections_check;
alter table public.roles add constraint roles_sections_check
  check (sections <@ array['asistencia', 'costos']::text[]);

-- Rangos de fábrica. Al volver a correr el script se restablecen sus
-- definiciones; los rangos que agregues tú no se tocan.
insert into public.roles (role, label, description, reads_all, writes_all, manages_members, sections, sort) values
  ('owner',      'Administrador', 'Todo, incluido agregar y quitar personas.',                                     true,  true,  true,  '{}',             10),
  ('editor',     'Editor',        'Ve y modifica todos los datos.',                                                true,  true,  false, '{}',             20),
  ('viewer',     'Solo lectura',  'Ve todo, no modifica nada.',                                                    true,  false, false, '{}',             30),
  ('asistencia', 'Asistencia',    'Registra horas en el Registro Diario. No ve salarios, tarifas ni montos.',      false, false, false, '{asistencia}',   40),
  ('costos',     'Caja',          'Registra cobros y pagos en Caja. No ve salarios, registro diario ni dashboard.', false, false, false, '{costos}',       50)
on conflict (role) do update set
  label = excluded.label, description = excluded.description,
  reads_all = excluded.reads_all, writes_all = excluded.writes_all,
  manages_members = excluded.manages_members, sections = excluded.sections,
  sort = excluded.sort;


-- ---------------------------------------------------------------------
-- Empresas y miembros
-- ---------------------------------------------------------------------
create table if not exists public.companies (
  id          uuid primary key default gen_random_uuid(),
  name        text not null default '',
  data        jsonb not null,
  -- Sube en 1 con cada guardado. El cliente guarda "si revision = la que
  -- conozco"; si otra persona guardó antes, no pisa nada y se entera.
  revision    bigint not null default 1,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id) on delete set null,
  -- Copia del correo para poder decir "cambios de fulano" sin leer auth.users.
  updated_by_email text,
  created_by  uuid references auth.users(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);

create table if not exists public.company_members (
  company_id  uuid not null references public.companies(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        text not null default 'editor',
  created_at  timestamptz not null default now(),
  primary key (company_id, user_id)
);

-- El rango tiene que existir en `roles`. (Una versión anterior del script
-- usaba una lista fija; se reemplaza por la referencia a la tabla.)
alter table public.company_members drop constraint if exists company_members_role_check;
alter table public.company_members drop constraint if exists company_members_role_fkey;
alter table public.company_members add constraint company_members_role_fkey
  foreign key (role) references public.roles(role) on update cascade;

create index if not exists company_members_user_idx on public.company_members(user_id);


-- ---------------------------------------------------------------------
-- Revisión, fecha y autor los pone el servidor, no el cliente.
-- ---------------------------------------------------------------------
create or replace function public.companies_before_update()
returns trigger language plpgsql as $$
begin
  new.revision   := old.revision + 1;
  new.updated_at := now();
  new.updated_by := auth.uid();
  new.updated_by_email := auth.jwt() ->> 'email';
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  return new;
end $$;

drop trigger if exists companies_before_update on public.companies;
create trigger companies_before_update
  before update on public.companies
  for each row execute function public.companies_before_update();


-- ---------------------------------------------------------------------
-- Permisos del usuario actual en una empresa. Security definer para que
-- las políticas no se consulten a sí mismas (recursión infinita).
-- ---------------------------------------------------------------------
create or replace function public.company_role(p_company uuid)
returns text language sql stable security definer set search_path = public as $$
  select role from public.company_members
  where company_id = p_company and user_id = auth.uid()
$$;

create or replace function public.company_access(p_company uuid)
returns public.roles language sql stable security definer set search_path = public as $$
  select r.* from public.company_members m
  join public.roles r on r.role = m.role
  where m.company_id = p_company and m.user_id = auth.uid()
$$;

create or replace function public.can_read_all(p_company uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((public.company_access(p_company)).reads_all, false)
$$;

create or replace function public.can_write_all(p_company uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((public.company_access(p_company)).writes_all, false)
$$;

create or replace function public.can_manage(p_company uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((public.company_access(p_company)).manages_members, false)
$$;

create or replace function public.has_section(p_company uuid, p_section text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_section = any((public.company_access(p_company)).sections), false)
$$;


-- ---------------------------------------------------------------------
-- Políticas
-- ---------------------------------------------------------------------
alter table public.roles           enable row level security;
alter table public.companies       enable row level security;
alter table public.company_members enable row level security;

-- Doble cerrojo: aunque una política quedara mal, sin sesión no hay acceso.
revoke all on public.roles           from anon;
revoke all on public.companies       from anon;
revoke all on public.company_members from anon;
-- Los rangos se administran desde el panel de Supabase, no desde la app.
revoke insert, update, delete on public.roles from authenticated;

drop policy if exists roles_select on public.roles;
create policy roles_select on public.roles
  for select to authenticated using (true);

-- Leer la fila es leer toda la empresa: solo rangos con reads_all. Los
-- demás entran por get_company_section().
drop policy if exists companies_select on public.companies;
create policy companies_select on public.companies
  for select to authenticated
  using (public.can_read_all(id));

-- Sin política de insert: las empresas se crean solo con create_company().

drop policy if exists companies_update on public.companies;
create policy companies_update on public.companies
  for update to authenticated
  using (public.can_write_all(id))
  with check (public.can_write_all(id));

drop policy if exists companies_delete on public.companies;
create policy companies_delete on public.companies
  for delete to authenticated
  using (public.can_manage(id));

drop policy if exists members_select on public.company_members;
create policy members_select on public.company_members
  for select to authenticated
  using (public.company_role(company_id) is not null);


-- ---------------------------------------------------------------------
-- Empresas
-- ---------------------------------------------------------------------

-- Crear empresa y quedar como Administrador en un solo paso. Va por función
-- porque un insert directo no podría devolver la fila: hasta que existe la
-- membresía, RLS no deja leerla.
create or replace function public.create_company(p_name text, p_data jsonb)
returns table (id uuid, revision bigint)
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Hay que iniciar sesión';
  end if;
  insert into public.companies (name, data, created_by, updated_by, updated_by_email)
  values (coalesce(p_name, ''), p_data, auth.uid(), auth.uid(), auth.jwt() ->> 'email')
  returning companies.id into v_id;
  insert into public.company_members (company_id, user_id, role)
  values (v_id, auth.uid(), 'owner');
  return query select c.id, c.revision from public.companies c where c.id = v_id;
end $$;

-- Empresas del usuario con los permisos de su rango, sin el JSON de datos.
drop function if exists public.my_companies();
create or replace function public.my_companies()
returns table (
  id uuid, name text, revision bigint, updated_at timestamptz, updated_by_email text,
  role text, role_label text, reads_all boolean, writes_all boolean,
  manages_members boolean, sections text[]
)
language sql stable security definer set search_path = public as $$
  select c.id, c.name, c.revision, c.updated_at, c.updated_by_email,
         r.role, r.label, r.reads_all, r.writes_all, r.manages_members, r.sections
  from public.company_members m
  join public.companies c on c.id = m.company_id
  join public.roles r on r.role = m.role
  where m.user_id = auth.uid()
  order by c.name
$$;

create or replace function public.company_revision(p_company uuid)
returns bigint language sql stable security definer set search_path = public as $$
  select c.revision from public.companies c
  where c.id = p_company and public.company_role(p_company) is not null
$$;


-- ---------------------------------------------------------------------
-- Secciones: la única puerta de los rangos sin reads_all a los datos.
-- Solo entra y sale lo de la sección; el resto nunca viaja.
-- ---------------------------------------------------------------------

-- Clave de quincena igual a la de la app: 2026-09-1 / 2026-09-2.
create or replace function public.period_key(p_date text)
returns text language sql immutable as $$
  select to_char(p_date::date, 'YYYY-MM') || '-' ||
         case when extract(day from p_date::date) <= 15 then '1' else '2' end
$$;

create or replace function public.section_payload(p_data jsonb, p_section text)
returns jsonb language sql immutable as $$
  select case p_section
    when 'asistencia' then jsonb_build_object(
      'version',           p_data -> 'version',
      'companyName',       p_data -> 'companyName',
      -- Colaboradores sin tarifas, salario, cédula ni deducciones.
      'employees', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', e -> 'id', 'name', e -> 'name', 'position', e -> 'position',
          'category', e -> 'category', 'paymentType', e -> 'paymentType',
          'schedule', e -> 'schedule', 'active', e -> 'active'))
        from jsonb_array_elements(coalesce(p_data -> 'employees', '[]')) e), '[]'),
      'timeEntries',       coalesce(p_data -> 'timeEntries', '[]'),
      -- Solo qué quincenas están cerradas, sin los montos congelados.
      'closedPeriods', coalesce((
        select jsonb_agg(jsonb_build_object(
          'key', c -> 'key', 'period', c -> 'period', 'closedAt', c -> 'closedAt',
          'summaries', '[]'::jsonb))
        from jsonb_array_elements(coalesce(p_data -> 'closedPeriods', '[]')) c), '[]'),
      -- Reglas de horas (umbral de extra, jornada): necesarias para contar horas.
      'overtimeThreshold', p_data -> 'overtimeThreshold',
      'standardDayHours',  p_data -> 'standardDayHours',
      'holidayRate',       p_data -> 'holidayRate',
      'payVacations',      p_data -> 'payVacations',
      'payHolidays',       p_data -> 'payHolidays',
      'paySickLeave',      p_data -> 'paySickLeave')
    when 'costos' then jsonb_build_object(
      'version',       p_data -> 'version',
      'companyName',   p_data -> 'companyName',
      'costs',         coalesce(p_data -> 'costs', '[]'),
      -- Beneficiarios frecuentes para autorrellenar "a quién se le paga".
      'costTemplates', coalesce(p_data -> 'costTemplates', '[]'),
      -- Encargadas con PIN: viajan para que las mismas personas puedan
      -- registrar pagos desde cualquier estación.
      'costOperators', coalesce(p_data -> 'costOperators', '[]'),
      -- Arqueos de caja al abrir y cerrar turno: efectivo y notas.
      'costCashCounts', coalesce(p_data -> 'costCashCounts', '[]'))
  end
$$;

create or replace function public.get_company_section(p_company uuid, p_section text)
returns table (payload jsonb, revision bigint, updated_at timestamptz, updated_by_email text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.can_read_all(p_company) or public.has_section(p_company, p_section)) then
    raise exception 'No tienes acceso a esta sección';
  end if;
  return query
    select public.section_payload(c.data, p_section), c.revision, c.updated_at, c.updated_by_email
    from public.companies c where c.id = p_company;
end $$;

-- Devuelve la revisión nueva, o null si otra persona guardó antes.
create or replace function public.save_company_section(
  p_company uuid, p_section text, p_payload jsonb, p_expected_revision bigint)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_data   jsonb;
  v_closed text[];
  v_rev    bigint;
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
    -- Los días de quincenas cerradas no se tocan: se conservan los que hay
    -- y se ignora lo que llegue para esas fechas.
    select coalesce(array_agg(c ->> 'key'), '{}') into v_closed
      from jsonb_array_elements(coalesce(v_data -> 'closedPeriods', '[]')) c;
    v_data := jsonb_set(v_data, '{timeEntries}', coalesce((
      select jsonb_agg(e) from (
        select e from jsonb_array_elements(coalesce(v_data -> 'timeEntries', '[]')) e
         where public.period_key(e ->> 'date') = any(v_closed)
        union all
        select e from jsonb_array_elements(p_payload -> 'timeEntries') e
         where not (public.period_key(e ->> 'date') = any(v_closed))
      ) t), '[]'));

  elsif p_section = 'costos' then
    if jsonb_typeof(p_payload -> 'costs') is distinct from 'array' then
      raise exception 'Formato de costos inválido';
    end if;
    v_data := jsonb_set(v_data, '{costs}', p_payload -> 'costs', true);
    -- Opcionales: un cliente anterior a ellos no los manda y no se tocan.
    if jsonb_typeof(p_payload -> 'costTemplates') = 'array' then
      v_data := jsonb_set(v_data, '{costTemplates}', p_payload -> 'costTemplates', true);
    end if;
    if jsonb_typeof(p_payload -> 'costOperators') = 'array' then
      v_data := jsonb_set(v_data, '{costOperators}', p_payload -> 'costOperators', true);
    end if;
    if jsonb_typeof(p_payload -> 'costCashCounts') = 'array' then
      v_data := jsonb_set(v_data, '{costCashCounts}', p_payload -> 'costCashCounts', true);
    end if;

  else
    raise exception 'Sección desconocida: %', p_section;
  end if;

  update public.companies set data = v_data
   where id = p_company
  returning revision into v_rev;
  return v_rev;
end $$;

-- Versión anterior del script (solo costos); reemplazada por las de arriba.
drop function if exists public.get_company_costs(uuid);
drop function if exists public.save_company_costs(uuid, jsonb, bigint);


-- ---------------------------------------------------------------------
-- Archivos adjuntos (comprobantes y fotos de incapacidad)
--
-- No viajan dentro del JSON de la empresa: cada guardado reenviaría todas
-- las fotos. Viven en el bucket `adjuntos`, privado, con las rutas
--   <id de la empresa>/movimientos/<archivo>
--   <id de la empresa>/incapacidades/<archivo>
-- y se leen con enlaces firmados de corta duración.
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('adjuntos', 'adjuntos', false)
on conflict (id) do nothing;

-- Empresa y carpeta a partir de la ruta del archivo.
create or replace function public.storage_company(p_name text)
returns uuid language plpgsql immutable as $$
begin
  return (storage.foldername(p_name))[1]::uuid;
exception when others then
  return null; -- ruta que no empieza por un id de empresa: sin acceso
end $$;

create or replace function public.storage_scope(p_name text)
returns text language sql immutable as $$
  select coalesce((storage.foldername(p_name))[2], '')
$$;

/*
 * Quién puede ver cada cosa:
 *   movimientos    → cualquiera que pueda leer la empresa (incluye Solo lectura)
 *   incapacidades  → son datos médicos: solo quien edita la empresa
 *                    (Administrador, Editor) y el rango Asistencia, que es
 *                    quien registra la incapacidad y sube la foto.
 * Para subir o borrar hace falta poder editar, en ambos casos.
 */
create or replace function public.can_read_attachment(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select case public.storage_scope(p_name)
    when 'movimientos'   then public.can_read_all(public.storage_company(p_name))
    when 'incapacidades' then public.can_write_all(public.storage_company(p_name))
                           or public.has_section(public.storage_company(p_name), 'asistencia')
    else false
  end
$$;

create or replace function public.can_write_attachment(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select case public.storage_scope(p_name)
    when 'movimientos'   then public.can_write_all(public.storage_company(p_name))
    when 'incapacidades' then public.can_write_all(public.storage_company(p_name))
                           or public.has_section(public.storage_company(p_name), 'asistencia')
    else false
  end
$$;

drop policy if exists adjuntos_select on storage.objects;
create policy adjuntos_select on storage.objects
  for select to authenticated
  using (bucket_id = 'adjuntos' and public.can_read_attachment(name));

drop policy if exists adjuntos_insert on storage.objects;
create policy adjuntos_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'adjuntos' and public.can_write_attachment(name));

drop policy if exists adjuntos_update on storage.objects;
create policy adjuntos_update on storage.objects
  for update to authenticated
  using (bucket_id = 'adjuntos' and public.can_write_attachment(name))
  with check (bucket_id = 'adjuntos' and public.can_write_attachment(name));

drop policy if exists adjuntos_delete on storage.objects;
create policy adjuntos_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'adjuntos' and public.can_write_attachment(name));


-- ---------------------------------------------------------------------
-- Personas. El usuario debe existir ya en Authentication → Users.
-- ---------------------------------------------------------------------
create or replace function public.add_company_member(p_company uuid, p_email text, p_role text default 'editor')
returns void language plpgsql security definer set search_path = public as $$
declare
  v_user uuid;
begin
  if not public.can_manage(p_company) then
    raise exception 'Solo un administrador de la empresa puede agregar personas';
  end if;
  if not exists (select 1 from public.roles where role = p_role) then
    raise exception 'Rango inválido: %', p_role;
  end if;
  select id into v_user from auth.users where lower(email) = lower(trim(p_email));
  if v_user is null then
    raise exception 'No existe el usuario %', split_part(p_email, '@', 1);
  end if;
  if v_user = auth.uid() and not exists (
    select 1 from public.roles where role = p_role and manages_members
  ) then
    raise exception 'No puedes quitarte a ti mismo el rango de administrador';
  end if;
  insert into public.company_members (company_id, user_id, role)
  values (p_company, v_user, p_role)
  on conflict (company_id, user_id) do update set role = excluded.role;
end $$;

create or replace function public.remove_company_member(p_company uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.can_manage(p_company) then
    raise exception 'Solo un administrador de la empresa puede quitar personas';
  end if;
  if p_user = auth.uid() then
    raise exception 'No puedes quitarte a ti mismo';
  end if;
  delete from public.company_members where company_id = p_company and user_id = p_user;
end $$;

-- Lista de miembros con su correo (auth.users no es legible desde el cliente).
create or replace function public.list_company_members(p_company uuid)
returns table (user_id uuid, email text, role text)
language sql stable security definer set search_path = public as $$
  select m.user_id, u.email::text, m.role
  from public.company_members m
  join auth.users u on u.id = m.user_id
  where m.company_id = p_company
    and public.company_role(p_company) is not null
  order by u.email
$$;


-- ---------------------------------------------------------------------
-- Quién puede llamar a cada función: solo usuarios con sesión.
-- ---------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.create_company(text, jsonb)',
    'public.my_companies()',
    'public.company_revision(uuid)',
    'public.get_company_section(uuid, text)',
    'public.save_company_section(uuid, text, jsonb, bigint)',
    'public.add_company_member(uuid, text, text)',
    'public.remove_company_member(uuid, uuid)',
    'public.list_company_members(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;


-- ---------------------------------------------------------------------
-- Tiempo real: avisar a los demás cuando alguien guarda.
-- (Respeta RLS: solo llegan avisos de empresas que uno puede leer; los
-- rangos por sección se enteran consultando la revisión cada tanto.)
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'companies'
  ) then
    alter publication supabase_realtime add table public.companies;
  end if;
end $$;

-- BEGIN DATA INTEGRITY MIGRATION (generated from migrations/20261022143152_data_integrity.sql)
-- Compatible con AppData v13/v14. No recalcula ni reemplaza datos existentes.
-- Ejecutar con respaldo verificado. Las pruebas usan PostgreSQL aislado (PGlite).

create schema if not exists planilla_private;
revoke all on schema planilla_private from public, anon, authenticated;
alter table public.companies add column if not exists deleted_at timestamptz;

create table if not exists planilla_private.company_versions (
  company_id uuid not null,
  revision bigint not null,
  recorded_at timestamptz not null default now(),
  actor_id uuid,
  operation text not null check (operation in ('baseline','insert','update','delete')),
  snapshot jsonb not null,
  members jsonb not null,
  primary key (company_id, revision)
);
alter table planilla_private.company_versions enable row level security;
revoke all on planilla_private.company_versions from public, anon, authenticated;
grant usage on schema planilla_private to service_role;
grant select on planilla_private.company_versions to service_role;

create or replace function planilla_private.immutable_versions()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'El historial de empresas es inmutable';
end $$;
revoke all on function planilla_private.immutable_versions() from public, anon, authenticated;
drop trigger if exists company_versions_immutable on planilla_private.company_versions;
create trigger company_versions_immutable before update or delete on planilla_private.company_versions
for each row execute function planilla_private.immutable_versions();

create or replace function planilla_private.capture_company_version()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_members jsonb;
begin
  select coalesce(jsonb_agg(to_jsonb(m) order by m.user_id), '[]') into v_members
  from public.company_members m where m.company_id = coalesce(new.id, old.id);
  if tg_op <> 'INSERT' then
    insert into planilla_private.company_versions(company_id,revision,actor_id,operation,snapshot,members)
    values(old.id,old.revision,auth.uid(),case when tg_op='DELETE' then 'delete' else 'baseline' end,to_jsonb(old),v_members)
    on conflict (company_id,revision) do nothing;
  end if;
  if tg_op <> 'DELETE' then
    insert into planilla_private.company_versions(company_id,revision,actor_id,operation,snapshot,members)
    values(new.id,new.revision,auth.uid(),lower(tg_op),to_jsonb(new),v_members);
  end if;
  return null;
end $$;
revoke all on function planilla_private.capture_company_version() from public, anon, authenticated;

-- Foto inicial exacta: no dispara el contador de revisión de las empresas.
insert into planilla_private.company_versions(company_id,revision,actor_id,operation,snapshot,members)
select c.id,c.revision,c.updated_by,'baseline',to_jsonb(c),
  coalesce((select jsonb_agg(to_jsonb(m) order by m.user_id) from public.company_members m where m.company_id=c.id),'[]')
from public.companies c on conflict (company_id,revision) do nothing;

drop trigger if exists companies_capture_version on public.companies;
create trigger companies_capture_version after insert or update or delete on public.companies
for each row execute function planilla_private.capture_company_version();

-- Equivale únicamente al relleno legacy de normalizeData; no permite cambiar
-- montos existentes. Mantiene guardables cierres anteriores a esos dos campos.
create or replace function public.payroll_closure_value(p_closure jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_set(p_closure,'{summaries}',coalesce((select jsonb_agg(s || jsonb_build_object(
    'manualAdjustment',case when jsonb_typeof(s->'manualAdjustment')='number' then s->'manualAdjustment' else '0'::jsonb end,
    'totalPay',case when jsonb_typeof(s->'totalPay')='number' then s->'totalPay' else s->'netSalary' end))
    from jsonb_array_elements(p_closure->'summaries') s),'[]'::jsonb))
$$;
revoke all on function public.payroll_closure_value(jsonb) from public,anon;
grant execute on function public.payroll_closure_value(jsonb) to authenticated;

create or replace function public.validate_company_document()
returns trigger language plpgsql set search_path = '' as $$
declare
  field text;
  closed jsonb;
  kept jsonb;
  old_entries jsonb;
  new_entries jsonb;
  old_adjustments jsonb;
  new_adjustments jsonb;
  old_charges jsonb;
  new_charges jsonb;
begin
  if jsonb_typeof(new.data) is distinct from 'object' then raise exception 'Documento de empresa inválido'; end if;
  foreach field in array array['employees','timeEntries','closedPeriods','manualAdjustments','transactions','counterparties','budgets','loans','goals','costs','costTemplates','costOperators','costCashCounts'] loop
    if jsonb_typeof(new.data -> field) is distinct from 'array' then
      -- Campos añadidos en versiones anteriores son opcionales si no existían.
      if field in ('employees','timeEntries') or (tg_op='UPDATE' and old.data ? field) or new.data ? field then
        raise exception 'Falta una lista válida: %', field;
      end if;
    end if;
  end loop;
  if new.data ? 'payrollArchives' and jsonb_typeof(new.data->'payrollArchives') is distinct from 'array' then raise exception 'Historial de cierres inválido'; end if;
  if tg_op <> 'UPDATE' then return new; end if;
  for closed in select value from jsonb_array_elements(coalesce(old.data->'payrollArchives','[]')) loop
    if not exists(select 1 from jsonb_array_elements(coalesce(new.data->'payrollArchives','[]')) a
      where public.payroll_closure_value(a)=public.payroll_closure_value(closed)) then
      raise exception 'No se puede borrar o modificar el historial de cierres';
    end if;
  end loop;
  for closed in select value from jsonb_array_elements(coalesce(old.data->'closedPeriods','[]')) loop
    select value into kept from jsonb_array_elements(coalesce(new.data->'closedPeriods','[]')) where value->>'key'=closed->>'key';
    if kept is null then
      if not exists(select 1 from jsonb_array_elements(coalesce(new.data->'payrollArchives','[]')) a
        where public.payroll_closure_value(a)=public.payroll_closure_value(closed)) then
        raise exception 'Reabrir requiere conservar el cierre anterior en el historial';
      end if;
      continue;
    end if;
    if public.payroll_closure_value(kept) <> public.payroll_closure_value(closed) then
      if kept->>'id' is not null and kept->>'id' is distinct from closed->>'id'
        and coalesce((kept->>'revision')::integer,0)>coalesce((closed->>'revision')::integer,1)
        and exists(select 1 from jsonb_array_elements(coalesce(new.data->'payrollArchives','[]')) a
          where public.payroll_closure_value(a)=public.payroll_closure_value(closed)) then continue; end if;
      raise exception 'No se puede modificar un cierre existente';
    end if;
    select coalesce(jsonb_agg(e order by e->>'id'),'[]') into old_entries
      from jsonb_array_elements(coalesce(old.data->'timeEntries','[]')) e where public.period_key(e->>'date')=closed->>'key';
    select coalesce(jsonb_agg(e order by e->>'id'),'[]') into new_entries
      from jsonb_array_elements(coalesce(new.data->'timeEntries','[]')) e where public.period_key(e->>'date')=closed->>'key';
    select coalesce(jsonb_agg(e order by e->>'id'),'[]') into old_adjustments
      from jsonb_array_elements(coalesce(old.data->'manualAdjustments','[]')) e where e->>'periodKey'=closed->>'key';
    select coalesce(jsonb_agg(e order by e->>'id'),'[]') into new_adjustments
      from jsonb_array_elements(coalesce(new.data->'manualAdjustments','[]')) e where e->>'periodKey'=closed->>'key';
    select coalesce(jsonb_agg(jsonb_build_array(l->>'id',l->'charges'->(closed->>'key')) order by l->>'id'),'[]') into old_charges
      from jsonb_array_elements(coalesce(old.data->'loans','[]')) l where l->'charges' ? (closed->>'key');
    select coalesce(jsonb_agg(jsonb_build_array(l->>'id',l->'charges'->(closed->>'key')) order by l->>'id'),'[]') into new_charges
      from jsonb_array_elements(coalesce(new.data->'loans','[]')) l where l->'charges' ? (closed->>'key');
    if old_entries <> new_entries or old_adjustments <> new_adjustments or old_charges <> new_charges then
      raise exception 'No se puede modificar asistencia, ajustes o cuotas de una quincena cerrada';
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.validate_company_document() from public, anon, authenticated;
drop trigger if exists companies_validate_document on public.companies;
create trigger companies_validate_document before insert or update on public.companies
for each row execute function public.validate_company_document();

-- Los usuarios de la app no necesitan operaciones que omiten RLS.
revoke truncate, references, trigger on public.companies, public.company_members, public.roles from authenticated;
-- Las rutas de comprobantes son inmutables: se sube un archivo nuevo con otro
-- UUID. Desvincularlo del documento no autoriza destruir una revisión pasada.
drop policy if exists adjuntos_update on storage.objects;
drop policy if exists adjuntos_delete on storage.objects;
drop policy if exists adjuntos_no_update on storage.objects;
drop policy if exists adjuntos_no_delete on storage.objects;
create policy adjuntos_no_update on storage.objects as restrictive for update to authenticated
using(bucket_id <> 'adjuntos') with check(bucket_id <> 'adjuntos');
create policy adjuntos_no_delete on storage.objects as restrictive for delete to authenticated
using(bucket_id <> 'adjuntos');
alter function public.companies_before_update() set search_path = '';
alter function public.section_payload(jsonb,text) set search_path = '';
alter function public.period_key(text) set search_path = '';
alter function public.storage_company(text) set search_path = '';
alter function public.storage_scope(text) set search_path = '';

-- Borrado lógico. Un cliente viejo que intente DELETE recibe un error.
revoke delete on public.companies from authenticated;
create or replace function public.company_role(p_company uuid)
returns text language sql stable security definer set search_path = '' as $$
  select m.role from public.company_members m join public.companies c on c.id=m.company_id
  where m.company_id=p_company and m.user_id=auth.uid() and c.deleted_at is null
$$;
create or replace function public.company_access(p_company uuid)
returns public.roles language sql stable security definer set search_path = '' as $$
  select r.* from public.company_members m join public.roles r on r.role=m.role
  join public.companies c on c.id=m.company_id
  where m.company_id=p_company and m.user_id=auth.uid() and c.deleted_at is null
$$;
create or replace function public.my_companies()
returns table(id uuid,name text,revision bigint,updated_at timestamptz,updated_by_email text,role text,role_label text,reads_all boolean,writes_all boolean,manages_members boolean,sections text[])
language sql stable security definer set search_path = '' as $$
  select c.id,c.name,c.revision,c.updated_at,c.updated_by_email,r.role,r.label,r.reads_all,r.writes_all,r.manages_members,r.sections
  from public.company_members m join public.companies c on c.id=m.company_id join public.roles r on r.role=m.role
  where m.user_id=auth.uid() and c.deleted_at is null order by c.name
$$;
drop policy if exists companies_update on public.companies;
create policy companies_update on public.companies for update to authenticated
using(public.can_write_all(id) and deleted_at is null) with check(public.can_write_all(id) and deleted_at is null);

create or replace function public.delete_company(p_company uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (public.can_manage(p_company) and public.can_read_all(p_company)) then
    raise exception 'No tienes permiso para eliminar esta empresa';
  end if;
  update public.companies set deleted_at=now() where id=p_company and deleted_at is null;
end $$;
revoke all on function public.delete_company(uuid) from public, anon;
grant execute on function public.delete_company(uuid) to authenticated;

create or replace function public.restore_deleted_company(p_company uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.company_members m join public.roles r on r.role=m.role
    where m.company_id=p_company and m.user_id=auth.uid() and r.manages_members and r.reads_all) then
    raise exception 'No tienes permiso para recuperar esta empresa';
  end if;
  update public.companies set deleted_at=null where id=p_company and deleted_at is not null;
end $$;
revoke all on function public.restore_deleted_company(uuid) from public, anon;
grant execute on function public.restore_deleted_company(uuid) to authenticated;

create or replace function public.company_versions(p_company uuid)
returns table(revision bigint,recorded_at timestamptz,actor_id uuid,operation text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.can_manage(p_company) and public.can_read_all(p_company)) then raise exception 'Solo administradores pueden consultar el historial'; end if;
  return query select v.revision,v.recorded_at,v.actor_id,v.operation from planilla_private.company_versions v
    where v.company_id=p_company order by v.revision desc limit 100;
end $$;
revoke all on function public.company_versions(uuid) from public, anon;
grant execute on function public.company_versions(uuid) to authenticated;

create or replace function public.company_version(p_company uuid,p_revision bigint)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.can_manage(p_company) and public.can_read_all(p_company)) then raise exception 'Solo administradores pueden consultar el historial'; end if;
  return (select v.snapshot->'data' from planilla_private.company_versions v where v.company_id=p_company and v.revision=p_revision);
end $$;
revoke all on function public.company_version(uuid,bigint) from public, anon;
grant execute on function public.company_version(uuid,bigint) to authenticated;

-- BEGIN SECTION VALIDATION MIGRATION (generated from migrations/20261222120000_validate_section_records.sql)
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
