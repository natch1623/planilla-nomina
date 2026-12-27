import type {
  AppData,
  ClosedPeriod,
  Employee,
  EmployeeSummary,
  EmploymentRange,
  PayPeriod,
  PayrollAdjustment,
  TimeEntry,
} from "../types"
import { getPeriodDates, MONTHS_ES, periodFromIndex, periodIndex, periodKey } from "../store"
import { calcEmployeeSummary, calcPeriodSummary, employeesInPeriod, rulesFrom } from "./calculations"
import type { PayrollRules } from "./calculations"
import { formatDate } from "./dates"
import { modalitySegments } from "./modality"
import { paySegments } from "./salary"

/**
 * Décimo tercer mes: lo ganado en cuatro meses dividido entre doce.
 *
 * Se paga en tres partidas y cada una abarca exactamente ocho quincenas, así
 * que no hace falta partir ninguna:
 *
 * - 15 de abril: del 16 de diciembre al 15 de abril
 * - 15 de agosto: del 16 de abril al 15 de agosto
 * - 15 de diciembre: del 16 de agosto al 15 de diciembre
 *
 * Todo sale de lo ya registrado: aquí no se guarda ni se cambia nada de la
 * planilla. Una quincena cerrada aporta sus montos congelados; una abierta,
 * el cálculo de hoy.
 *
 * El impuesto sobre la renta NO se calcula: depende del ingreso anual.
 */

/** Descuento del seguro social sobre el décimo; se puede cambiar en pantalla. */
export const DEFAULT_DECIMO_RATE = 7.25

const PERIODS_PER_PARTIDA = 8

export interface Partida {
  /** Número correlativo: sumar o restar uno da la siguiente o la anterior. */
  index: number
  label: string
  start: string
  end: string
  payDate: string
  periods: PayPeriod[]
}

export function partidaFromIndex(index: number): Partida {
  // La quincena 0 es el 1–15 de enero; cada partida arranca una antes de un
  // múltiplo de ocho: 16 de diciembre, 16 de abril y 16 de agosto.
  const first = index * PERIODS_PER_PARTIDA - 1
  const periods = Array.from({ length: PERIODS_PER_PARTIDA }, (_, i) => periodFromIndex(first + i))
  const last = periods[periods.length - 1]
  const end = getPeriodDates(last).end
  return {
    index,
    label: `Partida de ${MONTHS_ES[last.month - 1].toLowerCase()} ${last.year}`,
    start: getPeriodDates(periods[0]).start,
    end,
    payDate: end,
    periods,
  }
}

/** La partida a la que pertenece una quincena. */
export function partidaForPeriod(period: PayPeriod): Partida {
  return partidaFromIndex(Math.floor((periodIndex(period) + 1) / PERIODS_PER_PARTIDA))
}

/**
 * De dónde salió el monto de una quincena:
 * - `cerrada`: congelado al cerrar la planilla
 * - `abierta`: calculado hoy, puede cambiar
 * - `sin-datos`: no hay nada anotado de esa persona
 * - `sin-derecho`: servicios profesionales
 * - `antes`: aún no había ingresado
 * - `futura`: no ha empezado
 */
export type DecimoSource = "cerrada" | "abierta" | "sin-datos" | "sin-derecho" | "antes" | "despues" | "futura"

export interface DecimoPeriod {
  key: string
  period: PayPeriod
  source: DecimoSource
  amount: number
}

export interface DecimoOptions {
  rate: number
  includeBonuses: boolean
  /** Lo ganado en el período que no está en la planilla, por colaborador. */
  other: Record<string, number>
}

export const DEFAULT_DECIMO_OPTIONS: DecimoOptions = {
  rate: DEFAULT_DECIMO_RATE,
  includeBonuses: false,
  other: {},
}

export interface DecimoRow {
  employee: Employee
  periods: DecimoPeriod[]
  /** Lo que suman las quincenas de la planilla. */
  payroll: number
  other: number
  base: number
  decimo: number
  rate: number
  socialSecurity: number
  net: number
  warnings: string[]
}

