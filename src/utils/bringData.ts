import type { AppData } from "../types"
import { defaultData, mergeAppData, periodKeyForDate } from "../store"
import type { MergePreview } from "../store"

/** Quincenas con algo que traer, de la más reciente a la más antigua. */
export function periodsWithData(data: AppData): { key: string; entries: number; closed: boolean }[] {
  const found = new Map<string, { key: string; entries: number; closed: boolean }>()
  const at = (key: string) => {
    let row = found.get(key)
    if (!row) found.set(key, (row = { key, entries: 0, closed: false }))
    return row
  }
  for (const e of data.timeEntries) at(periodKeyForDate(e.date)).entries++
  for (const a of data.manualAdjustments) at(a.periodKey)
  for (const c of data.closedPeriods) at(c.key).closed = true
  return [...found.values()].sort((a, b) => b.key.localeCompare(a.key))
}

/** Solo la nómina de esas quincenas: ni préstamos ni contabilidad. */
export function payrollSlice(source: AppData, keys: ReadonlySet<string>): AppData {
  const timeEntries = source.timeEntries.filter((e) => keys.has(periodKeyForDate(e.date)))
  const manualAdjustments = source.manualAdjustments.filter((a) => keys.has(a.periodKey))
  const closedPeriods = source.closedPeriods.filter((c) => keys.has(c.key))
  const people = new Set([
    ...timeEntries.map((e) => e.employeeId),
    ...manualAdjustments.map((a) => a.employeeId),
    ...closedPeriods.flatMap((c) => c.summaries.map((s) => s.employee.id)),
  ])
  return {
    ...defaultData,
    employees: source.employees.filter((e) => people.has(e.id)),
    timeEntries,
    manualAdjustments,
    closedPeriods,
    payrollArchives: source.payrollArchives.filter((c) => keys.has(c.key)),
  }
}

export interface BringPreview {
  data: AppData
  counts: MergePreview
  /** Quincenas cerradas allá que aquí ya tenían registros: llegan abiertas. */
  reopened: string[]
  /** Mismo nombre y distinta ficha: quedarían dos. */
  sameName: string[]
}

/**
 * Trae a `current` lo de otra empresa. `keys === null` trae todo. Si un dato
 * está en las dos, queda el de `current`.
 */
export function bringData(current: AppData, source: AppData, keys: ReadonlySet<string> | null): BringPreview {
  const incoming = keys ? payrollSlice(source, keys) : source
  // Un cierre ajeno congelaría la quincena sin contar los registros de aquí,
  // que se quedarían sin pagar: se traen los registros y se cierra a mano.
  const busy = new Set([
    ...current.timeEntries.map((e) => periodKeyForDate(e.date)),
    ...current.manualAdjustments.map((a) => a.periodKey),
  ])
  const alreadyClosed = new Set(current.closedPeriods.map((c) => c.key))
  const reopened = incoming.closedPeriods
    .filter((c) => busy.has(c.key) && !alreadyClosed.has(c.key))
    .map((c) => c.key)
  const { data, preview } = mergeAppData(
    current,
    {
      ...incoming,
      closedPeriods: incoming.closedPeriods.filter((c) => !reopened.includes(c.key)),
      // Una quincena que llega abierta vuelve a calcular sus cuotas al cerrarse.
      loans: incoming.loans.map((l) => ({
        ...l,
        charges: Object.fromEntries(Object.entries(l.charges).filter(([key]) => !reopened.includes(key))),
      })),
    },
    "current",
  )
  const clean = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase()
  const here = new Map(current.employees.map((e) => [clean(e.name), e.id]))
  const sameName = incoming.employees
    .filter((e) => here.has(clean(e.name)) && here.get(clean(e.name)) !== e.id && !current.employees.some((c) => c.id === e.id))
    .map((e) => e.name)
  return { data, counts: preview, reopened, sameName }
}
