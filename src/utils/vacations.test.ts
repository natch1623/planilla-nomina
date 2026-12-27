import { describe, expect, it } from "vitest"
import type { DayType, Employee, TimeEntry } from "../types"
import { defaultWeeklySchedule, normalizeData } from "../store"
import { datesBetween } from "./dates"
import { accruedFor, fmtVacation, vacationStatus } from "./vacations"

const person = (over: Partial<Employee> = {}): Employee => ({
  id: "a", name: "Ana Prueba", idNumber: "", position: "", startDate: "2026-01-01", category: "empleado",
  paymentType: "fixed", hourlyRate: 0, dailyRate: 0, fixedSalary: 500, schedule: defaultWeeklySchedule(),
  socialSecurityRate: 9.75, educationRate: 1.25, active: true, ...over,
})
const day = (date: string, dayType: DayType = "vacaciones", employeeId = "a"): TimeEntry => ({
  id: employeeId + date, employeeId, date, dayType, entryTime: "", exitTime: "",
  lunchBreak: false, lunchDuration: 0, overtimeRate: 1, notes: "", attachments: [],
})
// La empresa ya tenía registros cuando entró.
const OLD = day("2025-12-15", "trabajo", "otro")
const balance = (e: Employee, entries: TimeEntry[], asOf: string) => {
  const s = vacationStatus(e, [OLD, ...entries], asOf)
  if (s.kind !== "ok") throw new Error(s.kind)
  return s.value
}

describe("saldo de vacaciones", () => {
  it("un día por cada once, y 30 por cada once meses", () => {
    expect(accruedFor(0)).toBe(0)
    expect(accruedFor(110)).toBeCloseTo(10)
    expect(accruedFor(334)).toBe(30)
    expect(accruedFor(335)).toBe(30)
    expect(accruedFor(335 + 11)).toBe(31)
    expect(accruedFor(670)).toBe(60)
  })

  it("un año con su mes de vacaciones termina en cero", () => {
    const taken = datesBetween("2026-12-02", "2026-12-31").map((d) => day(d))
    expect(balance(person(), taken, "2026-12-31")).toMatchObject({ accrued: 30, taken: 30, balance: 0 })
  })

  it("una ausencia no suma; incapacidad y feriado sí", () => {
    const at = (t: DayType) => balance(person(), [day("2026-01-05", t)], "2026-01-11").accrued
    expect(at("incapacidad")).toBeCloseTo(1)
    expect(at("feriado")).toBeCloseTo(1)
    expect(at("ausencia")).toBeCloseTo(10 / 11)
  })

  it("cuenta el fin de semana en medio de las vacaciones, no el de después", () => {
    const week = (from: string, to: string) => datesBetween(from, to).map((d) => day(d))
    // Lunes a viernes, dos semanas seguidas.
    const two = [...week("2026-06-01", "2026-06-05"), ...week("2026-06-08", "2026-06-12")]
    expect(balance(person(), two, "2026-06-30")).toMatchObject({ taken: 12, between: 2 })
    // El lunes siguiente ya era laborable y no se anotó: son dos salidas distintas.
    const apart = [...week("2026-06-01", "2026-06-05"), ...week("2026-06-09", "2026-06-12")]
    expect(balance(person(), apart, "2026-06-30")).toMatchObject({ taken: 9, between: 0 })
  })

  it("lo anotado a futuro no se resta todavía", () => {
    const v = balance(person(), [day("2026-07-01"), day("2026-07-02")], "2026-06-30")
    expect(v).toMatchObject({ taken: 0, scheduled: 2 })
  })

  it("con saldo inicial cuenta desde el día siguiente", () => {
    const e = person({ startDate: "2020-01-01", vacationBase: { date: "2026-06-30", days: 12 } })
    const v = balance(e, [day("2026-06-15"), day("2026-07-12")], "2026-07-12")
    expect(v).toMatchObject({ from: "2026-07-01", initial: 12, taken: 1 })
    expect(v.balance).toBeCloseTo(12)
  })

  it("no inventa un saldo cuando faltan datos", () => {
    expect(vacationStatus(person({ startDate: "2020-01-01" }), [OLD], "2026-06-30").kind).toBe("sin-saldo")
    expect(vacationStatus(person({ startDate: "" }), [OLD], "2026-06-30").kind).toBe("sin-ingreso")
    expect(vacationStatus(person({ category: "profesional" }), [OLD], "2026-06-30").kind).toBe("no-aplica")
  })

  it("en un cambio de modalidad solo gana con contrato", () => {
    const change = (from: string, category: "empleado" | "profesional") =>
      ({ id: from, from, category, socialSecurityRate: 0, educationRate: 0, note: "", recordedAt: "" })
    const e = person({ modalityHistory: [change("", "profesional"), change("2026-01-12", "empleado")] })
    expect(balance(e, [], "2026-01-22").accrued).toBeCloseTo(1)
  })

  it("se detiene en la fecha de salida, y un reingreso empieza de nuevo", () => {
    expect(balance(person({ endDate: "2026-01-11" }), [], "2026-06-30").accrued).toBeCloseTo(1)
    const back = person({ startDate: "2026-06-20", vacationBase: { date: "2026-03-01", days: 9 } })
    expect(balance(back, [], "2026-06-30")).toMatchObject({ initial: 0, from: "2026-06-20" })
  })

  it("el saldo inicial se guarda y uno ilegible se descarta", () => {
    const load = (vacationBase: unknown) =>
      normalizeData({ employees: [{ ...person(), vacationBase }] }).employees[0].vacationBase
    expect(load({ date: "2026-06-30", days: 12.5 })).toEqual({ date: "2026-06-30", days: 12.5 })
    expect(load({ date: "ayer", days: 3 })).toBeUndefined()
    expect(load(undefined)).toBeUndefined()
  })

  it("muestra el número sin ruido", () => {
    expect([12.46, 1, -0.01, 0].map(fmtVacation)).toEqual(["12.5 días", "1 día", "0 días", "0 días"])
  })
})
