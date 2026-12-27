import type {
  AppData,
  DayCounts,
  DayType,
  Employee,
  EmployeeSummary,
  EmploymentRange,
  Loan,
  PayrollAdjustment,
  PayPeriod,
  TimeEntry,
} from "../types"
import { getPeriodDates, periodKey } from "../store"
import { employedIn, employmentIn } from "./employment"
import { legalDays } from "./laborLaw"
import { loanDeductionFor } from "./loans"
import { modalitySegments, segmentsKey } from "./modality"
import type { ModalitySegment } from "./modality"
import { employeeAsOf, overlapDays, paySegments } from "./salary"
import type { Pay, PaySegment } from "./salary"

/** Los parámetros de cálculo, separados del resto de AppData. */
export interface PayrollRules {
  overtimeThreshold: number
  standardDayHours: number
  holidayRate: number
  payVacations: boolean
  payHolidays: boolean
  paySickLeave: boolean
  /** Sin él, las extras van aparte y sin seguro. */
  overtimeMode?: AppData["overtimeMode"]
}

export function rulesFrom(data: AppData): PayrollRules {
  return {
    overtimeThreshold: data.overtimeThreshold,
    standardDayHours: data.standardDayHours,
    holidayRate: data.holidayRate,
    payVacations: data.payVacations,
    payHolidays: data.payHolidays,
    paySickLeave: data.paySickLeave,
    // Los cierres anteriores a esta opción no la traen.
    overtimeMode: data.overtimeMode ?? "profesional",
  }
}

export const DAY_TYPE_META: Record<DayType, {
  label: string
  short: string
  token: string
}> = {
  trabajo: { label: "Trabajado", short: "Trab.", token: "brand" },
  feriado: { label: "Feriado", short: "Fer.", token: "violet" },
  vacaciones: { label: "Vacaciones", short: "Vac.", token: "teal" },
  incapacidad: { label: "Incapacidad", short: "Inc.", token: "amber" },
  ausencia: { label: "Ausencia", short: "Aus.", token: "danger" },
  descanso: { label: "Descanso", short: "Desc.", token: "muted" },
}

export const DAY_TYPES = Object.keys(DAY_TYPE_META) as DayType[]

export function adjustmentsForPeriod(
  employeeId: string,
  period: PayPeriod,
  adjustments: PayrollAdjustment[],
): PayrollAdjustment[] {
  const key = periodKey(period)
  return adjustments.filter(
    (adjustment) =>
      adjustment.employeeId === employeeId && adjustment.periodKey === key,
  )
}

export function adjustmentTotalFor(
  employeeId: string,
  period: PayPeriod,
  adjustments: PayrollAdjustment[],
): number {
  return adjustmentsForPeriod(employeeId, period, adjustments).reduce(
    (sum, adjustment) =>
      sum + (adjustment.kind === "bono" ? adjustment.amount : -adjustment.amount),
    0,
  )
}

/** Los tipos de día que se registran con horario de entrada y salida. */
export function usesSchedule(dayType: DayType): boolean {
  return dayType === "trabajo" || dayType === "feriado"
}

export interface WorkedHours {
  total: number
  /** La salida es menor o igual que la entrada: el turno cruza la medianoche. */
  crossesMidnight: boolean
  /** El almuerzo consume el turno completo. */
  invalid: boolean
}

/**
 * Horas entre dos marcas `HH:MM` descontando el almuerzo.
 *
 * Es la única implementación del cálculo de un turno: tanto el registro diario
 * como el horario semanal del colaborador pasan por aquí, así que el manejo del
 * turno nocturno no puede divergir entre ambos.
 */
export function spanHours(
  entryTime: string,
  exitTime: string,
  lunchMinutes: number,
): WorkedHours {
  const empty = { total: 0, crossesMidnight: false, invalid: false }
  if (!entryTime || !exitTime) return empty

  const [entryH, entryM] = entryTime.split(":").map(Number)
  const [exitH, exitM] = exitTime.split(":").map(Number)
  if ([entryH, entryM, exitH, exitM].some((n) => !Number.isFinite(n)))
    return empty

  const entryMins = entryH * 60 + entryM
  let exitMins = exitH * 60 + exitM

  // Entrada y salida iguales es ambiguo —¿cero horas o veinticuatro?— y casi
  // siempre es un tipeo. Tratarlo como turno nocturno pagaba 23 h en silencio,
  // así que se rechaza y la cuadrícula lo marca como registro inválido.
  if (exitMins === entryMins) {
    return { total: 0, crossesMidnight: false, invalid: true }
  }

  // Turno nocturno: la salida cae al día siguiente. Antes esto devolvía 0 horas
  // en silencio, así que una jornada 22:00–06:00 no se pagaba.
  const crossesMidnight = exitMins < entryMins
  if (crossesMidnight) exitMins += 24 * 60

  const worked = (exitMins - entryMins - lunchMinutes) / 60
  if (worked <= 0) return { total: 0, crossesMidnight, invalid: true }
  return { total: worked, crossesMidnight, invalid: false }
}

