import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { PGlite } from "@electric-sql/pglite"
import { readFileSync } from "node:fs"
import { decodeStoredData, defaultData, normalizeData, periodKeyForDate } from "../store"

const OWNER = "10000000-0000-4000-8000-000000000001"
const OTHER = "10000000-0000-4000-8000-000000000002"
const COMPANY = "20000000-0000-4000-8000-000000000001"
const db = new PGlite()
const source = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8")
const MIGRATIONS = [
  "supabase/migrations/20261022143152_data_integrity.sql",
  "supabase/migrations/20261222120000_validate_section_records.sql",
]
const document = { ...defaultData, companyName: "Prueba", openingBalance: 1250,
  employees: [{ id: "e1", name: "Sintético" }],
  timeEntries: [{ id: "t1", employeeId: "e1", date: "2026-10-01" }],
}

beforeAll(async () => {
  await db.exec(source("supabase/tests/bootstrap.sql"))
  await db.exec(source("supabase/schema.sql").split("-- BEGIN DATA INTEGRITY MIGRATION")[0])
  await db.exec("grant select,insert,update,delete,truncate,references,trigger on all tables in schema public to authenticated")
  await db.query("insert into auth.users values ($1,'owner@example.invalid'),($2,'other@example.invalid')", [OWNER, OTHER])
  await db.query("insert into public.companies(id,name,data) values($1,'Prueba',$2::jsonb)", [COMPANY, JSON.stringify(document)])
  await db.query("insert into public.company_members(company_id,user_id,role) values($1,$2,'owner')", [COMPANY, OWNER])
  for (const file of MIGRATIONS) await db.exec(source(file))
}, 30000)
afterAll(async () => { await db.close() })

async function asUser<T>(id: string, fn: () => Promise<T>): Promise<T> {
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
  await db.exec("set role authenticated")
  try { return await fn() } finally { await db.exec("reset role") }
}

