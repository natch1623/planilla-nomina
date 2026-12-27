import type { ClosedPeriod, Employee, EmployeeSummary, PayPeriod } from "../types"
import { getPeriodDates } from "../store"
import { calcPeriodSummary, rulesFrom } from "./calculations"

/** Una quincena cerrada que se pagó con otro salario que el del historial. */
export interface PayMismatch {
  periodKey: string
  period: PayPeriod
  /** Lo devengado al cerrar, antes de descuentos. */
  paid: number
  expected: number
  /** Positivo = se pagó de menos. */
  difference: number
}

const earned = (s: EmployeeSummary) => s.regularPay + s.overtimePay + s.holidayPay

/**
 * Qué quincenas cerradas cambiarían con el historial de salario actual, que es
 * lo que pasa al registrar un aumento con fecha pasada. Solo informa: el
 * cierre es lo que de verdad se pagó y no se toca solo.
 */
export function findPayMismatches(employee: Employee, closedPeriods: ClosedPeriod[]): PayMismatch[] {
  const changes = (employee.payHistory ?? []).filter((c) => c.from !== "")
  if (changes.length === 0) return []
  const first = changes.reduce((min, c) => (c.from < min ? c.from : min), changes[0].from)

  return closedPeriods
    .flatMap((closed): PayMismatch[] => {
      // Antes del primer cambio el historial solo dice «lo de siempre»: pudo
      // haber otros salarios que nadie registró, y no hay nada que comparar.
      if (!closed.snapshot || getPeriodDates(closed.period).end < first) return []
      const summary = closed.summaries.find((s) => s.employee.id === employee.id)
      if (!summary) return []
      const now = calcPeriodSummary(
        {
          ...summary.employee,
          payHistory: employee.payHistory,
          // Aquí solo se compara el salario: si ese cierre no se repartió por
          // fecha de ingreso o salida, tampoco se reparte lo esperado.
          ...(summary.employment ? {} : { startDate: "", endDate: "" }),
        },
        closed.snapshot.timeEntries,
        closed.period,
        rulesFrom(closed.snapshot as Parameters<typeof rulesFrom>[0]),
      )
      const paid = earned(summary)
      const expected = earned(now)
      const difference = expected - paid
      if (Math.abs(difference) < 0.005) return []
      return [{ periodKey: closed.key, period: closed.period, paid, expected, difference }]
    })
    .sort((a, b) => a.periodKey.localeCompare(b.periodKey))
}