export function calcWorkedHours(
  entry: Pick<TimeEntry, "entryTime" | "exitTime" | "lunchBreak" | "lunchDuration" | "dayType">,
): WorkedHours {
  if (!usesSchedule(entry.dayType ?? "trabajo")) {
    return { total: 0, crossesMidnight: false, invalid: false }
  }
  return spanHours(
    entry.entryTime,
    entry.exitTime,
    entry.lunchBreak ? entry.lunchDuration : 0,
  )
}

/**
 * Qué hora le falta a un día con horario. Se permite guardar un día a medias
 * (se sabe que entró, pero aún no se anotó la salida) y no suma horas hasta
 * completarlo; la interfaz lo marca para que no se pague de menos sin aviso.
 */
export type MissingTime = "entrada" | "salida" | "ambas"

export function missingTime(
  entry: Pick<TimeEntry, "dayType" | "entryTime" | "exitTime">,
): MissingTime | null {
  if (!usesSchedule(entry.dayType)) return null
  // Un feriado sin horas es un feriado no trabajado, no un olvido.
  if (!entry.entryTime && !entry.exitTime) return entry.dayType === "feriado" ? null : "ambas"
  if (!entry.entryTime) return "entrada"
  if (!entry.exitTime) return "salida"
  return null
}

export const MISSING_TIME_LABEL: Record<MissingTime, string> = {
  entrada: "Falta la hora de entrada",
  salida: "Falta la hora de salida",
  ambas: "Faltan las horas de entrada y salida",
}

export interface HourSplit {
  regular: number
  overtime: number
}

export function splitHours(total: number, threshold: number): HourSplit {
  if (total <= threshold) return { regular: total, overtime: 0 }
  return { regular: threshold, overtime: total - threshold }
}

/**
 * Días que se asume tiene una quincena al prorratear un salario fijo.
 *
 * Se usa un valor constante y no el conteo real del calendario: la práctica
 * local reparte un salario mensual en dos quincenas de "15 días" cada una,
 * aunque la segunda vaya de 13 a 16 según el mes. Cambiar esto cambiaría
 * cuánto descuenta una ausencia sin que el usuario lo haya pedido.
 */
export const FIXED_SALARY_PERIOD_DAYS = 15

/** Tarifa diaria equivalente de un salario fijo, para prorratear ausencias y el recargo de feriado. */
export function fixedDayRate(employee: Pick<Employee, "fixedSalary">): number {
  return employee.fixedSalary / FIXED_SALARY_PERIOD_DAYS
}

/**
 * ¿En el registro se anotan entrada y salida? Quien cobra por hora, siempre;
 * salario fijo, solo si se pidió controlar sus horas; por día, nunca.
 */
export function recordsHours(employee: Employee): boolean {
  if (employee.paymentType === "hourly") return true
  return employee.paymentType === "fixed" && !!employee.trackHours
}

/** Salario fijo con control de horas: cuánto debe cumplir en la quincena (0 = sin meta). */
export function requiredHoursFor(employee: Employee): number {
  return employee.paymentType === "fixed" && employee.trackHours
    ? Math.max(0, employee.requiredHours ?? 0)
    : 0
}

/**
 * Horas que da su horario semanal en una quincena de 15 días: lo que se
 * sugiere como meta al activar el control de horas.
 */
export function scheduleHoursPerPeriod(employee: Employee): number {
  const weekly = employee.schedule.reduce(
    (sum, d) =>
      d.works
        ? sum + spanHours(d.entryTime, d.exitTime, d.lunchBreak ? d.lunchDuration : 0).total
        : sum,
    0,
  )
  return Math.round(((weekly * FIXED_SALARY_PERIOD_DAYS) / 7) * 2) / 2
}