export interface DecimoResult {
  partida: Partida
  rows: DecimoRow[]
  totals: Pick<DecimoRow, "base" | "decimo" | "socialSecurity" | "net">
  /** Quincenas ya empezadas y sin cerrar: sus montos todavía pueden cambiar. */
  open: PayPeriod[]
  pending: PayPeriod[]
}

/** A centavos. El epsilon evita que 1.005 baje a 1.00 por el binario. */
const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/**
 * Qué parte de lo ganado corresponde a contrato laboral. Los servicios
 * profesionales no generan décimo; si alguien cambió de modalidad a mitad de
 * quincena, solo cuenta el tramo como empleado.
 */
export function contractShare(
  employee: Employee,
  entries: TimeEntry[],
  period: PayPeriod,
  rules: PayrollRules,
  worked?: EmploymentRange,
): number {
  if (!employee.modalityHistory?.length) return employee.category === "empleado" ? 1 : 0
  const segments = modalitySegments(employee, period)
  const contract = segments.filter((s) => s.category === "empleado")
  if (contract.length === 0) return 0
  if (contract.length === segments.length) return 1

  // El motor ya sabe repartir el salario por tramos para cobrar el seguro.
  // Con 100 % en los de contrato y 0 % en los demás, ese "seguro" es
  // justamente lo ganado con contrato.
  const own = entries.filter((e) => e.employeeId === employee.id)
  const pays = paySegments(employee, period)
  const whole = calcEmployeeSummary(
    employee, own, rules, 0, 0,
    segments.map((s) => ({
      ...s,
      socialSecurityRate: s.category === "empleado" ? 100 : 0,
      educationRate: 0,
    })),
    pays,
    worked,
  )
  const inContract = own.filter((e) => contract.some((s) => e.date >= s.start && e.date <= s.end))
  const extras = calcEmployeeSummary(employee, inContract, rules, 0, 0, undefined, pays)
  const total = earned(whole)
  if (total <= 0) return 0
  // Según la ley, ese "seguro" ya incluye las extras y los recargos.
  if (whole.overtimeInSalary) return whole.socialSecurityDeduction / total
  return (whole.socialSecurityDeduction + extras.overtimePay + extras.holidayPay) / total
}

/**
 * Lo devengado en una quincena. Se suman los conceptos en vez de usar
 * `grossSalary`: en los cierres antiguos el bruto ya traía las extras y
 * sumarlas otra vez las contaría dos veces.
 */
function earned(s: Pick<EmployeeSummary, "regularPay" | "overtimePay" | "holidayPay">): number {
  return s.regularPay + s.overtimePay + s.holidayPay
}

function bonuses(employeeId: string, key: string, adjustments: PayrollAdjustment[]): number {
  return adjustments
    .filter((a) => a.employeeId === employeeId && a.periodKey === key && a.kind === "bono")
    .reduce((sum, a) => sum + a.amount, 0)
}

interface PeriodSource {
  period: PayPeriod
  key: string
  start: string
  end: string
  closed: ClosedPeriod | null
  rules: PayrollRules
  entries: TimeEntry[]
  adjustments: PayrollAdjustment[]
  summaries: Map<string, EmployeeSummary>
}

