import type { Employee, EmploymentRange, PayPeriod } from "../types"
import { getPeriodDates } from "../store"
import { datesBetween } from "./dates"
import { isValidChangeDate } from "./modality"

/**
 * Ingreso y salida: entre qué fechas trabaja alguien. De aquí salen quién entra
 * en cada quincena y qué parte del salario fijo le toca en la primera y la
 * última. Sin fechas en la ficha se entiende que estuvo siempre.
 */

type Dates = Pick<Employee, "startDate" | "endDate">

const known = (date: string | undefined) => (date && isValidChangeDate(date) ? date : "")

/** ¿Trabajaba aquí ese día, según las fechas de su ficha? */
export function worksOn(employee: Dates, date: string): boolean {
  const from = known(employee.startDate)
  const to = known(employee.endDate)
  return (!from || date >= from) && (!to || date <= to)
}

/** Los días de la quincena en que trabajaba; `days` es 0 si no coincide ninguno. */
export function employmentIn(employee: Dates, period: PayPeriod): EmploymentRange {
  const { start, end } = getPeriodDates(period)
  const from = known(employee.startDate)
  const to = known(employee.endDate)
  const range = { start: from > start ? from : start, end: to && to < end ? to : end }
  return {
    ...range,
    days: range.start > range.end ? 0 : datesBetween(range.start, range.end).length,
    totalDays: datesBetween(start, end).length,
  }
}

/**
 * ¿Le toca esta quincena? A quien se desactivó sin fecha no se le puede ubicar,
 * así que solo cuenta si está activo; con fecha de salida, las fechas mandan.
 */
export function employedIn(employee: Employee, period: PayPeriod): boolean {
  return (employee.active || !!known(employee.endDate)) && employmentIn(employee, period).days > 0
}

/** Con fecha de salida, estar activo depende de ella: hasta ese día inclusive. */
export function syncEmployment(employee: Employee, today: string): Employee {
  const to = known(employee.endDate)
  if (!to) return employee
  const active = today <= to
  return active === employee.active ? employee : { ...employee, active }
}