/**
 * Horas que cuentan para la meta de un salario fijo: las trabajadas más las
 * de vacaciones, feriado e incapacidad, que el salario ya cubre.
 */
export function hoursTowardGoal(summary: Pick<EmployeeSummary, "regularHours" | "overtimeHours" | "leaveHours">): number {
  return summary.regularHours + summary.overtimeHours + summary.leaveHours
}

function emptyDayCounts(): DayCounts {
  return { trabajo: 0, feriado: 0, vacaciones: 0, incapacidad: 0, ausencia: 0, descanso: 0 }
}

/** ¿Este tipo de día se paga como jornada completa sin trabajar? */
function paidLeaveHours(dayType: DayType, rules: PayrollRules): number {
  if (dayType === "vacaciones")
    return rules.payVacations ? rules.standardDayHours : 0
  if (dayType === "feriado")
    return rules.payHolidays ? rules.standardDayHours : 0
  if (dayType === "incapacidad")
    return rules.paySickLeave ? rules.standardDayHours : 0
  return 0
}

/**
 * `loanDeduction` es la cuota de préstamo del período; se calcula fuera para
 * no acoplar el motor de horas al de préstamos.
 *
 * `segments`, cuando la quincena tiene más de una modalidad (un cambio a
 * mitad de período): los seguros se aplican a lo devengado en cada tramo con
 * los porcentajes de ese tramo. Sin tramos se usan los de `employee`.
 *
 * `pays`, cuando el salario cambió a mitad de la quincena: cada día se paga
 * con el que regía ese día y el salario fijo se reparte por días calendario.
 *
 * `worked`, cuando entró o salió a mitad de la quincena: el salario fijo se
 * paga solo por esos días calendario.
 */
