import { describe, expect, it } from "vitest"
import type { AppData, Employee, PayPeriod, TimeEntry } from "../types"
import { defaultData, defaultWeeklySchedule, normalizeData } from "../store"
import { calcPeriodSummaries, calcPeriodSummary, rulesFrom } from "./calculations"
import { calcDecimo, DEFAULT_DECIMO_OPTIONS, partidaForPeriod } from "./decimo"
import { buildPayslipDoc } from "./exportPayslip"
import { addModalityChange } from "./modality"
import { closePayroll, reopenPayroll } from "./payrollClosure"
import { findPayMismatches } from "./payReview"
import { addPayChange, payAt, paySegments, removePayChange, syncCurrentPay, withAmount } from "./salary"

const Q1: PayPeriod = { year: 2026, month: 9, half: 1 }
const Q2: PayPeriod = { year: 2026, month: 9, half: 2 }
const RULES = rulesFrom(defaultData)

function person(patch: Partial<Employee> = {}): Employee {
  return {
    id: "e1", name: "Ana Prueba", idNumber: "", position: "", startDate: "2024-01-01",
    category: "empleado", paymentType: "fixed", hourlyRate: 0, dailyRate: 0, fixedSalary: 300,
    schedule: defaultWeeklySchedule(), socialSecurityRate: 9.75, educationRate: 1.25, active: true, ...patch,
  }
}

const day = (date: string, patch: Partial<TimeEntry> = {}): TimeEntry => ({
  id: date, employeeId: "e1", date, dayType: "trabajo", entryTime: "08:00", exitTime: "17:00",
  lunchBreak: true, lunchDuration: 60, overtimeRate: 1.25, notes: "", attachments: [], ...patch,
})

const raise = (from: string, amount = 450, e = person()) =>
  addPayChange(e, { ...withAmount(e.paymentType, amount), from, note: "" })

const pay = (e: Employee, period: PayPeriod, entries: TimeEntry[] = []) =>
  calcPeriodSummary(e, entries, period, RULES)

const company = (patch: Partial<AppData>): AppData => ({ ...structuredClone(defaultData), currentPeriod: Q1, ...patch })
const close = (d: AppData) =>
  closePayroll(d, calcPeriodSummaries(d.employees, d.timeEntries, d.currentPeriod, rulesFrom(d)))

describe("aumentos y reducciones", () => {
  it("cada quincena paga con el salario que regía entonces", () => {
    const e = raise("2026-09-16")
    expect(e.payHistory!.map((c) => [c.from, c.fixedSalary])).toEqual([["", 300], ["2026-09-16", 450]])
    expect(pay(e, Q1).regularPay).toBe(300)
    expect(pay(e, Q2).regularPay).toBe(450)
    expect(pay(e, Q2).payChanges).toBeUndefined()
    expect(pay(e, Q1).employee.fixedSalary).toBe(300)
  })

  it("a mitad de quincena reparte el salario fijo por días, también al bajar", () => {
    // Del 1 al 10 son 10 de 15 días; del 11 al 15, 5.
    const up = pay(raise("2026-09-11"), Q1)
    expect(up.regularPay).toBeCloseTo(200 + 150)
    expect(up.socialSecurityDeduction).toBeCloseTo(350 * 0.0975)
    expect(up.payChanges).toHaveLength(2)
    expect(pay(raise("2026-09-11", 150), Q1).regularPay).toBeCloseTo(200 + 50)
  })

  it("una ausencia descuenta según el salario de ese día", () => {
    const e = raise("2026-09-11")
    const off = { dayType: "ausencia" as const, entryTime: "", exitTime: "" }
    expect(pay(e, Q1, [day("2026-09-02", off)]).regularPay).toBeCloseTo(350 - 20)
    expect(pay(e, Q1, [day("2026-09-14", off)]).regularPay).toBeCloseTo(350 - 30)
  })

  it("por hora y por día: cada jornada con su tarifa, extras y feriados incluidos", () => {
    const hourly = raise("2026-09-10", 6, person({ paymentType: "hourly", hourlyRate: 5, fixedSalary: 0 }))
    const s = pay(hourly, Q1, [day("2026-09-09", { exitTime: "18:00" }), day("2026-09-10", { exitTime: "18:00", dayType: "feriado" })])
    expect(s.regularPay).toBe(40 + 48)
    expect(s.overtimePay).toBe(5 * 1.25 + 6 * 1.25)
    expect(s.holidayPay).toBe(9 * 6 * 0.5)
    const daily = raise("2026-09-10", 30, person({ paymentType: "daily", dailyRate: 25, fixedSalary: 0 }))
    expect(pay(daily, Q1, [day("2026-09-09"), day("2026-09-10")]).regularPay).toBe(55)
  })

  it("convive con un cambio de modalidad en la misma quincena", () => {
    const pro = person({ category: "profesional", socialSecurityRate: 0, educationRate: 0 })
    const e = addModalityChange(raise("2026-09-11", 450, pro), {
      category: "empleado", socialSecurityRate: 10, educationRate: 0, from: "2026-09-06", note: "",
    })
    // Con contrato: 5 días a 20 más 5 días a 30.
    const s = pay(e, Q1)
    expect(s.regularPay).toBeCloseTo(350)
    expect(s.socialSecurityDeduction).toBeCloseTo(25)
  })

  it("el método de pago solo cambia al empezar una quincena", () => {
    const change = { ...withAmount("hourly", 5), note: "" }
    expect(() => addPayChange(person(), { ...change, from: "2026-09-10" })).toThrow("día 1 o el 16")
    const e = addPayChange(person(), { ...change, from: "2026-09-16" })
    expect(pay(e, Q1, [day("2026-09-02")]).regularPay).toBe(300)
    expect(pay(e, Q2, [day("2026-09-17")]).regularPay).toBe(40)
  })
})

