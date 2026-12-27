import { describe, expect, it } from "vitest"
import type { AppData, Employee, ModalityChange } from "../types"
import { defaultData, defaultWeeklySchedule } from "../store"
import { DEFAULT_DECIMO_OPTIONS } from "./decimo"
import { buildLiquidacionDoc } from "./exportLiquidacion"
import {
  DEFAULT_LIQUIDACION, calcLiquidacion, contractStart, parseLiquidacionOptions, severanceWeeks, yearsOfService,
} from "./liquidacion"
import type { LiquidacionOptions } from "./liquidacion"

// $300 por quincena = $600 al mes; entró el 1 de enero de 2025 y sale el 31 de diciembre de 2026.
const person = (over: Partial<Employee> = {}): Employee => ({
  id: "a", name: "Ana Prueba", idNumber: "8-000-0000", position: "Cajera", startDate: "2025-01-01", endDate: "2026-12-31",
  category: "empleado", paymentType: "fixed", hourlyRate: 0, dailyRate: 0, fixedSalary: 300,
  schedule: defaultWeeklySchedule(), socialSecurityRate: 9.75, educationRate: 1.25, active: true,
  vacationBase: { date: "2026-12-31", days: 10 }, ...over,
})
const run = (opts: Partial<LiquidacionOptions>, e = person(), over: Partial<AppData> = {}) => {
  const data = { ...structuredClone(defaultData), employees: [e], ...over }
  const r = calcLiquidacion(data, e, { ...DEFAULT_LIQUIDACION, ...opts }, DEFAULT_DECIMO_OPTIONS)
  if (r.kind !== "ok") throw new Error(r.kind)
  return r.value
}
const line = (v: ReturnType<typeof run>, key: string) =>
  [...v.earnings, ...v.deductions].find((l) => l.key === key)?.amount

describe("tiempo de servicio", () => {
  it("años exactos y con fracción", () => {
    expect(yearsOfService("2025-01-01", "2025-12-31")).toBe(1)
    expect(yearsOfService("2025-01-01", "2026-12-31")).toBe(2)
    expect(yearsOfService("2026-01-01", "2026-07-01")).toBeCloseTo(182 / 365)
    expect(yearsOfService("2024-02-29", "2025-02-28")).toBe(1)
    expect(yearsOfService("2026-05-02", "2026-05-01")).toBe(0)
  })
  it("3.4 semanas por año hasta diez, luego una", () => {
    expect([1, 10, 12].map(severanceWeeks)).toEqual([3.4, 34, 36])
  })
  it("cuenta desde que tiene contrato", () => {
    const change = (from: string, category: ModalityChange["category"]): ModalityChange =>
      ({ id: from, from, category, socialSecurityRate: 0, educationRate: 0, note: "", recordedAt: "" })
    const e = person({ modalityHistory: [change("", "profesional"), change("2026-01-01", "empleado")] })
    expect(contractStart(e, "2026-12-31")).toBe("2026-01-01")
    expect(contractStart(e, "2025-12-31")).toBeNull()
    expect(run({ reason: "renuncia" }, e)).toMatchObject({ years: 1 })
  })
})

