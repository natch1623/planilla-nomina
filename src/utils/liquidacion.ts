import type { AppData, Employee } from "../types"
import { getPeriodDates, periodForDate, periodFromIndex, periodIndex } from "../store"
import { fmt } from "./calculations"
import { addDays, datesBetween, formatDate } from "./dates"
import { decimoRowFor, partidaForPeriod } from "./decimo"
import type { DecimoOptions } from "./decimo"
import { employmentIn } from "./employment"
import { loanStatus } from "./loans"
import { isValidChangeDate } from "./modality"
import { payAt } from "./salary"
import { weeklyHours, workingDaysCount } from "./schedule"
import { fmtVacation, vacationStatus } from "./vacations"

/**
 * Liquidación de quien termina su contrato: vacaciones y décimo proporcionales,
 * prima de antigüedad y, según la causa, indemnización y preaviso.
 *
 * Es una hoja de cálculo por confirmar: no guarda ni cambia nada de la
 * planilla. El salario de los últimos días se paga en su quincena, no aquí, y
 * el impuesto sobre la renta no se calcula.
 *
 * Artículos del Código de Trabajo: 54 (vacaciones), 212 y 222 (preaviso), 224
 * (prima), 225 (indemnización) y 226 (salario que se toma como base).
 */

export type ExitReason =
  | "renuncia"
  | "mutuo-acuerdo"
  | "despido-justificado"
  | "despido-injustificado"
  | "fin-contrato"

export const EXIT_REASONS: Record<ExitReason, string> = {
  renuncia: "Renuncia",
  "mutuo-acuerdo": "Mutuo acuerdo",
  "despido-justificado": "Despido con causa justificada",
  "despido-injustificado": "Despido sin causa justificada",
  "fin-contrato": "Terminó su contrato por tiempo definido",
}

export type SalaryBase = "vacaciones" | "prima" | "indemnizacion"

export interface LiquidacionOptions {
  /** Sin elegir no hay total: la causa decide qué se paga. */
  reason: ExitReason | null
  /** ¿Se dio el preaviso? 15 días en la renuncia, 30 en el despido. */
  notice: boolean
  /** Salario mensual escrito a mano; sin él se usa el calculado. */
  salaries: Partial<Record<SalaryBase, number>>
  /** Días de vacaciones escritos a mano; sin él se usa el saldo de su ficha. */
  vacationDays: number | null
  /** Sumar las vacaciones pagadas a la base del décimo. */
  vacationInDecimo: boolean
  deductLoans: boolean
}

export const DEFAULT_LIQUIDACION: LiquidacionOptions = {
  reason: null,
  notice: true,
  salaries: {},
  vacationDays: null,
  vacationInDecimo: false,
  deductLoans: false,
}

/** Una semana es 1/4⅓ de mes: 52 semanas entre 12 meses. */
const WEEKS_PER_MONTH = 52 / 12
/** Vigencia de la escala actual de indemnización (Ley 44 de 1995). */
const CURRENT_SCALE_FROM = "1995-08-14"

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
/** Con hasta cuatro decimales: quien firma debe poder repetir la cuenta. */
const plain = (n: number) => String(Math.round(n * 10000) / 10000)

/** Años de servicio con fracción; del 1 de enero al 31 de diciembre es 1 exacto. */
export function yearsOfService(start: string, end: string): number {
  if (start > end) return 0
  const until = addDays(end, 1)
  const anniversary = (n: number) => addDays(`${Number(start.slice(0, 4)) + n}${start.slice(4)}`, 0)
  let years = 0
  while (anniversary(years + 1) <= until) years += 1
  const days = (from: string, to: string) => datesBetween(from, to).length - 1
  return years + days(anniversary(years), until) / days(anniversary(years), anniversary(years + 1))
}

/** Semanas de indemnización: 3.4 por año los diez primeros, una por cada uno después. */
export function severanceWeeks(years: number): number {
  return 3.4 * Math.min(years, 10) + Math.max(0, years - 10)
}