describe("historial", () => {
  it("rechaza fechas que no existen y montos en cero", () => {
    expect(() => raise("2026-02-30")).toThrow("fecha")
    expect(() => raise("2026-09-16", 0)).toThrow("mayor que cero")
  })

  it("se edita, se reemplaza por fecha y se quita sin perder el salario anterior", () => {
    let e = raise("2026-09-16")
    e = raise("2026-09-16", 500, e)
    expect(e.payHistory).toHaveLength(2)
    e = addPayChange(e, { ...withAmount("fixed", 480), from: "2026-10-01", note: "x" }, undefined, e.payHistory![1].id)
    expect(e.payHistory!.map((c) => [c.from, c.fixedSalary])).toEqual([["", 300], ["2026-10-01", 480]])
    const back = removePayChange(syncCurrentPay(e, "2026-12-01"), e.payHistory![1].id)
    expect(back).toMatchObject({ fixedSalary: 300, payHistory: [] })
  })

  it("un aumento programado no se aplica antes de su fecha", () => {
    const e = raise("2027-01-01")
    expect(syncCurrentPay(e, "2026-12-31").fixedSalary).toBe(300)
    expect(syncCurrentPay(e, "2027-01-01").fixedSalary).toBe(450)
    expect(payAt(e, "2026-12-31").fixedSalary).toBe(300)
  })

  it("sobrevive al guardar y abrir, y descarta lo dañado", () => {
    const e = raise("2026-09-16")
    const open = (payHistory: unknown) =>
      normalizeData(JSON.parse(JSON.stringify({ employees: [{ ...e, payHistory }] }))).employees[0]
    expect(open(e.payHistory).payHistory).toEqual(e.payHistory)
    expect(open([...e.payHistory!, { from: "2026-02-31", fixedSalary: 9 }, null, 4]).payHistory).toHaveLength(2)
    expect(open("x").payHistory).toEqual([])
    expect(open(undefined).payHistory).toEqual([])
  })

  it("sin historial nada cambia", () => {
    const e = person()
    expect(paySegments(e, Q1)).toHaveLength(1)
    expect(pay({ ...e, payHistory: [] }, Q1)).toEqual({ ...pay(e, Q1), employee: { ...e, payHistory: [] } })
  })
})

describe("quincenas cerradas", () => {
  it("reabrir una vieja ya no le aplica el aumento posterior", () => {
    const closed = close(company({ employees: [person()] }))
    const open = reopenPayroll({ ...closed, employees: [syncCurrentPay(raise("2026-10-01"), "2026-12-01")] })
    expect(open.employees[0].fixedSalary).toBe(450)
    expect(close(open).closedPeriods[0].summaries[0].regularPay).toBe(300)
  })

  it("avisa cuánto faltó pagar con un aumento de fecha pasada, sin tocar el cierre", () => {
    const closed = close(company({ employees: [person()] }))
    expect(findPayMismatches(raise("2026-09-16"), closed.closedPeriods)).toEqual([])
    const [m] = findPayMismatches(raise("2026-09-11"), closed.closedPeriods)
    expect(m).toMatchObject({ periodKey: "2026-09-1", paid: 300 })
    expect(m.difference).toBeCloseTo(50)
    expect(findPayMismatches(person(), closed.closedPeriods)).toEqual([])
  })
})

it("el décimo suma cada quincena con su salario", () => {
  const e = raise("2026-10-16")
  const { rows } = calcDecimo(company({ employees: [e] }), partidaForPeriod(Q1), DEFAULT_DECIMO_OPTIONS, "2026-12-20")
  expect(rows[0].base).toBe(4 * 300 + 4 * 450)
  // Cambia de modalidad el 6 y de salario el 11: 5 días a 20 más 5 a 30.
  const both = addModalityChange(raise("2026-09-11", 450, person({ category: "profesional", socialSecurityRate: 0 })), {
    category: "empleado", socialSecurityRate: 9.75, educationRate: 1.25, from: "2026-09-06", note: "",
  })
  const split = calcDecimo(company({ employees: [both] }), partidaForPeriod(Q1), DEFAULT_DECIMO_OPTIONS, "2026-12-20")
  expect(split.rows[0].periods[1].amount).toBe(250)
})

it("el comprobante con cambio de salario sigue en una hoja", () => {
  const entries = Array.from({ length: 15 }, (_, i) => day(`2026-09-${String(i + 1).padStart(2, "0")}`))
  const s = pay(raise("2026-09-11"), Q1, entries)
  expect(buildPayslipDoc(s, Q1, "Empresa", entries).getNumberOfPages()).toBe(1)
})