describe("protección de datos en PostgreSQL", () => {
  it("el instalador incluye exactamente las migraciones actuales, en orden", () => {
    const clean = (text: string) => text.replace(/\r\n/g, "\n").trim()
    const installed = clean(source("supabase/schema.sql")).split(/^-- BEGIN .* MIGRATION .*$/m).slice(1).map(clean)
    expect(installed).toEqual(MIGRATIONS.map(file => clean(source(file))))
  })
  it("migra sin alterar el documento ni su revisión", async () => {
    const { rows } = await db.query<{ data: typeof document; revision: number }>("select data,revision from public.companies where id=$1", [COMPANY])
    expect(rows[0].data).toEqual(document)
    expect(Number(rows[0].revision)).toBe(1)
    expect((await db.query("select * from planilla_private.company_versions")).rows).toHaveLength(1)
  })
  it("el guardado legítimo de 1250 a 1500 conserva ambas versiones", async () => {
    await asUser(OWNER, () => db.query("update public.companies set data=jsonb_set(data,'{openingBalance}','1500') where id=$1 and revision=1", [COMPANY]))
    const { rows } = await db.query<{ snapshot: any }>("select snapshot from planilla_private.company_versions order by revision")
    expect(rows.map(r => r.snapshot.data.openingBalance)).toEqual([1250,1500])
  })
  it("bloquea documentos incompletos conservando los datos anteriores", async () => {
    await expect(asUser(OWNER, () => db.query("update public.companies set data='{}' where id=$1", [COMPANY]))).rejects.toThrow("lista")
    await expect(asUser(OWNER, () => db.query("update public.companies set data=jsonb_set(data,'{timeEntries}','null') where id=$1", [COMPANY]))).rejects.toThrow("lista")
    expect((await db.query<any>("select data from public.companies")).rows[0].data.openingBalance).toBe(1500)
  })
  it("un usuario ajeno no lee ni modifica la empresa o su historial", async () => {
    expect((await asUser(OTHER, () => db.query("select * from public.companies"))).rows).toHaveLength(0)
    expect((await asUser(OTHER, () => db.query("update public.companies set name='intruso' returning id"))).rows).toHaveLength(0)
    await expect(asUser(OTHER, () => db.query("select * from public.company_versions($1)", [COMPANY]))).rejects.toThrow("administradores")
    await expect(asUser(OTHER, () => db.query("select * from planilla_private.company_versions"))).rejects.toThrow("permission denied")
  })
  it("TRUNCATE ya no está concedido a authenticated", async () => {
    const { rows } = await db.query<any>("select has_table_privilege('authenticated','public.companies','TRUNCATE') as allowed")
    expect(rows[0].allowed).toBe(false)
  })
  it("sube y lee comprobantes nuevos, pero no reemplaza ni borra objetos históricos", async () => {
    await db.exec("grant select,insert,update,delete on storage.objects to authenticated")
    const path = `${COMPANY}/incapacidades/historico.png`
    await asUser(OWNER, () => db.query("insert into storage.objects(bucket_id,name) values('adjuntos',$1)", [path]))
    expect((await asUser(OWNER, () => db.query("select * from storage.objects where name=$1", [path]))).rows).toHaveLength(1)
    expect((await asUser(OWNER, () => db.query("delete from storage.objects where name=$1 returning id", [path]))).rows).toHaveLength(0)
    expect((await asUser(OWNER, () => db.query("update storage.objects set name='reemplazado' where name=$1 returning id", [path]))).rows).toHaveLength(0)
    expect((await db.query("select * from storage.objects where name=$1", [path])).rows).toHaveLength(1)
  })
  it("el historial no admite modificaciones ni borrados", async () => {
    await expect(db.query("update planilla_private.company_versions set operation='delete'")).rejects.toThrow("inmutable")
    await expect(db.query("delete from planilla_private.company_versions")).rejects.toThrow("inmutable")
  })
  it("el administrador descarga la revisión 1 de 1250 desde el historial", async () => {
    const versions = (await asUser(OWNER, () => db.query("select * from public.company_versions($1)", [COMPANY]))).rows
    expect(versions.length).toBeGreaterThan(0)
    const { rows } = await asUser(OWNER, () => db.query<any>("select public.company_version($1,1) as data", [COMPANY]))
    expect(rows[0].data.openingBalance).toBe(1250)
  })
  it("permite borrar el último registro legítimo y conserva su versión anterior", async () => {
    const id = "20000000-0000-4000-8000-000000000099"
    await db.query("insert into public.companies(id,data) values($1,$2::jsonb)", [id, JSON.stringify({ ...defaultData, employees: [{ id: "e2", name: "Último" }] })])
    await db.query("insert into public.company_members(company_id,user_id,role) values($1,$2,'owner')", [id,OWNER])
    await asUser(OWNER, () => db.query("update public.companies set data=$2::jsonb where id=$1", [id,JSON.stringify(defaultData)]))
    const rows = (await db.query<any>("select snapshot from planilla_private.company_versions where company_id=$1 order by revision", [id])).rows
    expect(rows.map(r => r.snapshot.data.employees.length)).toEqual([1,0])
    // Aislar el resto de las comprobaciones de permisos/listado.
    await asUser(OWNER, () => db.query("select public.delete_company($1)", [id]))
  })
  it("el borrado es lógico, conserva datos y miembros y permite recuperación", async () => {
    await asUser(OWNER, () => db.query("select public.delete_company($1)", [COMPANY]))
    expect((await asUser(OWNER, () => db.query("select * from public.my_companies()"))).rows).toHaveLength(0)
    const row = (await db.query<any>("select data,deleted_at from public.companies where id=$1", [COMPANY])).rows[0]
    expect(row.data.openingBalance).toBe(1500)
    expect(row.deleted_at).not.toBeNull()
    expect((await db.query("select * from public.company_members where company_id=$1", [COMPANY])).rows).toHaveLength(1)
    await expect(asUser(OTHER, () => db.query("select public.restore_deleted_company($1)", [COMPANY]))).rejects.toThrow("permiso")
    await asUser(OWNER, () => db.query("select public.restore_deleted_company($1)", [COMPANY]))
    expect((await asUser(OWNER, () => db.query("select * from public.my_companies()"))).rows).toHaveLength(1)
  })
  it("protege cierres también en UPDATE completo y conserva la reapertura", async () => {
    const closure = { key: "2026-10-1", period: { year: 2026, month: 10, half: 1 }, closedAt: "2026-10-16T12:00:00Z", summaries: [{ netSalary: 400.49 }] }
    const current = (await db.query<any>("select data from public.companies where id=$1", [COMPANY])).rows[0].data
    const closed = { ...current, closedPeriods: [closure] }
    await asUser(OWNER, () => db.query("update public.companies set data=$2::jsonb where id=$1", [COMPANY, JSON.stringify(closed)]))
    // El normalizador legacy puede completar esos campos sin alterar montos.
    const normalized = { ...closure, summaries: [{ netSalary: 400.49, totalPay: 400.49, manualAdjustment: 0 }] }
    await asUser(OWNER, () => db.query("update public.companies set data=jsonb_set(data,'{closedPeriods}',$2::jsonb) where id=$1", [COMPANY,JSON.stringify([normalized])]))
    await expect(asUser(OWNER, () => db.query("update public.companies set data=jsonb_set(data,'{closedPeriods}','[]') where id=$1", [COMPANY]))).rejects.toThrow("historial")
    await expect(asUser(OWNER, () => db.query("update public.companies set data=jsonb_set(data,'{timeEntries}','[]') where id=$1", [COMPANY]))).rejects.toThrow("cerrada")
    const reopened = { ...closed, closedPeriods: [], payrollArchives: [normalized] }
    await asUser(OWNER, () => db.query("update public.companies set data=$2::jsonb where id=$1", [COMPANY, JSON.stringify(reopened)]))
    await expect(asUser(OWNER, () => db.query("update public.companies set data=jsonb_set(data,'{payrollArchives}','[]') where id=$1", [COMPANY]))).rejects.toThrow("historial")
  })
  it("reabrir y recerrar offline conserva las dos versiones", async () => {
    const before = (await db.query<any>("select data from public.companies where id=$1", [COMPANY])).rows[0].data
    const first = { id: "closure-a", key: "2026-10-1", revision: 1, period: { year: 2026, month: 10, half: 1 }, closedAt: "2026-10-16T12:00:00Z", summaries: [] }
    await asUser(OWNER, () => db.query("update public.companies set data=$2::jsonb where id=$1", [COMPANY,JSON.stringify({ ...before, closedPeriods: [first] })]))
    const next = { ...before, timeEntries: [], closedPeriods: [{ ...first, id: "closure-b", revision: 2, supersedes: first.id }], payrollArchives: [...before.payrollArchives,first] }
    await asUser(OWNER, () => db.query("update public.companies set data=$2::jsonb where id=$1", [COMPANY,JSON.stringify(next)]))
    const after = (await db.query<any>("select data from public.companies where id=$1", [COMPANY])).rows[0].data
    expect(after.payrollArchives).toContainEqual(first)
    expect(after.closedPeriods[0].id).toBe("closure-b")
  })
  it("reejecutar el instalador no expone empresas borradas ni concede TRUNCATE", async () => {
    await db.exec(source("supabase/schema.sql"))
    expect((await asUser(OWNER, () => db.query("select * from public.my_companies()"))).rows).toHaveLength(1)
    expect((await db.query<any>("select has_table_privilege('authenticated','public.companies','TRUNCATE') as allowed")).rows[0].allowed).toBe(false)
  })
})