/** Desde cuándo está con contrato, sin interrupción hasta su salida; null si no lo estaba. */
export function contractStart(employee: Employee, end: string): string | null {
  const start = employee.startDate
  if (!employee.modalityHistory?.length) return employee.category === "empleado" ? start : null
  let from: string | null = null
  for (const change of [...employee.modalityHistory].sort((a, b) => a.from.localeCompare(b.from))) {
    if (change.from > end) break
    if (change.category !== "empleado") from = null
    else if (from === null) from = change.from > start ? change.from : start
  }
  return from
}

export interface SalaryReference {
  /** Mensual. */
  amount: number
  /** De dónde sale, listo para mostrar. */
  source: string
  /** Escrito a mano. */
  manual: boolean
}

export interface LiquidacionLine {
  key: string
  label: string
  detail: string
  amount: number
}

export interface Liquidacion {
  employee: Employee
  start: string
  end: string
  years: number
  salaries: Record<SalaryBase, SalaryReference>
  vacation: { days: number; suggested: number | null }
  earnings: LiquidacionLine[]
  deductions: LiquidacionLine[]
  gross: number
  net: number
  /** Lo que aún debe de préstamos después de su última quincena. */
  loanBalance: number
  warnings: string[]
}

export type LiquidacionResult =
  | { kind: "ok"; value: Liquidacion }
  | { kind: "sin-ingreso" }
  | { kind: "sin-salida" }
  /** Servicios profesionales: no genera estas prestaciones. */
  | { kind: "no-aplica" }