export function calcEmployeeSummary(
  employee: Employee,
  entries: TimeEntry[],
  rules: PayrollRules,
  loanDeduction = 0,
  manualAdjustment = 0,
  segments?: ModalitySegment[],
  pays?: PaySegment[],
  worked?: EmploymentRange,
): EmployeeSummary {
  const empEntries = entries.filter((e) => e.employeeId === employee.id)

  let regularHours = 0
  let overtimeHours = 0
  let holidayHours = 0
  let leaveHours = 0
  let regularPay = 0
  let overtimePay = 0
  let holidayPay = 0
  let restPay = 0
  let daysWorked = 0
  const dayCounts = emptyDayCounts()

  const paySplit = pays && pays.length > 1 ? pays : null
  const payOn = (date: string): Pay =>
    paySplit?.find((p) => date >= p.start && date <= p.end) ?? employee

  // Base imponible acumulada por tramo de modalidad: cada aporte a
  // `regularPay` se anota también con la fecha en que se devengó.
  const split = segments && segments.length > 1 ? segments : null
  const segmentIndex = (date: string) => {
    if (!split) return 0
    const i = split.findIndex((s) => date >= s.start && date <= s.end)
    return i === -1 ? split.length - 1 : i
  }
  const taxable = (split ?? [null]).map(() => 0)
  const addTaxable = (date: string, amount: number) => {
    regularPay += amount
    taxable[segmentIndex(date)] += amount
  }

  // Según la ley, las extras y los recargos también son salario: cotizan.
  const law = legalDays(empEntries, employee, rules)
  const lawTaxable = taxable.map(() => 0)
  const overtimeInSalary = rules.overtimeMode === "legal" &&
    (split ? split.some((s) => s.category === "empleado") : employee.category === "empleado")

  // El salario fijo se otorga completo desde el arranque: las entradas de
  // trabajo no le suman nada porque ya está incluido, y solo una ausencia lo
  // recorta dentro del bucle. Sin esto, un colaborador con salario fijo
  // cobraría cero si no llegara a registrar ni un solo día.
  if (paySplit) {
    const days = paySplit.reduce((n, p) => n + p.days, 0)
    for (const p of paySplit) {
      if (p.paymentType !== "fixed") continue
      const paid = worked
        ? { start: p.start > worked.start ? p.start : worked.start, end: p.end < worked.end ? p.end : worked.end }
        : p
      for (const s of split ?? [p]) {
        addTaxable(s.start, p.fixedSalary * (overlapDays(paid, s) / days))
      }
    }
  } else if (employee.paymentType === "fixed") {
    if (split) {
      // Partido por días calendario de cada tramo.
      const days = split.reduce((n, s) => n + s.days, 0)
      split.forEach((s, i) => {
        const part = days > 0 ? employee.fixedSalary * (overlapDays(s, worked ?? s) / days) : 0
        regularPay += part
        taxable[i] += part
      })
    } else {
      addTaxable("", employee.fixedSalary * (worked ? worked.days / worked.totalDays : 1))
    }
  }

  for (const entry of empEntries) {
    const pay = payOn(entry.date)
    const isDaily = pay.paymentType === "daily"
    const isFixed = pay.paymentType === "fixed"
    const dayRate = isFixed ? fixedDayRate(pay) : 0
    dayCounts[entry.dayType] += 1
    const { total } = calcWorkedHours(entry)
    const legal = law.get(entry)
    const isHoliday = entry.dayType === "feriado"
    const factor = legal ? legal.factor : isHoliday ? rules.holidayRate : 1
    const surcharge = (amount: number) => {
      holidayPay += amount
      if (!isHoliday) restPay += amount
      if (legal) lawTaxable[segmentIndex(entry.date)] += amount
    }

    if (total > 0) {
      daysWorked += 1
      if (isHoliday) holidayHours += total

      if (isFixed) {
        // Referencia de asistencia: el salario ya cubre el día, así que no
        // hay pago adicional ni horas extra.
        regularHours += total
        if (factor !== 1) surcharge(dayRate * (factor - 1))
      } else if (isDaily) {
        // Tarifa fija por día trabajado: no hay horas extra, las horas
        // registradas quedan solo como referencia de asistencia.
        regularHours += total
        addTaxable(entry.date, pay.dailyRate)
        if (factor !== 1) surcharge(pay.dailyRate * (factor - 1))
      } else {
        const { regular, overtime } = legal ?? splitHours(total, rules.overtimeThreshold)
        regularHours += regular
        addTaxable(entry.date, regular * pay.hourlyRate)
        overtimeHours += overtime
        if (legal) {
          // El recargo del día va primero y el de la hora extra se aplica encima.
          const extra = overtime * pay.hourlyRate * legal.factor * legal.rate
          overtimePay += extra
          lawTaxable[segmentIndex(entry.date)] += extra
        } else {
          overtimePay += overtime * pay.hourlyRate * entry.overtimeRate
        }
        // Solo el recargo: la tarifa base ya se contó arriba como imponible.
        if (factor !== 1) surcharge((legal ? regular : total) * pay.hourlyRate * (factor - 1))
      }
    } else if (isFixed && entry.dayType === "ausencia") {
      // La única entrada que le cuesta dinero a un salario fijo: sin esto,
      // "ausencia" dejaría de significar nada distinto de un día libre.
      // Fuera de sus fechas ese día ya no estaba incluido en el salario.
      if (!worked || (entry.date >= worked.start && entry.date <= worked.end)) {
        addTaxable(entry.date, -dayRate)
      }
    } else if (isFixed) {
      // Vacaciones, feriado no trabajado e incapacidad: el salario fijo ya los
      // cubre sin importar los interruptores de Configuración, que solo
      // deciden si un colaborador por hora o por día cobra ese día. Se cuentan
      // como referencia, no como pago adicional.
      if (
        entry.dayType === "vacaciones" ||
        entry.dayType === "feriado" ||
        entry.dayType === "incapacidad"
      ) {
        leaveHours += rules.standardDayHours
      }
    } else {
      // El feriado que no se trabaja se paga por ley (art. 45), diga lo que diga la regla.
      const paid = legal && isHoliday ? rules.standardDayHours : paidLeaveHours(entry.dayType, rules)
      if (paid > 0) {
        leaveHours += paid
        addTaxable(entry.date, isDaily ? pay.dailyRate : paid * pay.hourlyRate)
      }
    }
  }

  // Solo puede quedar negativo un salario fijo con más ausencias que días
  // tiene la quincena; el resto de tipos de pago nunca resta.
  const rawRegularPay = regularPay
  regularPay = Math.max(0, regularPay)

  // El bruto es el salario del período; las horas extra van por separado
  // porque son un pago adicional, no parte del sueldo.
  const grossSalary = regularPay + holidayPay
  // Descuentos solo sobre salario base (horas regulares y días pagados), NO
  // sobre recargos, salvo que la empresa pague según la ley. En una quincena partida, cada tramo con sus porcentajes;
  // si el tope a cero recortó la base, el recorte se reparte igual.
  let socialSecurityDeduction: number
  let educationDeduction: number
  if (split) {
    const scale = rawRegularPay > 0 ? regularPay / rawRegularPay : 0
    socialSecurityDeduction = split.reduce(
      (sum, s, i) => sum + (taxable[i] * scale + lawTaxable[i]) * (s.socialSecurityRate / 100),
      0,
    )
    educationDeduction = split.reduce(
      (sum, s, i) => sum + (taxable[i] * scale + lawTaxable[i]) * (s.educationRate / 100),
      0,
    )
  } else {
    socialSecurityDeduction = (regularPay + lawTaxable[0]) * (employee.socialSecurityRate / 100)
    educationDeduction = (regularPay + lawTaxable[0]) * (employee.educationRate / 100)
  }

  // Un préstamo no puede dejar el pago en negativo: si la cuota supera lo que
  // queda por entregar, se cobra solo hasta donde alcanza y el resto se arrastra
  // solo, porque el saldo se deriva de lo efectivamente descontado.
  //
  // El tope se mide contra TODO lo que se entrega —extras incluidas—, no contra
  // el bruto: separar las extras del salario es una decisión de presentación y
  // no puede cambiar cuánto se le alcanza a descontar a nadie.
  const afterLegal =
    grossSalary + overtimePay - socialSecurityDeduction - educationDeduction
  const appliedLoan = Math.max(0, Math.min(loanDeduction, afterLegal))
  const appliedManualAdjustment = Math.max(
    -(afterLegal - appliedLoan),
    manualAdjustment,
  )

  const totalDeductions =
    socialSecurityDeduction + educationDeduction + appliedLoan
  const netSalary = grossSalary - totalDeductions + appliedManualAdjustment
  const totalPay = netSalary + overtimePay

  return {
    employee,
    regularHours,
    overtimeHours,
    holidayHours,
    leaveHours,
    regularPay,
    overtimePay,
    holidayPay,
    ...(restPay > 0 ? { restPay } : {}),
    ...(overtimeInSalary ? { overtimeInSalary } : {}),
    grossSalary,
    socialSecurityDeduction,
    educationDeduction,
    loanDeduction: appliedLoan,
    totalDeductions,
    manualAdjustment: appliedManualAdjustment,
    netSalary,
    totalPay,
    entriesCount: empEntries.length,
    daysWorked,
    dayCounts,
  }
}

