import type {
  ClosedPeriod,
  Employee,
  EmployeeCategory,
  EmployeeSummary,
  ModalityChange,
  PayPeriod,
} from "../types"
import { getPeriodDates, periodKey } from "../store"
import { insurablePay } from "./calculations"
import { addDays, datesBetween } from "./dates"

/** Lo que define una modalidad: categoría y porcentajes de descuento. */
export type Modality = Pick<ModalityChange, "category" | "socialSecurityRate" | "educationRate">

export const MODALITY_LABEL: Record<EmployeeCategory, string> = {
  profesional: "Servicios profesionales",
  empleado: "Contrato laboral",
}

export const MODALITY_SHORT: Record<EmployeeCategory, string> = {
  profesional: "Serv. prof.",
  empleado: "Contrato",
}

/** Porcentajes habituales de cada modalidad; se pueden cambiar en la ficha. */
export function defaultModality(category: EmployeeCategory): Modality {
  return category === "empleado"
    ? { category, socialSecurityRate: 9.75, educationRate: 1.25 }
    : { category, socialSecurityRate: 0, educationRate: 0 }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function isValidChangeDate(date: string): boolean {
  if (!DATE_RE.test(date)) return false
  const [y, m, d] = date.split("-").map(Number)
  const dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d
}

function sortHistory(list: ModalityChange[]): ModalityChange[] {
  // '' (desde el inicio) queda primero porque ordena antes que cualquier fecha.
  return [...list].sort((a, b) => a.from.localeCompare(b.from))
}

function pick(m: Modality): Modality {
  return {
    category: m.category,
    socialSecurityRate: m.socialSecurityRate,
    educationRate: m.educationRate,
  }
}

/**
 * La modalidad en vigor en una fecha `YYYY-MM-DD`.
 *
 * Sin historial manda la ficha. Con historial, la última entrada que empezó
 * en o antes de esa fecha; si la fecha es anterior a todas, la más antigua,
 * porque es lo más cercano que se sabe de ese tiempo.
 */
export function modalityAt(employee: Employee, date: string): Modality {
  // Siempre una copia con solo los tres campos: devolver la entrada entera
  // filtraba su `id` al esparcirla sobre un colaborador.
  return pick(changeAt(employee, date) ?? employee)
}

/** La entrada del historial en vigor en una fecha; null sin historial. */
export function changeAt(employee: Employee, date: string): ModalityChange | null {
  const history = employee.modalityHistory ?? []
  if (history.length === 0) return null
  const sorted = sortHistory(history)
  let found = sorted[0]
  for (const change of sorted) {
    if (change.from <= date) found = change
    else break
  }
  return found
}

/** Un tramo de la quincena con una sola modalidad. */
export interface ModalitySegment extends Modality {
  start: string
  end: string
  days: number
}

/**
 * Los tramos de modalidad dentro de una quincena. Casi siempre uno; dos o
 * más cuando un cambio cae a mitad de período.
 */
export function modalitySegments(employee: Employee, period: PayPeriod): ModalitySegment[] {
  const { start, end } = getPeriodDates(period)
  const history = employee.modalityHistory ?? []
  const cuts = history
    .map((c) => c.from)
    .filter((from) => from > start && from <= end)
    .sort()
  const starts = [start, ...cuts]
  return starts.map((segStart, i) => {
    const segEnd = i + 1 < starts.length ? addDays(starts[i + 1], -1) : end
    return {
      ...modalityAt(employee, segStart),
      start: segStart,
      end: segEnd,
      days: datesBetween(segStart, segEnd).length,
    }
  })
}

/**
 * Huella de la modalidad con que se calculó una quincena. Se guarda en la
 * planilla y permite saber, al revisar un cierre, si se hizo con el mismo
 * historial que hay hoy.
 */
export function segmentsKey(segments: ModalitySegment[]): string {
  return segments
    .map((s) => `${s.start}:${s.category}:${s.socialSecurityRate}:${s.educationRate}`)
    .join("|")
}

/**
 * El colaborador tal como era en una quincena. Si la quincena tiene más de
 * una modalidad, lleva la del último tramo: es la que tenía al cerrarse.
 */
export function employeeForPeriod(employee: Employee, period: PayPeriod): Employee {
  if (!employee.modalityHistory?.length) return employee
  const segments = modalitySegments(employee, period)
  const { category, socialSecurityRate, educationRate } = segments[segments.length - 1]
  return { ...employee, category, socialSecurityRate, educationRate }
}

/** Copia en la ficha la modalidad vigente a una fecha (hoy, normalmente). */
export function syncCurrentModality(employee: Employee, today: string): Employee {
  if (!employee.modalityHistory?.length) return employee
  const { category, socialSecurityRate, educationRate } = modalityAt(employee, today)
  if (
    category === employee.category &&
    socialSecurityRate === employee.socialSecurityRate &&
    educationRate === employee.educationRate
  ) {
    return employee
  }
  return { ...employee, category, socialSecurityRate, educationRate }
}

function sameModality(a: Modality, b: Modality): boolean {
  return (
    a.category === b.category &&
    a.socialSecurityRate === b.socialSecurityRate &&
    a.educationRate === b.educationRate
  )
}

export interface NewModalityChange extends Modality {
  /** Primer día en que aplica; '' solo al editar la modalidad «desde el inicio». */
  from: string
  note: string
  /**
   * Solo cuando todavía no hay historial: la modalidad que tenía antes de
   * `from`. Sin ella se toma la de la ficha, que puede haberse cambiado ya a
   * mano y no ser la anterior real.
   */
  previous?: Modality
}

/**
 * Agrega un cambio al historial, o reemplaza el de `replaceId` al editar.
 * La primera vez se guarda también la modalidad anterior «desde el inicio»,
 * para no perder cómo se pagó antes. Un cambio con la misma fecha que otro
 * lo reemplaza.
 */
export function addModalityChange(
  employee: Employee,
  change: NewModalityChange,
  recordedAt = new Date().toISOString(),
  replaceId?: string,
): Employee {
  let history = (employee.modalityHistory ?? []).filter((c) => c.id !== replaceId)
  const editingInitial =
    replaceId !== undefined &&
    (employee.modalityHistory ?? []).some((c) => c.id === replaceId && c.from === "")
  if (editingInitial ? change.from !== "" : !isValidChangeDate(change.from)) {
    throw new Error("La fecha del cambio no es válida.")
  }
  if (history.length === 0 && !editingInitial) {
    const previous = change.previous ?? employee
    history = [
      {
        id: crypto.randomUUID(),
        from: "",
        ...pick(previous),
        note: "Modalidad anterior al primer cambio registrado",
        recordedAt,
      },
    ]
  }
  const entry: ModalityChange = {
    id: replaceId ?? crypto.randomUUID(),
    from: change.from,
    ...pick(change),
    note: change.note.trim(),
    recordedAt,
  }
  return {
    ...employee,
    modalityHistory: sortHistory([
      ...history.filter((c) => c.from !== change.from),
      entry,
    ]),
  }
}

/**
 * Quita una entrada del historial. Si solo queda la modalidad «desde el
 * inicio», el historial ya no aporta nada y se vacía: la ficha vuelve a
 * mandar con esa modalidad.
 */
export function removeModalityChange(employee: Employee, id: string): Employee {
  const rest = (employee.modalityHistory ?? []).filter((c) => c.id !== id)
  if (rest.length === 1) {
    return { ...employee, ...pick(rest[0]), modalityHistory: [] }
  }
  if (rest.length > 0 && rest[0].from !== "") {
    // Sin la entrada inicial, la más antigua pasa a valer desde el inicio.
    rest[0] = { ...rest[0], from: "" }
  }
  return { ...employee, modalityHistory: rest }
}

/** ¿Agregar este cambio no cambiaría nada respecto de lo que ya regía ese día? */
export function isRedundantChange(
  employee: Employee,
  change: NewModalityChange,
  replaceId?: string,
): boolean {
  const others = (employee.modalityHistory ?? []).filter((c) => c.id !== replaceId)
  if (others.length === 0) return false
  const rest = { ...employee, modalityHistory: others }
  const exact = others.find((c) => c.from === change.from)
  if (exact) return sameModality(exact, change)
  return sameModality(modalityAt(rest, change.from), change)
}

/** Seguro social + educativo que tocan sobre una base, repartida por días entre tramos. */
export function proratedDeduction(base: number, segments: ModalitySegment[]): number {
  const total = segments.reduce((n, s) => n + s.days, 0)
  if (total === 0) return 0
  return segments.reduce(
    (sum, s) =>
      sum + base * (s.days / total) * ((s.socialSecurityRate + s.educationRate) / 100),
    0,
  )
}

/** Una quincena cerrada cuyo descuento no corresponde a la modalidad de ese período. */
export interface ModalityMismatch {
  periodKey: string
  period: PayPeriod
  employeeId: string
  employeeName: string
  /** Modalidad con la que se cerró la quincena. */
  registered: EmployeeCategory
  /** Tramos que le correspondían según el historial. */
  expected: ModalitySegment[]
  /** Base imponible de la quincena cerrada. */
  regularPay: number
  /** Seguro social + educativo descontados al cerrar. */
  registeredDeduction: number
  /**
   * Seguro social + educativo que correspondían. En una quincena partida es
   * una estimación por días: el cálculo exacto se hace al recalcularla.
   */
  expectedDeduction: number
  /** expected − registered: positivo = se descontó de menos. */
  difference: number
}

const CENT = 0.005

function summaryMatches(s: EmployeeSummary, segments: ModalitySegment[], expectedDeduction: number): boolean {
  const registered = (s.socialSecurityDeduction || 0) + (s.educationDeduction || 0)
  // Cerrada con este mismo historial: el cálculo ya fue el correcto.
  if (s.modalityKey !== undefined) return s.modalityKey === segmentsKey(segments)
  if (segments.length > 1) return Math.abs(registered - expectedDeduction) <= CENT
  const expected = segments[0]
  if (s.employee.category !== expected.category) return false
  return expected.category === "profesional"
    ? registered <= CENT
    : !(registered <= CENT && expectedDeduction > CENT)
}

/**
 * Revisa las quincenas cerradas de quienes tienen historial de modalidad y
 * devuelve las que no cuadran: cerradas con otra modalidad, servicios
 * profesionales con descuento, contrato laboral sin él, o una quincena
 * partida que se cerró con otro reparto.
 *
 * Solo informa. Corregir una quincena cerrada es recalcularla: se reabre y
 * se vuelve a cerrar, y el cierre anterior queda en el historial de cierres.
 */
export function findModalityMismatches(
  employees: Employee[],
  closedPeriods: ClosedPeriod[],
): ModalityMismatch[] {
  const withHistory = new Map(
    employees.filter((e) => e.modalityHistory?.length).map((e) => [e.id, e]),
  )
  const out: ModalityMismatch[] = []
  for (const closed of closedPeriods) {
    for (const s of closed.summaries) {
      const employee = withHistory.get(s.employee.id)
      if (!employee) continue
      const segments = modalitySegments(employee, closed.period)
      const regularPay = insurablePay(s) || 0
      const expectedDeduction = proratedDeduction(regularPay, segments)
      if (summaryMatches(s, segments, expectedDeduction)) continue
      const registeredDeduction =
        (s.socialSecurityDeduction || 0) + (s.educationDeduction || 0)
      out.push({
        periodKey: closed.key ?? periodKey(closed.period),
        period: closed.period,
        employeeId: employee.id,
        employeeName: employee.name,
        registered: s.employee.category,
        expected: segments,
        regularPay,
        registeredDeduction,
        expectedDeduction,
        difference: expectedDeduction - registeredDeduction,
      })
    }
  }
  return out.sort(
    (a, b) =>
      a.periodKey.localeCompare(b.periodKey) ||
      a.employeeName.localeCompare(b.employeeName),
  )
}