export function calcLiquidacion(
  data: AppData,
  person: Employee,
  options: LiquidacionOptions,
  decimoOptions: DecimoOptions,
): LiquidacionResult {
  const end = person.endDate ?? ""
  if (!isValidChangeDate(end)) return { kind: "sin-salida" }
  if (!isValidChangeDate(person.startDate) || person.startDate > end) return { kind: "sin-ingreso" }
  const start = contractStart(person, end)
  if (start === null) return { kind: "no-aplica" }

  const warnings: string[] = []
  const years = yearsOfService(start, end)
  if (start > person.startDate) {
    warnings.push(`Antes del ${formatDate(start)} estaba por servicios profesionales: ese tiempo no se cuenta`)
  }

  // Lo ganado quincena por quincena, solo las completas: una partida por el
  // ingreso o la salida bajaría el promedio.
  const last = periodForDate(end)
  const recent = Array.from({ length: 120 }, (_, i) => periodFromIndex(periodIndex(last) - i))
    .filter((p) => getPeriodDates(p).end >= start)
  const own = { ...data, employees: [person] }
  const earned = decimoRowFor(own, person, recent, { ...decimoOptions, other: {} }, end).periods.map((p) => {
    const range = employmentIn({ startDate: start, endDate: end }, p.period)
    return range.days === range.totalDays && p.amount > 0 ? p.amount : null
  })
  const average = (count: number) => {
    const known = earned.slice(0, count).filter((n): n is number => n !== null)
    return known.length === 0 ? null : { monthly: (known.reduce((a, b) => a + b, 0) / known.length) * 2, count: known.length }
  }

  const pay = payAt(person, end)
  const base = cents(
    pay.paymentType === "fixed"
      ? pay.fixedSalary * 2
      : pay.paymentType === "daily"
        ? pay.dailyRate * workingDaysCount(person.schedule) * WEEKS_PER_MONTH
        : pay.hourlyRate * weeklyHours(person.schedule) * WEEKS_PER_MONTH,
  )
  const over = (n: number) => (n === 1 ? "1 quincena" : `${n} quincenas`)
  const reference = (key: SalaryBase): SalaryReference => {
    const manual = options.salaries[key]
    if (manual !== undefined) return { amount: manual, source: "Escrito a mano", manual: true }
    const fromBase = { amount: base, source: "Su último salario base", manual: false }
    const averaged = (a: { monthly: number; count: number }) =>
      ({ amount: cents(a.monthly), source: `Promedio de ${over(a.count)}`, manual: false })
    const best = (a: ReturnType<typeof average>, b: SalaryReference) =>
      a && cents(a.monthly) > b.amount ? averaged(a) : b
    // Once meses o el último salario base, lo que más le favorezca.
    if (key === "vacaciones") return best(average(22), fromBase)
    // Cinco años.
    if (key === "prima") {
      const a = average(120)
      return a ? averaged(a) : fromBase
    }
    // Seis meses o el último mes, lo que más le favorezca.
    const half = average(12)
    return half ? best(average(2), averaged(half)) : fromBase
  }
  const salaries: Record<SalaryBase, SalaryReference> = {
    vacaciones: reference("vacaciones"),
    prima: reference("prima"),
    indemnizacion: reference("indemnizacion"),
  }

  const status = vacationStatus(person, data.timeEntries, end)
  const suggested = status.kind === "ok" ? status.value.balance : null
  const days = options.vacationDays ?? cents(Math.max(0, suggested ?? 0))
  if (options.vacationDays === null) {
    if (suggested === null) warnings.push("No se sabe cuántos días de vacaciones le quedan: escríbelos abajo")
    else if (suggested < 0) warnings.push(`Tomó ${fmtVacation(-suggested)} de vacaciones de más: aquí no se le descuentan`)
  }
  const vacationPay = cents((days * salaries.vacaciones.amount) / 30)

  const partida = partidaForPeriod(last)
  const decimo = decimoRowFor(
    own, person, partida.periods.filter((p) => periodIndex(p) <= periodIndex(last)), decimoOptions, end,
  )
  const decimoBase = cents(decimo.base + (options.vacationInDecimo ? vacationPay : 0))
  const decimoPay = cents(decimoBase / 12)
  const missing = decimo.periods.filter((p) => p.source === "sin-datos").length
  if (missing > 0) warnings.push(`El décimo tiene ${over(missing)} sin nada registrado`)
  if (decimo.periods.some((p) => p.source === "abierta")) {
    warnings.push("Hay quincenas del décimo sin cerrar: el monto puede cambiar")
  }

  const { reason, notice } = options
  const weekly = (key: SalaryBase) => salaries[key].amount / WEEKS_PER_MONTH
  const served = `${plain(years)} ${plain(years) === "1" ? "año" : "años"}`
  const earnings: LiquidacionLine[] = [
    {
      key: "vacaciones", label: "Vacaciones pendientes",
      detail: `${plain(days)} ${days === 1 ? "día" : "días"} × $${fmt(salaries.vacaciones.amount)} ÷ 30`, amount: vacationPay,
    },
    {
      key: "decimo", label: "Décimo proporcional",
      detail: `$${fmt(decimoBase)} ganados desde el ${formatDate(start > partida.start ? start : partida.start)} ÷ 12`,
      amount: decimoPay,
    },
  ]
  const premium = reason !== "fin-contrato" ? cents(years * weekly("prima")) : 0
  if (premium > 0) {
    earnings.push({
      key: "prima", label: "Prima de antigüedad",
      detail: `${served} × una semana de $${fmt(weekly("prima"))}`, amount: premium,
    })
  }
  if (reason === "despido-injustificado") {
    const weeks = severanceWeeks(years)
    earnings.push({
      key: "indemnizacion", label: "Indemnización",
      detail: `${plain(weeks)} semanas de $${fmt(weekly("indemnizacion"))}`,
      amount: cents(weeks * weekly("indemnizacion")),
    })
    if (!notice) {
      earnings.push({
        key: "preaviso", label: "Preaviso no dado", detail: "30 días de salario",
        amount: cents(salaries.indemnizacion.amount),
      })
    }
    if (start < CURRENT_SCALE_FROM) {
      warnings.push("Entró antes de agosto de 1995: su indemnización usa otra escala que aquí no se calcula")
    }
  }

  const deductions: LiquidacionLine[] = []
  const charge = (key: string, label: string, detail: string, amount: number) => {
    if (amount > 0) deductions.push({ key, label, detail, amount })
  }
  const pct = (amount: number, rate: number) => cents(amount * (rate / 100))
  charge("ss", "Seguro social de vacaciones", `${plain(person.socialSecurityRate)} %`, pct(vacationPay, person.socialSecurityRate))
  charge("se", "Seguro educativo de vacaciones", `${plain(person.educationRate)} %`, pct(vacationPay, person.educationRate))
  charge("ss-decimo", "Seguro social del décimo", `${plain(decimo.rate)} %`, pct(decimoPay, decimo.rate))
  if (reason === "renuncia" && !notice) {
    const week = cents(weekly("prima"))
    charge("aviso", "Renunció sin 15 días de aviso", "una semana de salario, hasta el monto de la prima", Math.min(week, premium))
  }

  const sum = (lines: LiquidacionLine[]) => cents(lines.reduce((t, l) => t + l.amount, 0))
  const gross = sum(earnings)
  const loanBalance = cents(
    data.loans.filter((l) => l.active && l.employeeId === person.id).reduce((t, l) => t + loanStatus(l, last).balance, 0),
  )
  if (options.deductLoans) {
    charge("prestamos", "Préstamos pendientes", "saldo después de su última quincena", Math.min(loanBalance, cents(gross - sum(deductions))))
  } else if (loanBalance > 0) {
    warnings.push(`Debe $${fmt(loanBalance)} de préstamos y no se están descontando`)
  }

  return {
    kind: "ok",
    value: {
      employee: person, start, end, years, salaries,
      vacation: { days, suggested },
      earnings, deductions, gross, net: cents(gross - sum(deductions)),
      loanBalance, warnings,
    },
  }
}