/** Los datos de una quincena: los de su cierre o, si sigue abierta, los de hoy. */
function loadPeriod(data: AppData, period: PayPeriod, today: string): PeriodSource {
  const key = periodKey(period)
  const { start, end } = getPeriodDates(period)
  const closed = data.closedPeriods.find((c) => c.key === key) ?? null
  const source = closed ? { ...data, overtimeMode: "profesional" as const, ...closed.snapshot } : data
  const rules = rulesFrom(source)
  const entries = source.timeEntries.filter((e) => e.date >= start && e.date <= end)
  const summaries = closed
    ? closed.summaries
    : start > today
      ? []
      : employeesInPeriod(data.employees, entries, period).map((e) => calcPeriodSummary(e, entries, period, rules))
  return {
    period, key, start, end, closed, rules, entries,
    adjustments: source.manualAdjustments,
    summaries: new Map(summaries.map((s) => [s.employee.id, s])),
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function employeeRow(
  employee: Employee,
  sources: PeriodSource[],
  options: DecimoOptions,
  today: string,
): DecimoRow {
  const warnings: string[] = []
  let unpaidLeave = 0

  const periods = sources.map((src): DecimoPeriod => {
    const result = (source: DecimoSource, amount = 0): DecimoPeriod => ({
      key: src.key, period: src.period, source, amount: cents(amount),
    })
    if (!src.closed) {
      if (src.start > today) return result("futura")
      // Un salario fijo cobra completo aunque no se anote nada: sin este corte
      // también "cobraría" las quincenas anteriores a su contratación.
      const hasEntries = src.entries.some((e) => e.employeeId === employee.id)
      if (employee.startDate && src.end < employee.startDate && !hasEntries) return result("antes")
      if (employee.endDate && src.start > employee.endDate && !hasEntries) return result("despues")
    }
    const summary = src.summaries.get(employee.id)
    if (!summary) return result("sin-datos")

    const share = contractShare(summary.employee, src.entries, src.period, src.rules, summary.employment)
    if (share === 0) return result("sin-derecho")

    const bonus = options.includeBonuses ? bonuses(employee.id, src.key, src.adjustments) : 0
    const amount = earned(summary) * share + bonus
    if (summary.employee.paymentType !== "fixed") {
      if (!src.rules.paySickLeave) unpaidLeave += summary.dayCounts?.incapacidad ?? 0
      if (!src.rules.payVacations) unpaidLeave += summary.dayCounts?.vacaciones ?? 0
    } else if (!summary.employment && employee.startDate > src.start && employee.startDate <= src.end) {
      warnings.push("Ingresó a mitad de una quincena: confirma cuánto se le pagó en esa")
    }
    if (amount === 0 && summary.entriesCount === 0) return result("sin-datos")
    return result(src.closed ? "cerrada" : "abierta", amount)
  })

  const missing = periods.filter((p) => p.source === "sin-datos").length
  if (missing > 0) {
    warnings.unshift(
      `${plural(missing, "quincena", "quincenas")} sin nada registrado: si trabajó, agrega lo ganado en «Otros ingresos»`,
    )
  }
  if (unpaidLeave > 0) {
    warnings.push(
      `${plural(unpaidLeave, "día", "días")} de incapacidad o vacaciones que la planilla no pagó: pueden contar para el décimo`,
    )
  }
  const early = periods.filter((p, i) => p.amount > 0 && sources[i].end < employee.startDate).length
  if (early > 0) {
    warnings.push(
      `Cobró ${plural(early, "quincena anterior", "quincenas anteriores")} a su fecha de ingreso: revisa la ficha o esos cierres`,
    )
  }
  if (employee.endDate && employee.endDate < today) {
    warnings.push(
      `Salió el ${formatDate(employee.endDate)}: su décimo proporcional suele pagarse con la liquidación; confirma que no se le haya pagado ya`,
    )
  }
  if (!employee.startDate) warnings.push("Sin fecha de ingreso en su ficha")

  const payroll = cents(periods.reduce((sum, p) => sum + p.amount, 0))
  const other = cents(Math.max(0, options.other[employee.id] ?? 0))
  const base = cents(payroll + other)
  const decimo = cents(base / 12)
  // Con 0 % en la ficha la empresa no le descuenta seguro; el décimo tampoco.
  const rate = employee.socialSecurityRate > 0 ? options.rate : 0
  const socialSecurity = cents(decimo * (rate / 100))
  return {
    employee, periods, payroll, other, base, decimo, rate, socialSecurity,
    net: cents(decimo - socialSecurity),
    warnings,
  }
}

/** Lo ganado por una sola persona en las quincenas dadas, con las mismas reglas del décimo. */
export function decimoRowFor(
  data: AppData,
  employee: Employee,
  periods: PayPeriod[],
  options: DecimoOptions,
  today: string,
): DecimoRow {
  return employeeRow(employee, periods.map((p) => loadPeriod(data, p, today)), options, today)
}

export function calcDecimo(
  data: AppData,
  partida: Partida,
  options: DecimoOptions,
  today: string,
): DecimoResult {
  const sources = partida.periods.map((p) => loadPeriod(data, p, today))

  // Los de la ficha y, además, quien ya no está en ella pero cobró en un cierre.
  const people = new Map<string, Employee>()
  for (const src of sources) {
    for (const s of src.summaries.values()) {
      // La última quincena con contrato dice con qué seguro cotizaba.
      const seen = people.get(s.employee.id)
      if (!seen || s.employee.category === "empleado") people.set(s.employee.id, s.employee)
    }
  }
  const order: Employee[] = []
  for (const e of data.employees) {
    const seen = people.get(e.id)
    people.delete(e.id)
    if (!seen && !e.active) continue
    order.push(seen ? { ...e, socialSecurityRate: seen.socialSecurityRate } : e)
  }
  order.push(...people.values())

  const rows = order
    .map((e) => employeeRow(e, sources, options, today))
    .filter((r) => {
      if (r.base > 0) return true
      // En cero solo interesa quien debería tener algo: un olvido, no un ajeno.
      const everEntitled = r.periods.some((p) => p.source === "sin-datos")
      return r.employee.active && r.employee.category === "empleado" && everEntitled
    })

  const sum = (k: "base" | "decimo" | "socialSecurity" | "net") =>
    cents(rows.reduce((total, r) => total + r[k], 0))
  return {
    partida,
    rows,
    totals: { base: sum("base"), decimo: sum("decimo"), socialSecurity: sum("socialSecurity"), net: sum("net") },
    open: sources.filter((s) => !s.closed && s.start <= today).map((s) => s.period),
    pending: sources.filter((s) => !s.closed && s.start > today).map((s) => s.period),
  }
}

/* ------------------------------------------------------- Preferencias */

/**
 * El porcentaje y los «otros ingresos» van en su propia clave de este equipo,
 * fuera de `AppData`: el servidor valida campo por campo lo que recibe y no
 * conoce estos.
 */
export const decimoStorageKey = (companyId: string) => `planilla_decimo_${companyId}`

interface StoredDecimo {
  rate: number
  includeBonuses: boolean
  /** `partida → colaborador → monto` */
  other: Record<string, Record<string, number>>
}

export function parseDecimoPrefs(raw: string | null): StoredDecimo {
  const clean: StoredDecimo = { rate: DEFAULT_DECIMO_RATE, includeBonuses: false, other: {} }
  try {
    const value = JSON.parse(raw ?? "null")
    if (!value || typeof value !== "object") return clean
    if (typeof value.rate === "number" && value.rate >= 0 && value.rate <= 100) clean.rate = value.rate
    clean.includeBonuses = value.includeBonuses === true
    for (const [partida, people] of Object.entries(value.other ?? {})) {
      for (const [id, amount] of Object.entries((people as Record<string, unknown>) ?? {})) {
        if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) continue
        clean.other[partida] = { ...clean.other[partida], [id]: amount }
      }
    }
  } catch {
    // Dañado: se vuelve a los valores de fábrica sin tocar la planilla.
  }
  return clean
}

export function loadDecimoOptions(companyId: string, partida: number): DecimoOptions {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(decimoStorageKey(companyId))
  } catch {
    // Sin almacenamiento se usa lo de fábrica.
  }
  const stored = parseDecimoPrefs(raw)
  return { rate: stored.rate, includeBonuses: stored.includeBonuses, other: stored.other[partida] ?? {} }
}

/** Devuelve `false` si el equipo no dejó guardar. */
export function saveDecimoOptions(companyId: string, partida: number, options: DecimoOptions): boolean {
  try {
    const stored = parseDecimoPrefs(localStorage.getItem(decimoStorageKey(companyId)))
    const next: StoredDecimo = {
      rate: options.rate,
      includeBonuses: options.includeBonuses,
      other: { ...stored.other, [partida]: options.other },
    }
    localStorage.setItem(decimoStorageKey(companyId), JSON.stringify(next))
    return true
  } catch {
    return false
  }
}
