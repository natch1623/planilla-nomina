import type { AppData, PayPeriod } from "../types"
import { getPeriodDates, periodForDate, periodKey } from "../store"
import { calcWorkedHours, employeesInPeriod, missingTime, recordsHours } from "./calculations"
import { employeeAsOf } from "./salary"
import { employedIn, worksOn } from "./employment"
import { datesBetween } from "./dates"
import { holidayFor, unmarkedHolidays } from "./holidays"
import { scheduleForDate } from "./schedule"

/** Más de esto en un solo día suele ser una hora mal escrita (AM por PM). */
export const LONG_SHIFT_HOURS = 14

export type PeriodIssueKind = "sin-tarifa" | "invalido" | "incompleto" | "turno-largo" | "sin-registro" | "sin-hoy" | "fuera-de-fechas" | "feriado-trabajado" | "feriado-sin-anotar"

export interface PeriodIssue {
  kind: PeriodIssueKind
  title: string
  /** A quién o a qué día afecta, listo para mostrar. */
  items: string[]
  /** Dónde se corrige. */
  tab: "registro" | "empleados"
}

export interface PeriodStatus {
  stage: "futura" | "vacia" | "en-curso" | "lista"
  issues: PeriodIssue[]
}

/**
 * Qué falta para pagar la quincena abierta con tranquilidad. No corrige ni
 * bloquea nada: junta en un solo lugar lo que antes había que ir a buscar día
 * por día en el registro.
 */
export function periodStatus(data: AppData, today: string): PeriodStatus {
  const { start, end } = getPeriodDates(data.currentPeriod)
  const entries = data.timeEntries.filter((e) => e.date >= start && e.date <= end)
  const people = employeesInPeriod(data.employees, entries, data.currentPeriod).map((e) => employeeAsOf(e, data.currentPeriod))
  const byId = new Map(people.map((e) => [e.id, e]))
  const withEntries = new Set(entries.map((e) => e.employeeId))
  const withToday = new Set(entries.filter((e) => e.date === today).map((e) => e.employeeId))
  const first = (name: string) => name.trim().split(/\s+/).slice(0, 2).join(" ") || "Sin nombre"

  const found: Record<PeriodIssueKind, string[]> = {
    "sin-tarifa": [], invalido: [], incompleto: [], "turno-largo": [], "sin-registro": [], "sin-hoy": [], "fuera-de-fechas": [],
    "feriado-trabajado": [], "feriado-sin-anotar": [],
  }

  for (const e of people) {
    const rate = e.paymentType === "hourly" ? e.hourlyRate : e.paymentType === "daily" ? e.dailyRate : e.fixedSalary
    if (!(rate > 0)) found["sin-tarifa"].push(first(e.name))
    // Un salario fijo sin control de horas cobra completo sin anotar nada.
    if (start <= today && employedIn(e, data.currentPeriod) && !withEntries.has(e.id) && (e.paymentType !== "fixed" || e.trackHours)) {
      found["sin-registro"].push(first(e.name))
    }
    // El último día se cierra muchas veces antes de anotar esa misma jornada,
    // y después el registro ya queda en solo lectura.
    if (
      end === today && worksOn(e, today) && employedIn(e, data.currentPeriod) && withEntries.has(e.id) && !withToday.has(e.id) &&
      (e.paymentType !== "fixed" || e.trackHours) && scheduleForDate(e, today) && !holidayFor(e, today)
    ) {
      found["sin-hoy"].push(first(e.name))
    }
  }

  // A quien no tiene nada anotado ya se le avisa arriba.
  for (const { employee, date } of unmarkedHolidays(people, entries, datesBetween(start, end))) {
    if (date <= today && withEntries.has(employee.id)) {
      found["feriado-sin-anotar"].push(`${first(employee.name)} · día ${Number(date.slice(8))}`)
    }
  }

  for (const entry of [...entries].sort((a, b) => a.date.localeCompare(b.date))) {
    const employee = byId.get(entry.employeeId)
    if (!employee) continue
    const label = `${first(employee.name)} · día ${Number(entry.date.slice(8))}`
    if (!worksOn(employee, entry.date)) found["fuera-de-fechas"].push(label)
    else if (entry.dayType === "trabajo" && holidayFor(employee, entry.date)) found["feriado-trabajado"].push(label)
    if (!recordsHours(employee)) continue
    const missing = missingTime(entry)
    // Hoy es normal que falte la salida: la persona sigue trabajando. El último
    // día sí se avisa, porque es cuando se cierra.
    if (missing === "salida" && entry.date === today && today !== end) continue
    if (missing) {
      found.incompleto.push(label)
      continue
    }
    const worked = calcWorkedHours(entry)
    if (worked.invalid) found.invalido.push(label)
    else if (worked.total > LONG_SHIFT_HOURS) found["turno-largo"].push(`${label} (${Math.round(worked.total * 10) / 10} h)`)
  }

  const meta: [PeriodIssueKind, string, PeriodIssue["tab"]][] = [
    ["sin-tarifa", "Sin tarifa o salario: su pago sale en cero", "empleados"],
    ["invalido", "La entrada y la salida no cuadran: ese día no se paga", "registro"],
    ["incompleto", "Falta la entrada o la salida: ese día no se paga", "registro"],
    ["turno-largo", `Turnos de más de ${LONG_SHIFT_HOURS} horas: revisa AM y PM`, "registro"],
    ["feriado-trabajado", "Feriado anotado como día normal: sale sin recargo", "registro"],
    ["feriado-sin-anotar", "Feriado sin anotar", "registro"],
    ["sin-registro", "Sin ningún día anotado en esta quincena", "registro"],
    ["fuera-de-fechas", "Días anotados antes de su ingreso o después de su salida", "registro"],
    ["sin-hoy", "Falta anotar la jornada de hoy", "registro"],
  ]
  const issues = meta
    .filter(([kind]) => found[kind].length > 0)
    .map(([kind, title, tab]) => ({ kind, title, items: found[kind], tab }))

  const stage = start > today ? "futura" : entries.length === 0 ? "vacia" : end >= today ? "en-curso" : "lista"
  return { stage, issues }
}

/**
 * La quincena que termina hoy —día 15 o último del mes— si sigue abierta y
 * tiene algo que pagar; null cualquier otro día. No depende de la quincena
 * que se esté mirando.
 */
export function periodToCloseToday(data: AppData, today: string): PayPeriod | null {
  const period = periodForDate(today)
  const { start, end } = getPeriodDates(period)
  if (end !== today || data.closedPeriods.some((c) => c.key === periodKey(period))) return null
  const hasPay =
    data.employees.some((e) => employedIn(e, period) && employeeAsOf(e, period).paymentType === "fixed") ||
    data.timeEntries.some((e) => e.date >= start && e.date <= end)
  return hasPay ? period : null
}
