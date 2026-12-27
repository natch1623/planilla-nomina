import type { AppData, EmployeeSummary, EmployerCosts, PayPeriod } from "../types"
import { getPeriodDates, periodKey } from "../store"
import { calcPeriodSummaries, insurablePay, rulesFrom } from "./calculations"

/**
 * Lo que la empresa paga por encima del salario: seguro social, seguro
 * educativo y riesgos profesionales. Solo informa: no cambia lo que cobra nadie
 * ni se suma a la contabilidad, donde el pago a la CSS ya puede estar anotado.
 */

/**
 * Cuota patronal de seguro social según la Ley 462 de 2025, que la sube por
 * escalones. Cada quincena usa la que rige en su primer día.
 */
export const LEGAL_SOCIAL_SECURITY = [
  { from: "", rate: 12.25 },
  { from: "2025-04-01", rate: 13.25 },
  { from: "2027-03-01", rate: 14.25 },
  { from: "2029-03-01", rate: 15.25 },
]

export function legalSocialSecurity(date: string): number {
  return LEGAL_SOCIAL_SECURITY.filter((s) => s.from <= date).pop()!.rate
}

export interface EmployerRates {
  socialSecurity: number
  education: number
  risk: number
}

export function employerRates(costs: EmployerCosts, period: PayPeriod): EmployerRates {
  return {
    socialSecurity: costs.socialSecurity ?? legalSocialSecurity(getPeriodDates(period).start),
    education: costs.education,
    risk: costs.risk,
  }
}

/** Los porcentajes de una quincena: los de su cierre, si se guardaron, o los de hoy. */
export function employerCostsFor(data: AppData, period: PayPeriod): EmployerCosts {
  const saved = data.closedPeriods.find((c) => c.key === periodKey(period))?.snapshot?.employerCosts
  return saved?.enabled ? saved : data.employerCosts
}

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/**
 * Sobre cuánto cotiza alguien. Se deduce de lo que se le descontó, y no del
 * salario: así la empresa cotiza sobre la misma base que el colaborador también
 * en quincenas partidas entre servicios profesionales y contrato, y en cierres
 * antiguos.
 */
export function insuredBase(s: EmployeeSummary): number {
  if (!(s.socialSecurityDeduction > 0)) return 0
  const segmentRates = (s.modalityKey ?? "").split("|").map((part) => Number(part.split(":")[2]) || 0)
  const rate = s.employee.socialSecurityRate || Math.max(0, ...segmentRates)
  return rate > 0 ? Math.min(insurablePay(s), s.socialSecurityDeduction / (rate / 100)) : 0
}

export interface EmployerCost {
  base: number
  socialSecurity: number
  education: number
  risk: number
  /** Lo que pone la empresa. */
  total: number
  /** Lo que se le retuvo a la persona y la empresa entrega por ella. */
  withheld: number
}

/** Redondeado por persona, para que la suma de la hoja de Excel cuadre. */
export function employerCost(s: EmployeeSummary, rates: EmployerRates): EmployerCost {
  const base = insuredBase(s)
  const socialSecurity = cents(base * (rates.socialSecurity / 100))
  const education = cents(base * (rates.education / 100))
  const risk = cents(base * (rates.risk / 100))
  return {
    base: cents(base),
    socialSecurity,
    education,
    risk,
    total: cents(socialSecurity + education + risk),
    withheld: cents(cents(s.socialSecurityDeduction) + cents(s.educationDeduction)),
  }
}

export function sumEmployerCosts(costs: EmployerCost[]): EmployerCost {
  const sum = (k: keyof EmployerCost) => cents(costs.reduce((n, c) => n + c[k], 0))
  return {
    base: sum("base"), socialSecurity: sum("socialSecurity"), education: sum("education"),
    risk: sum("risk"), total: sum("total"), withheld: sum("withheld"),
  }
}

export interface MonthlyContribution extends EmployerCost {
  /** Falta cerrar alguna quincena: la cifra todavía puede cambiar. */
  estimated: boolean
}

/** Lo que hay que entregar por un mes: la planilla de la CSS se paga por mes, no por quincena. */
export function monthlyContribution(data: AppData, period: PayPeriod): MonthlyContribution {
  let estimated = false
  const costs = ([1, 2] as const).flatMap((half) => {
    const p: PayPeriod = { ...period, half }
    const closed = data.closedPeriods.find((c) => c.key === periodKey(p))
    if (!closed) estimated = true
    const summaries = closed?.summaries ??
      calcPeriodSummaries(data.employees, data.timeEntries, p, rulesFrom(data))
    const rates = employerRates(employerCostsFor(data, p), p)
    return summaries.map((s) => employerCost(s, rates))
  })
  return { ...sumEmployerCosts(costs), estimated }
}