describe("liquidación", () => {
  it("renuncia: vacaciones, décimo y prima, con sus seguros", () => {
    const v = run({ reason: "renuncia" })
    expect(line(v, "vacaciones")).toBe(200) // 10 días de $20
    expect(line(v, "decimo")).toBe(25) // solo la quincena del 16 al 31 de diciembre
    expect(line(v, "prima")).toBe(276.92) // 2 semanas de $138.46
    expect(line(v, "indemnizacion")).toBeUndefined()
    expect([line(v, "ss"), line(v, "se"), line(v, "ss-decimo")]).toEqual([19.5, 2.5, 1.81])
    expect(v).toMatchObject({ gross: 501.92, net: 478.11 })
  })
  it("cada línea se puede repetir a mano con lo que muestra", () => {
    const v = run({ reason: "despido-injustificado" }, person({ endDate: "2026-12-27", vacationBase: { date: "2026-11-30", days: 14.5 } }))
    const shown = (key: string) => v.earnings.find((l) => l.key === key)!
    expect(shown("vacaciones")).toMatchObject({ detail: "16.95 días × $600.00 ÷ 30", amount: 339 })
    for (const key of ["prima", "indemnizacion"]) {
      const [count, weekly] = shown(key).detail.match(/[\d.]+/g)!.map(Number)
      expect(Math.abs(count * weekly - shown(key).amount)).toBeLessThan(0.05)
    }
  })
  it("sin aviso, la renuncia descuenta una semana y nunca más que la prima", () => {
    expect(line(run({ reason: "renuncia", notice: false }), "aviso")).toBe(138.46)
    const short = run({ reason: "renuncia", notice: false }, person({ startDate: "2026-10-01" }))
    expect(line(short, "aviso")).toBe(line(short, "prima"))
  })
  it("despido sin causa: suma indemnización y, sin aviso, 30 días", () => {
    const v = run({ reason: "despido-injustificado", notice: false })
    expect(line(v, "indemnizacion")).toBe(941.54) // 6.8 semanas
    expect(line(v, "preaviso")).toBe(600)
    expect(line(run({ reason: "despido-justificado" }), "indemnizacion")).toBeUndefined()
  })
  it("un contrato por tiempo definido no lleva prima", () => {
    expect(line(run({ reason: "fin-contrato" }), "prima")).toBeUndefined()
  })
  it("tras un aumento: vacaciones con el último salario, prima con el promedio", () => {
    const e = person({
      fixedSalary: 400,
      payHistory: [
        { id: "0", from: "", paymentType: "fixed", hourlyRate: 0, dailyRate: 0, fixedSalary: 300, note: "", recordedAt: "" },
        { id: "1", from: "2026-01-01", paymentType: "fixed", hourlyRate: 0, dailyRate: 0, fixedSalary: 400, note: "", recordedAt: "" },
      ],
    })
    const v = run({ reason: "despido-injustificado" }, e)
    expect([v.salaries.vacaciones.amount, v.salaries.prima.amount, v.salaries.indemnizacion.amount]).toEqual([800, 700, 800])
  })
  it("la quincena partida por la salida no baja el promedio, pero sí el décimo", () => {
    const v = run({ reason: "renuncia" }, person({ endDate: "2026-12-23", vacationBase: undefined }))
    expect(v.salaries.prima.amount).toBe(600)
    expect(line(v, "decimo")).toBe(12.5) // 8 de 16 días
  })
  it("lo escrito a mano manda, y las vacaciones se suman al décimo si se pide", () => {
    const v = run({ reason: "renuncia", vacationDays: 30, salaries: { vacaciones: 900 }, vacationInDecimo: true })
    expect(line(v, "vacaciones")).toBe(900)
    expect(line(v, "decimo")).toBe(100)
  })
  it("los préstamos avisan, y se descuentan solo si se pide y hasta donde alcance", () => {
    const loan = (amount: number) => ({ loans: [{
      id: "l", employeeId: "a", date: "2026-12-01", amount, installment: 50, startPeriodKey: "2026-12-2",
      charges: {}, notes: "", active: true,
    }] })
    const off = run({ reason: "renuncia" }, person(), loan(150))
    expect(off.loanBalance).toBe(100)
    expect(off.warnings.join()).toContain("$100.00 de préstamos")
    expect(run({ reason: "renuncia", deductLoans: true }, person(), loan(150)).net).toBe(378.11)
    expect(run({ reason: "renuncia", deductLoans: true }, person(), loan(9000)).net).toBe(0)
  })
  it("dice qué falta en vez de inventar", () => {
    const kind = (e: Employee) => calcLiquidacion({ ...defaultData, employees: [e] }, e, DEFAULT_LIQUIDACION, DEFAULT_DECIMO_OPTIONS).kind
    expect(kind(person({ startDate: "" }))).toBe("sin-ingreso")
    expect(kind(person({ endDate: "" }))).toBe("sin-salida")
    expect(kind(person({ category: "profesional" }))).toBe("no-aplica")
    expect(run({ reason: "renuncia" }, person({ vacationBase: undefined })).warnings.join()).toContain("No se sabe cuántos días")
  })
  it("no cambia los datos y el documento cabe en una hoja", () => {
    const e = person()
    const data = { ...structuredClone(defaultData), employees: [e] }
    const before = structuredClone(data)
    calcLiquidacion(data, e, DEFAULT_LIQUIDACION, DEFAULT_DECIMO_OPTIONS)
    expect(data).toEqual(before)
    const doc = buildLiquidacionDoc(run({ reason: "despido-injustificado", notice: false }), "despido-injustificado", "Empresa")
    expect(doc.getNumberOfPages()).toBe(1)
  })
  it("las preferencias dañadas vuelven a lo de fábrica", () => {
    expect(parseLiquidacionOptions({ reason: "toString", salaries: { prima: -1 }, vacationDays: "x" })).toEqual(DEFAULT_LIQUIDACION)
    expect(parseLiquidacionOptions(null)).toEqual(DEFAULT_LIQUIDACION)
  })
})
