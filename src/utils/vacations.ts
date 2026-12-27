import type { Employee, TimeEntry } from "../types"
import { addDays, datesBetween } from "./dates"
import { isValidChangeDate, modalityAt } from "./modality"
import { scheduleForDate } from "./schedule"

/**
 * Saldo de vacaciones según el Código de Trabajo (art. 54): 30 días por cada
 * once meses de servicio, a razón de uno por cada once días. Descansos,
 * feriados e incapacidad cuentan como servicio; las ausencias no. El tiempo de
 * vacaciones tampoco suma, para que un año completo dé 30 días y no más.
 */
const PERIOD_SERVICE_DAYS = 335 // once meses
const PERIOD_VACATION_DAYS = 30
const SERVICE_PER_DAY = 11

/** Dos períodos: lo máximo que se puede acumular como descanso (art. 59). */
export const MAX_ACCUMULATED = 2 * PERIOD_VACATION_DAYS

export function accruedFor(serviceDays: number): number {
  const rest = serviceDays % PERIOD_SERVICE_DAYS
  return Math.floor(serviceDays / PERIOD_SERVICE_DAYS) * PERIOD_VACATION_DAYS +
    Math.min(PERIOD_VACATION_DAYS, rest / SERVICE_PER_DAY)
}

export interface VacationBalance {
  /** Desde cuándo se cuenta: el ingreso o el día siguiente al saldo inicial. */
  from: string
  initial: number
  accrued: number
  taken: number
  /** De los tomados, los días libres que quedaron en medio de las vacaciones. */
  between: number
  /** Anotados después de la fecha del saldo; todavía no se restan. */
  scheduled: number
  balance: number
}

export type VacationStatus =
  | { kind: "ok"; value: VacationBalance }
  /** Servicios profesionales: no genera vacaciones. */
  | { kind: "no-aplica" }
  /** Falta la fecha de ingreso. */
  | { kind: "sin-ingreso" }
  /** Trabajaba aquí antes de los registros: no se sabe qué tomó entonces. */
  | { kind: "sin-saldo" }

/** El primer día anotado de la empresa: antes de él no hay cómo saber qué tomó nadie. */
export function firstRecordedDay(entries: TimeEntry[]): string {
  return entries.reduce((min, e) => (min === "" || e.date < min ? e.date : min), "")
}

/**
 * Días de vacaciones de alguien, por fecha. Las vacaciones son días corridos:
 * si solo se anotaron los laborables, el fin de semana que queda en medio
 * también cuenta.
 */
function vacationDays(employee: Employee, own: TimeEntry[]): Map<string, "marcado" | "medio"> {
  const byDate = new Map(own.map((e) => [e.date, e]))
  const marked = own.filter((e) => e.dayType === "vacaciones").map((e) => e.date).sort()
  const days = new Map<string, "marcado" | "medio">(marked.map((d) => [d, "marcado"]))
  marked.slice(1).forEach((date, i) => {
    const gap = datesBetween(addDays(marked[i], 1), addDays(date, -1))
    const free = gap.every((d) => {
      const entry = byDate.get(d)
      if (!entry) return !scheduleForDate(employee, d)
      return entry.dayType === "descanso" || (entry.dayType === "feriado" && !entry.entryTime)
    })
    if (free) for (const d of gap) days.set(d, "medio")
  })
  return days
}

export function vacationStatus(
  employee: Employee,
  entries: TimeEntry[],
  asOf: string,
  firstDay = firstRecordedDay(entries),
): VacationStatus {
  const history = !!employee.modalityHistory?.length
  if (!history && employee.category !== "empleado") return { kind: "no-aplica" }

  const start = isValidChangeDate(employee.startDate) ? employee.startDate : ""
  // Un saldo inicial anterior al ingreso es de otra contratación.
  const base = employee.vacationBase && employee.vacationBase.date >= start ? employee.vacationBase : null
  if (!base && !start) return { kind: "sin-ingreso" }
  if (!base && (firstDay === "" || start < firstDay) && start <= asOf) return { kind: "sin-saldo" }

  const from = base ? addDays(base.date, 1) : start
  const to = employee.endDate && employee.endDate < asOf ? employee.endDate : asOf
  const own = entries.filter((e) => e.employeeId === employee.id)
  const days = vacationDays(employee, own)
  const absent = new Set(own.filter((e) => e.dayType === "ausencia").map((e) => e.date))

  let service = 0
  let contract = 0
  if (from <= to) {
    for (const date of datesBetween(from, to)) {
      if (history && modalityAt(employee, date).category !== "empleado") continue
      contract += 1
      if (!days.has(date) && !absent.has(date)) service += 1
    }
  }
  if (history && contract === 0 && !base && employee.category !== "empleado") return { kind: "no-aplica" }

  const within = [...days].filter(([d]) => d >= from && d <= to)
  const initial = base?.days ?? 0
  const accrued = accruedFor(service)
  return {
    kind: "ok",
    value: {
      from,
      initial,
      accrued,
      taken: within.length,
      between: within.filter(([, k]) => k === "medio").length,
      scheduled: [...days.keys()].filter((d) => d > to && d >= from).length,
      balance: initial + accrued - within.length,
    },
  }
}

/** «12.5 días», sin decimales de más. */
export function fmtVacation(n: number): string {
  const rounded = Math.round(n * 10) / 10 || 0
  return `${rounded} ${Math.abs(rounded) === 1 ? "día" : "días"}`
}