/**
 * Planilla de un colaborador en una quincena, con la modalidad y el salario
 * que le correspondían: repartidos por tramos si cambiaron a mitad de período.
 */
export function calcPeriodSummary(
  employee: Employee,
  periodEntries: TimeEntry[],
  period: PayPeriod,
  rules: PayrollRules,
  loanDeduction = 0,
  manualAdjustment = 0,
): EmployeeSummary {
  const range = employmentIn(employee, period)
  const partial = range.days < range.totalDays
  if (!partial && !employee.modalityHistory?.length && !employee.payHistory?.length) {
    return calcEmployeeSummary(employee, periodEntries, rules, loanDeduction, manualAdjustment)
  }
  const segments = modalitySegments(employee, period)
  const pays = paySegments(employee, period)
  // Por hora y por día ya se paga solo lo anotado: las fechas no lo cambian.
  const worked = partial && pays.some((p) => p.paymentType === "fixed") ? range : undefined
  const summary = calcEmployeeSummary(
    employeeAsOf(employee, period),
    periodEntries,
    rules,
    loanDeduction,
    manualAdjustment,
    segments,
    pays,
    worked,
  )
  return {
    ...summary,
    ...(worked ? { employment: worked } : {}),
    ...(employee.modalityHistory?.length ? { modalityKey: segmentsKey(segments) } : {}),
    ...(pays.length > 1 ? { payChanges: pays } : {}),
  }
}

/**
 * Quiénes entran en una quincena: quienes trabajaban aquí en esas fechas y,
 * además, cualquiera que tenga algún registro en ella. Desactivar a alguien lo saca de las quincenas
 * nuevas, pero sus horas ya trabajadas se siguen viendo y pagando.
 */
