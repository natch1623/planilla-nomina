import { describe, expect, it } from "vitest"
import * as XLSX from "xlsx"
import type { AppData, Employee, EmployerCosts, PayPeriod } from "../types"
import { defaultData, defaultWeeklySchedule, normalizeData } from "../store"
import { calcPeriodSummaries, rulesFrom } from "./calculations"
import {
  employerCost, employerCostsFor, employerRates, insuredBase, legalSocialSecurity, monthlyContribution,
} from "./employerCosts"
import { buildPayrollWorkbook } from "./exportExcel"
import { closePayroll } from "./payrollClosure"

const Q1: PayPeriod = { year: 2026, month: 11, half: 1 }
const Q2: PayPeriod = { ...Q1, half: 2 }
const ON: EmployerCosts = { enabled: true, socialSecurity: null, education: 1.5, risk: 2 }
const person = (over: Partial<Employee> = {}): Employee => ({
  id: "a", name: "Ana Prueba", idNumber: "", position: "", startDate: "", category: "empleado",
  paymentType: "fixed", hourlyRate: 0, dailyRate: 0, fixedSalary: 500, schedule: defaultWeeklySchedule(),
  socialSecurityRate: 9.75, educationRate: 1.25, active: true, ...over,
})
const professional = person({ id: "p", category: "profesional", socialSecurityRate: 0, educationRate: 0 })
const company = (employees: Employee[], over: Partial<AppData> = {}): AppData =>
  ({ ...defaultData, employees, currentPeriod: Q1, employerCosts: ON, ...over })
const pay = (d: AppData, p = Q1) => calcPeriodSummaries(d.employees, d.timeEntries, p, rulesFrom(d))
const change = (from: string, category: "empleado" | "profesional") => ({
  id: from, from, category, note: "", recordedAt: "",
  socialSecurityRate: category === "empleado" ? 9.75 : 0, educationRate: category === "empleado" ? 1.25 : 0,
})

describe("costo patronal", () => {
  it("la cuota de ley cambia en su fecha", () => {
    expect(["2025-03-31", "2025-04-01", "2027-02-28", "2027-03-01", "2029-02-28", "2029-03-01"].map(legalSocialSecurity))
      .toEqual([12.25, 13.25, 13.25, 14.25, 14.25, 15.25])
    expect(employerRates(ON, { year: 2027, month: 3, half: 1 }).socialSecurity).toBe(14.25)
    expect(employerRates({ ...ON, socialSecurity: 10 }, { year: 2027, month: 3, half: 1 }).socialSecurity).toBe(10)
  })

  it("calcula sobre la misma base que el colaborador", () => {
    const [s] = pay(company([person()]))
    expect(employerCost(s, employerRates(ON, Q1))).toEqual({
      base: 500, socialSecurity: 66.25, education: 7.5, risk: 10, total: 83.75, withheld: 55,
    })
  })

  it("servicios profesionales no cotizan", () => {
    const [s] = pay(company([professional]))
    expect(employerCost(s, employerRates(ON, Q1)).total).toBe(0)
  })

  it("en una quincena partida cotiza solo el tramo con contrato, en los dos sentidos", () => {
    const base = (first: "empleado" | "profesional", second: "empleado" | "profesional") =>
      insuredBase(pay(company([person({ modalityHistory: [change("", first), change("2026-11-10", second)] })]))[0])
    expect(base("profesional", "empleado")).toBeCloseTo(200) // 6 de 15 días
    expect(base("empleado", "profesional")).toBeCloseTo(300) // 9 de 15 días
  })

  it("suma el mes completo y dice si es un estimado", () => {
    const open = company([person(), professional])
    expect(monthlyContribution(open, Q2)).toMatchObject({ total: 167.5, withheld: 110, estimated: true })
    const one = closePayroll(open, pay(open))
    const both = closePayroll({ ...one, currentPeriod: Q2 }, pay(open, Q2))
    expect(monthlyContribution(both, Q1)).toMatchObject({ total: 167.5, estimated: false })
  })

  it("una quincena cerrada conserva sus porcentajes; si no los tenía, usa los de hoy", () => {
    const open = company([person()])
    const later = { ...ON, risk: 5 }
    expect(employerCostsFor({ ...closePayroll(open, pay(open)), employerCosts: later }, Q1).risk).toBe(2)
    const off = company([person()], { employerCosts: { ...ON, enabled: false } })
    expect(employerCostsFor({ ...closePayroll(off, pay(off)), employerCosts: later }, Q1).risk).toBe(5)
  })

  it("los datos anteriores cargan con esto apagado, y lo guardado se conserva", () => {
    expect(normalizeData({ employees: [] }).employerCosts).toEqual({
      enabled: false, socialSecurity: null, education: 1.5, risk: 0,
    })
    expect(normalizeData({ employees: [], employerCosts: ON }).employerCosts).toEqual(ON)
    expect(normalizeData({ employees: [], employerCosts: { enabled: true, socialSecurity: "x", education: -1, risk: 900 } })
      .employerCosts).toEqual({ enabled: true, socialSecurity: null, education: 0, risk: 100 })
  })

  it("el Excel lleva la hoja solo si se pide, y el total cuadra", () => {
    const s = pay(company([person(), person({ id: "b", name: "Beto Prueba", fixedSalary: 333.33 }), professional]))
    expect(buildPayrollWorkbook(s, Q1).SheetNames).not.toContain("Costo patronal")
    const wb = buildPayrollWorkbook(s, Q1, undefined, undefined, employerRates(ON, Q1))
    const rows = XLSX.utils.sheet_to_json<Record<string, number>>(wb.Sheets["Costo patronal"])
    const people = rows.slice(0, -1)
    const key = "Total para la CSS"
    expect(people).toHaveLength(2)
    expect(rows.at(-1)![key]).toBeCloseTo(people.reduce((n, r) => n + r[key], 0))
  })
})
