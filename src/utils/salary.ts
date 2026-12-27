import type { Employee, PayChange, PayPeriod, PaymentType } from "../types"
import { getPeriodDates } from "../store"
import { addDays, datesBetween } from "./dates"
import { employeeForPeriod, isValidChangeDate } from "./modality"

/**
 * Salario con fecha efectiva: aumentos, reducciones y cambios de método de
 * pago. Funciona igual que el historial de modalidad (`modality.ts`): cada día
 * se paga con lo que regía ese día, y la ficha solo refleja lo vigente hoy.
 */

/** Lo que define cuánto cobra alguien. */
export type Pay = Pick<PayChange, "paymentType" | "hourlyRate" | "dailyRate" | "fixedSalary">

/** Un tramo de la quincena con un solo salario. */
export interface PaySegment extends Pay {
  start: string
  end: string
  days: number
}

const AMOUNT_FIELD = {
  hourly: "hourlyRate",
  daily: "dailyRate",
  fixed: "fixedSalary",
} as const satisfies Record<PaymentType, keyof Pay>

export const PAY_UNIT: Record<PaymentType, string> = {
  hourly: "por hora",
  daily: "por día",
  fixed: "por quincena",
}

/** El monto que cuenta según el método de pago. */
export function payAmount(pay: Pay): number {
  return pay[AMOUNT_FIELD[pay.paymentType]]
}

export function withAmount(paymentType: PaymentType, amount: number): Pay {
  return { paymentType, hourlyRate: 0, dailyRate: 0, fixedSalary: 0, [AMOUNT_FIELD[paymentType]]: amount }
}

function pick(p: Pay): Pay {
  return {
    paymentType: p.paymentType,
    hourlyRate: p.hourlyRate,
    dailyRate: p.dailyRate,
    fixedSalary: p.fixedSalary,
  }
}

export function samePay(a: Pay, b: Pay): boolean {
  return a.paymentType === b.paymentType && payAmount(a) === payAmount(b)
}

// '' (desde el inicio) queda primero porque ordena antes que cualquier fecha.
const sorted = (list: PayChange[]) => [...list].sort((a, b) => a.from.localeCompare(b.from))

/** La entrada en vigor en una fecha; null sin historial. */
export function payChangeAt(employee: Employee, date: string): PayChange | null {
  const history = sorted(employee.payHistory ?? [])
  if (history.length === 0) return null
  return history.filter((c) => c.from <= date).pop() ?? history[0]
}

export function payAt(employee: Employee, date: string): Pay {
  return pick(payChangeAt(employee, date) ?? employee)
}

/** El colaborador con el salario que tenía un día. */
export function employeeOn(employee: Employee, date: string): Employee {
  return employee.payHistory?.length ? { ...employee, ...payAt(employee, date) } : employee
}

/** Los tramos de salario de una quincena: casi siempre uno. */
export function paySegments(employee: Employee, period: PayPeriod): PaySegment[] {
  const { start, end } = getPeriodDates(period)
  const cuts = sorted(employee.payHistory ?? [])
    .map((c) => c.from)
    .filter((from) => from > start && from <= end)
  const starts = [start, ...cuts]
  return starts.map((from, i) => {
    const to = i + 1 < starts.length ? addDays(starts[i + 1], -1) : end
    return { ...payAt(employee, from), start: from, end: to, days: datesBetween(from, to).length }
  })
}

/** El colaborador como era en una quincena: su modalidad y su salario al terminar. */
export function employeeAsOf(employee: Employee, period: PayPeriod): Employee {
  return employeeOn(employeeForPeriod(employee, period), getPeriodDates(period).end)
}

/** Copia en la ficha el salario vigente a una fecha (hoy, normalmente). */
export function syncCurrentPay(employee: Employee, today: string): Employee {
  if (!employee.payHistory?.length) return employee
  const now = payAt(employee, today)
  return samePay(now, employee) ? employee : { ...employee, ...now }
}

export interface NewPayChange extends Pay {
  from: string
  note: string
  /** Solo en el primer cambio: cuánto ganaba antes de `from`. */
  previous?: Pay
}

/**
 * Agrega un cambio, o reemplaza el de `replaceId` al editar. La primera vez
 * guarda también el salario anterior «desde el inicio»: sin él, las quincenas
 * viejas se pagarían con el nuevo.
 */
export function addPayChange(
  employee: Employee,
  change: NewPayChange,
  recordedAt = new Date().toISOString(),
  replaceId?: string,
): Employee {
  const existing = employee.payHistory ?? []
  const editingInitial = existing.some((c) => c.id === replaceId && c.from === "")
  if (editingInitial ? change.from !== "" : !isValidChangeDate(change.from)) {
    throw new Error("La fecha del cambio no es válida.")
  }
  if (!(payAmount(change) > 0)) throw new Error("El salario tiene que ser mayor que cero.")

  let history = existing.filter((c) => c.id !== replaceId)
  if (history.length === 0 && !editingInitial) {
    history = [{
      id: crypto.randomUUID(),
      from: "",
      ...pick(change.previous ?? employee),
      note: "Salario anterior al primer cambio registrado",
      recordedAt,
    }]
  }
  const entry: PayChange = {
    id: replaceId ?? crypto.randomUUID(),
    from: change.from,
    ...pick(change),
    note: change.note.trim(),
    recordedAt,
  }
  const payHistory = sorted([...history.filter((c) => c.from !== change.from), entry])
  if (midPeriodMethodChange(payHistory)) {
    throw new Error("El método de pago solo puede cambiar el día 1 o el 16.")
  }
  return { ...employee, payHistory }
}

/**
 * ¿Algún cambio de método cae a mitad de quincena? No se admite: los días ya
 * anotados sin horas quedarían sin pagar al pasar a cobrar por hora.
 */
export function midPeriodMethodChange(history: PayChange[]): boolean {
  return sorted(history).some(
    (c, i, all) => i > 0 && c.paymentType !== all[i - 1].paymentType && !/-(01|16)$/.test(c.from),
  )
}

/** Quita un cambio. Si solo queda el salario inicial, vuelve a mandar la ficha. */
export function removePayChange(employee: Employee, id: string): Employee {
  const rest = sorted(employee.payHistory ?? []).filter((c) => c.id !== id)
  if (rest.length === 1) return { ...employee, ...pick(rest[0]), payHistory: [] }
  // Sin la entrada inicial, la más antigua pasa a valer desde el inicio.
  if (rest.length > 0) rest[0] = { ...rest[0], from: "" }
  return { ...employee, payHistory: rest }
}

/** Días que comparten dos rangos de fechas. */
export function overlapDays(a: { start: string; end: string }, b: { start: string; end: string }): number {
  const start = a.start > b.start ? a.start : b.start
  const end = a.end < b.end ? a.end : b.end
  return start > end ? 0 : datesBetween(start, end).length
}