/* ------------------------------------------------------- Preferencias */

/** En su propia clave de este equipo, como el décimo: el servidor no conoce estos datos. */
export const liquidacionStorageKey = (companyId: string) => `planilla_liquidacion_${companyId}`

export function parseLiquidacionOptions(value: unknown): LiquidacionOptions {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>
  const amount = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0
  const salaries: LiquidacionOptions["salaries"] = {}
  const stored = (raw.salaries && typeof raw.salaries === "object" ? raw.salaries : {}) as Record<string, unknown>
  for (const key of ["vacaciones", "prima", "indemnizacion"] as const) {
    const n = stored[key]
    if (amount(n)) salaries[key] = n
  }
  return {
    reason: typeof raw.reason === "string" && Object.keys(EXIT_REASONS).includes(raw.reason) ? (raw.reason as ExitReason) : null,
    notice: raw.notice !== false,
    salaries,
    vacationDays: amount(raw.vacationDays) ? raw.vacationDays : null,
    vacationInDecimo: raw.vacationInDecimo === true,
    deductLoans: raw.deductLoans === true,
  }
}

function readAll(companyId: string): Record<string, unknown> {
  try {
    const all = JSON.parse(localStorage.getItem(liquidacionStorageKey(companyId)) ?? "{}")
    return all && typeof all === "object" ? all : {}
  } catch {
    return {}
  }
}

export function loadLiquidacionOptions(companyId: string, employeeId: string): LiquidacionOptions {
  return parseLiquidacionOptions(readAll(companyId)[employeeId])
}

/** Devuelve `false` si el equipo no dejó guardar. */
export function saveLiquidacionOptions(companyId: string, employeeId: string, options: LiquidacionOptions): boolean {
  try {
    localStorage.setItem(
      liquidacionStorageKey(companyId), JSON.stringify({ ...readAll(companyId), [employeeId]: options }),
    )
    return true
  } catch {
    return false
  }
}