export function employeesInPeriod(
  employees: Employee[],
  periodEntries: TimeEntry[],
  period: PayPeriod,
): Employee[] {
  const withEntries = new Set(periodEntries.map((e) => e.employeeId))
  return employees.filter((e) => employedIn(e, period) || withEntries.has(e.id))
}

export function calcPeriodSummaries(
  employees: Employee[],
  entries: TimeEntry[],
  period: PayPeriod,
  rules: PayrollRules,
  loans: Loan[] = [],
  adjustments: PayrollAdjustment[] = [],
): EmployeeSummary[] {
  const { start, end } = getPeriodDates(period)
  const periodEntries = entries.filter((e) => e.date >= start && e.date <= end)
  return employeesInPeriod(employees, periodEntries, period).map((emp) =>
      // Cada quincena paga con la modalidad que regía entonces, no con la de hoy.
      calcPeriodSummary(
        emp,
        periodEntries,
        period,
        rules,
        loanDeductionFor(emp.id, period, loans),
        adjustmentTotalFor(emp.id, period, adjustments),
      ),
    )
}

/** Sobre cuánto se le calculan los seguros a alguien. */
export function insurablePay(s: Pick<EmployeeSummary, "regularPay" | "overtimePay" | "holidayPay" | "overtimeInSalary">): number {
  return s.overtimeInSalary ? s.regularPay + s.overtimePay + s.holidayPay : s.regularPay
}

export interface PeriodTotals {
  /** Salario bruto sin horas extra. */
  gross: number
  /** Salario neto sin horas extra. */
  net: number
  /** Lo que sale de caja: neto + horas extra. */
  totalPay: number
  deductions: number
  socialSecurity: number
  education: number
  loans: number
  /** Neto de bonos menos descuentos manuales; puede quedar negativo. */
  adjustments: number
  regularPay: number
  overtimePay: number
  holidayPay: number
  hours: number
  regularHours: number
  overtimeHours: number
  days: number
}

export function calcTotals(summaries: EmployeeSummary[]): PeriodTotals {
  return summaries.reduce<PeriodTotals>(
    (acc, s) => ({
      gross: acc.gross + s.grossSalary,
      net: acc.net + s.netSalary,
      // Una planilla cerrada antes de separarse las extras no trae el campo:
      // en ella el neto ya las incluía.
      totalPay: acc.totalPay + (s.totalPay ?? s.netSalary),
      deductions: acc.deductions + s.totalDeductions,
      socialSecurity: acc.socialSecurity + s.socialSecurityDeduction,
      education: acc.education + s.educationDeduction,
      loans: acc.loans + s.loanDeduction,
      // Una planilla cerrada antes de existir los ajustes no trae el campo.
      adjustments: acc.adjustments + (s.manualAdjustment || 0),
      regularPay: acc.regularPay + s.regularPay,
      overtimePay: acc.overtimePay + s.overtimePay,
      holidayPay: acc.holidayPay + s.holidayPay,
      hours: acc.hours + s.regularHours + s.overtimeHours,
      regularHours: acc.regularHours + s.regularHours,
      overtimeHours: acc.overtimeHours + s.overtimeHours,
      days: acc.days + s.daysWorked,
    }),
    {
      gross: 0,
      net: 0,
      totalPay: 0,
      deductions: 0,
      socialSecurity: 0,
      education: 0,
      loans: 0,
      adjustments: 0,
      regularPay: 0,
      overtimePay: 0,
      holidayPay: 0,
      hours: 0,
      regularHours: 0,
      overtimeHours: 0,
      days: 0,
    },
  )
}

export function fmt(n: number): string {
  if (!Number.isFinite(n)) n = 0
  return new Intl.NumberFormat("es-PA", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n)
}

export function fmtHours(h: number): string {
  if (!Number.isFinite(h) || h <= 0) return "0h"
  const whole = Math.floor(h)
  const mins = Math.round((h - whole) * 60)
  if (mins === 0) return `${whole}h`
  if (mins === 60) return `${whole + 1}h`
  return `${whole}h ${mins}m`
}

/** Porcentaje seguro: devuelve 0 en vez de NaN o Infinity cuando el total es cero. */
export function pct(part: number, total: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total === 0) return 0
  return (part / total) * 100
}

export function initials(name: string): string {
  return name
    .split(" ")
    .filter(Boolean)
    .map((n) => n[0])
    .slice(0, 2)
    .join("")
    .toUpperCase()
}