describe("validación de registros al guardar una sección", () => {
  const ATTENDANCE = "10000000-0000-4000-8000-000000000003"
  const CASHIER = "10000000-0000-4000-8000-000000000004"
  const SECTIONS_COMPANY = "20000000-0000-4000-8000-000000000002"
  const PIN = "a".repeat(64)
  const entry = { id: "t1", employeeId: "e1", date: "2026-12-01", dayType: "trabajo", entryTime: "08:00", exitTime: "17:00",
    lunchBreak: true, lunchDuration: 60, overtimeRate: 1.5, notes: "", attachments: [] as unknown[] }
  const attachment = { id: "a1", name: "certificado.png", mime: "image/png", size: 10, dataUrl: "", path: "empresa/incapacidades/a1.png", url: "" }
  const cost = { id: "c1", date: "2026-12-01", recipientName: "Proveedor", kind: "pago", taxId: "", concept: "", quantity: 1,
    amount: 25.5, comment: "", processedBy: "Turno A", createdAt: "2026-12-01T13:00:00.000Z" }
  const template = { id: "p1", recipientName: "Proveedor", taxId: "" }
  const operator = { id: "o1", name: "Turno A", pin: PIN }
  const count = { id: "k1", kind: "cierre", operatorName: "Turno A", at: "2026-12-01T22:00:00.000Z", cashOnHand: 100, notes: "" }
  const base = { ...defaultData, companyName: "Secciones", employees: [{ id: "e1", name: "Sintético" }] }

  /** Deja la empresa en un estado dado, sin pasar por ninguna validación. */
  async function store(data: object) {
    await db.exec("alter table public.companies disable trigger user")
    await db.query("update public.companies set data=$2::jsonb where id=$1", [SECTIONS_COMPANY, JSON.stringify(data)])
    await db.exec("alter table public.companies enable trigger user")
  }
  const row = async () => (await db.query<any>("select data,revision from public.companies where id=$1", [SECTIONS_COMPANY])).rows[0]
  /** `payload` puede ser texto para probar JSON que JavaScript no sabe escribir. */
  async function save(section: "asistencia" | "costos", payload: object | string) {
    const { revision } = await row()
    const { rows } = await asUser(section === "asistencia" ? ATTENDANCE : CASHIER, () => db.query<any>(
      "select public.save_company_section($1,$2,$3::jsonb,$4) as revision",
      [SECTIONS_COMPANY, section, typeof payload === "string" ? payload : JSON.stringify(payload), revision]))
    return rows[0].revision
  }
  const saveEntries = (...timeEntries: unknown[]) => save("asistencia", { timeEntries })
  const opens = async () => decodeStoredData(JSON.stringify((await row()).data))

  beforeAll(async () => {
    await db.query("insert into auth.users values ($1,'asistencia@example.invalid'),($2,'caja@example.invalid')", [ATTENDANCE, CASHIER])
    await db.query("insert into public.companies(id,name,data) values($1,'Secciones',$2::jsonb)", [SECTIONS_COMPANY, JSON.stringify(base)])
    await db.query("insert into public.company_members(company_id,user_id,role) values($1,$2,'asistencia'),($1,$3,'costos')", [SECTIONS_COMPANY, ATTENDANCE, CASHIER])
  })
  beforeEach(() => store(base))

  it("guarda registros válidos de ambas secciones y la empresa se abre", async () => {
    await saveEntries(entry, { ...entry, id: "t2", date: "2028-02-29", dayType: "incapacidad", entryTime: "", exitTime: "", attachments: [
      attachment, { ...attachment, id: "a2", path: "", url: "HTTPS://example.invalid/x" }, { ...attachment, id: "a3", path: "", dataUrl: "data:image/png;base64,AA==" }] })
    await save("costos", { costs: [cost, { ...cost, id: "c2", kind: "cobro", createdAt: "" }], costTemplates: [template, { ...template, id: "p2", hidden: true }],
      costOperators: [operator], costCashCounts: [count, { ...count, id: "k2", kind: "apertura", cashOnHand: 0 }] })
    const data = await opens()
    expect([data.timeEntries, data.costs, data.costTemplates, data.costOperators, data.costCashCounts].map(l => l.length)).toEqual([2, 2, 2, 1, 2])
  })

  it("acepta los campos opcionales ausentes que normalizeData completa", async () => {
    await saveEntries({ id: "t1", employeeId: "e1", date: "2026-12-01" })
    await save("costos", { costs: [{ id: "c1", date: "2026-12-01", recipientName: "X", amount: 0.01, quantity: null }], costOperators: null })
    await opens()
  })

  const badEntries: [string, unknown][] = [
    ["null", null],
    ["un texto", "x"],
    ["sin id", { ...entry, id: undefined }],
    ["id vacío", { ...entry, id: "" }],
    ["id numérico", { ...entry, id: 7 }],
    ["fecha con otro formato", { ...entry, date: "01/12/2026" }],
    ["fecha ausente", { ...entry, date: null }],
    ["31 de febrero", { ...entry, date: "2026-02-31" }],
    ["29 de febrero sin año bisiesto", { ...entry, date: "2100-02-29" }],
    ["mes 13", { ...entry, date: "2026-13-01" }],
    ["año cero", { ...entry, date: "0000-01-01" }],
    ["colaborador inexistente", { ...entry, employeeId: "otro" }],
    ["colaborador ausente", { ...entry, employeeId: undefined }],
    ["tipo de día desconocido", { ...entry, dayType: "fiesta" }],
    ["hora 25:99", { ...entry, entryTime: "25:99" }],
    ["hora sin cero", { ...entry, exitTime: "9:00" }],
    ["hora numérica", { ...entry, exitTime: 900 }],
    ["almuerzo como texto", { ...entry, lunchDuration: "60" }],
    ["almuerzo sí/no como texto", { ...entry, lunchBreak: "sí" }],
    ["notas enormes", { ...entry, notes: "x".repeat(10001) }],
    ["adjuntos null", { ...entry, attachments: null }],
    ["adjunto null", { ...entry, attachments: [null] }],
    ["adjunto sin archivo", { ...entry, attachments: [{ ...attachment, path: "" }] }],
    ["adjunto con enlace peligroso", { ...entry, attachments: [{ ...attachment, path: "", url: "javascript:alert(1)" }] }],
    ["demasiados adjuntos", { ...entry, attachments: Array.from({ length: 21 }, (_, i) => ({ ...attachment, id: `a${i}` })) }],
  ]
  it.each(badEntries)("asistencia rechaza: %s", async (_name, bad) => {
    await saveEntries(entry)
    const before = await row()
    await expect(saveEntries(entry, bad)).rejects.toThrow("Registro de asistencia 2")
    expect(await row()).toEqual(before)
  })

  const badCosts: [string, string, unknown][] = [
    ["movimiento null", "costs", null],
    ["movimiento sin id", "costs", { ...cost, id: "" }],
    ["fecha irreal", "costs", { ...cost, date: "2026-04-31" }],
    ["sin nombre", "costs", { ...cost, recipientName: " \u00a0\ufeff" }],
    ["monto cero", "costs", { ...cost, amount: 0 }],
    ["monto negativo", "costs", { ...cost, amount: -5 }],
    ["monto como texto", "costs", { ...cost, amount: "25" }],
    ["monto null (NaN en JSON)", "costs", { ...cost, amount: NaN }],
    ["monto absurdo", "costs", { ...cost, amount: 1e13 }],
    ["cantidad como texto", "costs", { ...cost, quantity: "1" }],
    ["tipo desconocido", "costs", { ...cost, kind: "regalo" }],
    ["fecha de registro inválida", "costs", { ...cost, createdAt: "ayer" }],
    ["concepto como objeto", "costs", { ...cost, concept: {} }],
    ["nombre frecuente vacío", "costTemplates", { ...template, recipientName: "" }],
    ["nombre frecuente con oculto inválido", "costTemplates", { ...template, hidden: "sí" }],
    ["PIN en claro", "costOperators", { ...operator, pin: "1234" }],
    ["encargada sin nombre", "costOperators", { ...operator, name: "  " }],
    ["arqueo sin hora", "costCashCounts", { ...count, at: "" }],
    ["arqueo con hora irreal", "costCashCounts", { ...count, at: "2026-12-01T25:00:00.000Z" }],
    ["arqueo negativo", "costCashCounts", { ...count, cashOnHand: -1 }],
    ["arqueo de tipo desconocido", "costCashCounts", { ...count, kind: "otro" }],
  ]
  it.each(badCosts)("caja rechaza: %s", async (_name, list, bad) => {
    const before = await row()
    await expect(save("costos", { costs: [], [list]: [bad] })).rejects.toThrow(/ 1: /)
    expect(await row()).toEqual(before)
  })

  it("rechaza montos que JSON admite y JavaScript lee como Infinity o cero", async () => {
    for (const amount of ["1e400", "1e-400"]) {
      expect([Infinity, 0]).toContain(JSON.parse(amount))
      await expect(save("costos", JSON.stringify({ costs: [{ ...cost, amount: "N" }] }).replace('"N"', amount))).rejects.toThrow("mayor que cero")
    }
  })

  it("rechaza listas ausentes, de otro tipo y con ids repetidos", async () => {
    await expect(save("asistencia", {})).rejects.toThrow("inválido")
    await expect(save("costos", { costs: {} })).rejects.toThrow("inválido")
    await expect(save("costos", { costs: [], costOperators: {} })).rejects.toThrow("no llegó una lista")
    await expect(saveEntries(entry, { ...entry, date: "2026-12-02" })).rejects.toThrow("repetidos")
    await expect(save("costos", { costs: [cost, cost] })).rejects.toThrow("repetidos")
  })

  it("limita el tamaño total, pero deja reducir una sección que ya lo superaba", async () => {
    const big = (id: string, size: number) => ({ ...entry, id, attachments: [{ ...attachment, path: "", dataUrl: `data:,${"x".repeat(size)}` }] })
    await expect(saveEntries(big("t1", 5_000_000))).rejects.toThrow("tamaño máximo")
    await store({ ...base, timeEntries: [big("t1", 3_000_000), big("t2", 3_000_000), entry] })
    await expect(saveEntries(big("t1", 3_000_000), big("t2", 3_100_000))).rejects.toThrow("tamaño máximo")
    await saveEntries(big("t1", 3_000_000), big("t2", 2_900_000))
  })

  it("no bloquea por valores raros ya guardados, pero no deja añadir otros", async () => {
    const oldEntry = { ...entry, date: "2026-02-31", entryTime: "25:99", notes: "x".repeat(20000) }
    const oldCost = { ...cost, date: "2026-02-30", createdAt: "Dec 1, 2026", amount: 1e13 }
    const legacy = { ...base, timeEntries: [oldEntry, { ...entry, id: "d" }, { ...entry, id: "d" }], costs: [oldCost, { ...cost, id: "d" }, { ...cost, id: "d" }],
      costCashCounts: [{ ...count, at: "Dec 1, 2026", operatorName: "x".repeat(2000) }],
      closedPeriods: [{ key: "2026-11-1", period: { year: 2026, month: 11, half: 1 }, closedAt: "", summaries: [] }] }
    await store(legacy)
    // Lo que reenvía la app: los mismos datos pasados por normalizeData.
    const sent = await opens()
    await save("asistencia", { timeEntries: [{ ...sent.timeEntries[0], exitTime: "18:00" }, ...sent.timeEntries.slice(1), { ...entry, id: "nuevo" }] })
    await save("costos", { costs: sent.costs, costCashCounts: sent.costCashCounts })
    expect((await opens()).timeEntries).toHaveLength(4)
    await expect(saveEntries({ ...oldEntry, id: "otro" })).rejects.toThrow("fecha")
    await expect(saveEntries({ ...oldEntry, exitTime: "24:00" })).rejects.toThrow("hora")
    await expect(save("costos", { costs: [{ ...oldCost, amount: 2e13 }] })).rejects.toThrow("fuera de rango")
  })

  it("acepta lo que normalizeData produce a partir de datos de versiones viejas", async () => {
    const old = { employees: base.employees, version: 1,
      timeEntries: [{ employeeId: "e1", date: "2026-12-01", entryTime: "8", lunchDuration: "45", attachments: [{ dataUrl: "data:,x" }] }],
      costs: [{ date: "2026-12-01", recipientName: " X ", amount: "12.5", recipientKind: "empresa", createdAt: "nunca" }],
      costTemplates: [{ recipientName: "X", hidden: "no" }], costOperators: [{ name: "Y", pin: PIN.toUpperCase() }],
      costCashCounts: [{ at: "2026-12-01T10:00:00Z", cashOnHand: -3 }] }
    await store({ ...base, ...old })
    const sent = normalizeData(old)
    await saveEntries(...sent.timeEntries)
    await save("costos", { costs: sent.costs, costTemplates: sent.costTemplates, costOperators: sent.costOperators, costCashCounts: sent.costCashCounts })
    expect((await opens()).costs[0].amount).toBe(12.5)
  })

  it("conserva los días cerrados e ignora lo que llegue para ellos", async () => {
    const closed = { ...entry, id: "cerrado", employeeId: "e1", date: "2026-11-10" }
    await store({ ...base, timeEntries: [closed, entry], closedPeriods: [{ key: "2026-11-1", period: { year: 2026, month: 11, half: 1 }, closedAt: "", summaries: [] }] })
    await saveEntries({ ...closed, exitTime: "23:00" }, { ...entry, exitTime: "16:00" })
    expect((await row()).data.timeEntries).toEqual([closed, { ...entry, exitTime: "16:00" }])
    // Sin una fecha legible no se sabe si el día está cerrado: se rechaza.
    await expect(saveEntries({ ...closed, date: "2026-11" })).rejects.toThrow("fecha")
  })

  it("mantiene permisos, control de revisión y funciones internas privadas", async () => {
    const call = (user: string, section: string, revision: number) => asUser(user, () => db.query<any>(
      "select public.save_company_section($1,$2,$3::jsonb,$4) as revision", [SECTIONS_COMPANY, section, JSON.stringify({ costs: [], timeEntries: [] }), revision]))
    const { revision } = await row()
    await expect(call(CASHIER, "asistencia", revision)).rejects.toThrow("permiso")
    await expect(call(OTHER, "costos", revision)).rejects.toThrow("permiso")
    expect((await call(CASHIER, "costos", Number(revision) - 1)).rows[0].revision).toBeNull()
    expect(Number((await call(CASHIER, "costos", revision)).rows[0].revision)).toBe(Number(revision) + 1)
    await expect(asUser(CASHIER, () => db.query("select planilla_private.has_text('1')"))).rejects.toThrow("permission denied")
  })

  it("period_key coincide con la app y no falla con fechas imposibles", async () => {
    for (const date of ["2026-12-01", "2026-12-15", "2026-12-16", "2028-02-29", "2026-02-31"]) {
      expect((await db.query<any>("select public.period_key($1) as key", [date])).rows[0].key).toBe(periodKeyForDate(date))
    }
  })

  it("valida miles de registros sin acercarse al límite de tiempo", async () => {
    const many = Array.from({ length: 5000 }, (_, i) => ({ ...entry, id: `t${i}` }))
    await saveEntries(...many)
    // El peor caso: todos existen y todos cambiaron.
    const start = performance.now()
    await saveEntries(...many.map(e => ({ ...e, exitTime: "18:00" })))
    expect(performance.now() - start).toBeLessThan(8000)
    expect((await row()).data.timeEntries).toHaveLength(5000)
  }, 30000)
})
