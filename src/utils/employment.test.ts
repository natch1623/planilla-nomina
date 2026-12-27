import { describe, expect, it } from "vitest"
import type { AppData, Employee, PayPeriod, TimeEntry } from "../types"
import { defaultData, defaultWeeklySchedule, normalizeData } from "../store"
import { resolveFillTargets } from "../components/LlenadoRapido"
import { calcPeriodSummaries, rulesFrom } from "./calculations"
import { calcDecimo, DEFAULT_DECIMO_OPTIONS } from "./decimo"
import { employmentIn, syncEmployment, worksOn } from "./employment"
import { findPayMismatches } from "./payReview"
import { closePayroll, recalculateClosedPeriod } from "./payrollClosure"
import { periodStatus } from "./periodStatus"
import { addPayChange } from "./salary"

const Q1: PayPeriod = { year: 2026, month: 11, half: 1 }
const Q2: PayPeriod = { year: 2026, month: 11, half: 2 }
const person = (over: Partial<Employee> = {}): Employee => ({
  id: "a", name: "Ana Prueba", idNumber: "", position: "", startDate: "", endDate: "", category: "empleado",
  paymentType: "fixed", hourlyRate: 0, dailyRate: 0, fixedSalary: 300, schedule: defaultWeeklySchedule(),
  socialSecurityRate: 9.75, educationRate: 1.25, active: true, ...over,
})
const day = (date: string, over: Partial<TimeEntry> = {}): TimeEntry => ({
  id: date, employeeId: "a", date, dayType: "trabajo", entryTime: "08:00", exitTime: "16:00",
  lunchBreak: false, lunchDuration: 0, overtimeRate: 1, notes: "", attachments: [], ...over,
})
const company = (e: Employee, over: Partial<AppData> = {}): AppData =>
  ({ ...defaultData, employees: [e], currentPeriod: Q1, ...over })
const pay = (d: AppData, p: PayPeriod = d.currentPeriod) =>
  calcPeriodSummaries(d.employees, d.timeEntries, p, rulesFrom(d))
const base = (e: Employee, entries: TimeEntry[] = [], p = Q1) =>
  pay(company(e, { timeEntries: entries }), p)[0]?.regularPay

describe("ingreso y salida", () => {
  it("el salario fijo se paga por los días que estuvo, con sus seguros", () => {
    const [s] = pay(company(person({ startDate: "2026-11-10" })))
    expect(s.regularPay).toBeCloseTo(120)
    expect(s.socialSecurityDeduction).toBeCloseTo(11.7)
    expect(s.employment).toEqual({ start: "2026-11-10", end: "2026-11-15", days: 6, totalDays: 15 })
    expect(base(person({ endDate: "2026-11-10" }))).toBeCloseTo(200)
    expect(base(person({ startDate: "2026-11-04", endDate: "2026-11-06" }))).toBeCloseTo(60)
  })

  it("en los bordes cobra completo y fuera de sus fechas no aparece", () => {
    const [s] = pay(company(person({ startDate: "2026-11-01", endDate: "2026-11-15", active: false })))
    expect(s.regularPay).toBe(300)
    expect(s.employment).toBeUndefined()
    expect(base(person({ startDate: "2026-11-16" }))).toBeUndefined()
    expect(base(person({ endDate: "2026-11-15", active: false }), [], Q2)).toBeUndefined()
  })

  it("sin fechas todo sigue igual, y desactivar sin fecha también", () => {
    expect(base(person())).toBe(300)
    expect(base(person({ active: false }))).toBeUndefined()
  })

  it("por hora no cambia: ya cobra solo lo anotado", () => {
    const [s] = pay(company(
      person({ paymentType: "hourly", hourlyRate: 5, startDate: "2026-11-10" }),
      { timeEntries: [day("2026-11-10")] },
    ))
    expect(s.regularPay).toBe(40)
    expect(s.employment).toBeUndefined()
  })

  it("una ausencia descuenta solo dentro de sus fechas", () => {
    const e = person({ startDate: "2026-11-10" })
    expect(base(e, [day("2026-11-11", { dayType: "ausencia" })])).toBeCloseTo(100)
    expect(base(e, [day("2026-11-05", { dayType: "ausencia" })])).toBeCloseTo(120)
  })

  it("se combina con un aumento y con un cambio de modalidad", () => {
    const raised = addPayChange(person({ startDate: "2026-11-04" }), {
      from: "2026-11-10", paymentType: "fixed", hourlyRate: 0, dailyRate: 0, fixedSalary: 600, note: "",
    })
    // 6 días a 300 y 6 días a 600, de 15.
    expect(base(raised)).toBeCloseTo(120 + 240)
    const change = (from: string, category: "empleado" | "profesional", ss: number) =>
      ({ id: from, from, category, socialSecurityRate: ss, educationRate: 0, note: "", recordedAt: "" })
    const [s] = pay(company(person({
      startDate: "2026-11-04",
      modalityHistory: [change("", "profesional", 0), change("2026-11-10", "empleado", 10)],
    })))
    expect(s.regularPay).toBeCloseTo(240)
    expect(s.socialSecurityDeduction).toBeCloseTo(12)
  })

  it("la fecha de salida decide si está activo, hasta ese día inclusive", () => {
    const e = person({ endDate: "2026-11-10" })
    expect(syncEmployment(e, "2026-11-10").active).toBe(true)
    expect(syncEmployment(e, "2026-11-11").active).toBe(false)
    expect(syncEmployment(person({ active: false }), "2026-11-11").active).toBe(false)
    const loaded = normalizeData({ employees: [person({ endDate: "2020-01-10" })] }).employees[0]
    expect(loaded).toMatchObject({ endDate: "2020-01-10", active: false })
  })

  it("una fecha ilegible no le quita el pago a nadie", () => {
    expect(worksOn({ startDate: "10/11/2026", endDate: "x" }, "2026-01-01")).toBe(true)
    expect(employmentIn({ startDate: "10/11/2026" }, Q1).days).toBe(15)
  })

  it("el llenado rápido respeta las fechas", () => {
    const dates = ["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12"]
    const targets = resolveFillTargets([person({ startDate: "2026-11-10", endDate: "2026-11-11" })], dates, {
      employeeIds: ["a"], source: "personalizado", scope: "todos", dayType: "trabajo", entryTime: "08:00",
      exitTime: "16:00", lunchBreak: false, lunchDuration: 0, overtimeRate: 1, overwrite: false,
    })
    expect(targets.map((t) => t.date)).toEqual(["2026-11-10", "2026-11-11"])
  })

  it("avisa de días anotados fuera de sus fechas", () => {
    const d = company(person({ startDate: "2026-11-10" }), { timeEntries: [day("2026-11-05"), day("2026-11-12")] })
    expect(periodStatus(d, "2026-11-20").issues).toMatchObject([
      { kind: "fuera-de-fechas", items: ["Ana Prueba · día 5"] },
    ])
  })
})

describe("ingreso y salida en lo ya cerrado", () => {
  // Cerrada cuando la ficha aún no repartía: cobró los 300 completos.
  const late = person({ startDate: "2026-11-10" })
  const whole = pay(company(person())).map((s) => ({ ...s, employee: late }))
  const closed = closePayroll(company(late), whole)

  it("recalcular la modalidad no cambia lo que cobró ni su ficha", () => {
    const again = recalculateClosedPeriod(closed, Q1).closedPeriods[0]
    expect(again.summaries[0].regularPay).toBe(300)
    expect(again.summaries[0].employee.startDate).toBe("2026-11-10")
    expect(again.snapshot?.employees[0].startDate).toBe("2026-11-10")
  })

  it("si se cerró proporcional, al recalcular sigue proporcional", () => {
    const partial = company(late)
    const again = recalculateClosedPeriod(closePayroll(partial, pay(partial)), Q1)
    expect(again.closedPeriods[0].summaries[0].regularPay).toBeCloseTo(120)
  })

  it("quien ya salió no desaparece al recalcular", () => {
    const gone = company(person({ endDate: "2026-11-15", active: false }))
    const again = recalculateClosedPeriod(closePayroll(gone, pay(gone)), Q1)
    expect(again.closedPeriods[0].summaries[0].regularPay).toBe(300)
  })

  it("la revisión de salarios no lo confunde con un pago de más", () => {
    const e = { ...late, payHistory: [
      { id: "1", from: "", paymentType: "fixed" as const, hourlyRate: 0, dailyRate: 0, fixedSalary: 300, note: "", recordedAt: "" },
      { id: "2", from: "2026-11-15", paymentType: "fixed" as const, hourlyRate: 0, dailyRate: 0, fixedSalary: 300, note: "", recordedAt: "" },
    ] }
    expect(findPayMismatches(e, closed.closedPeriods)).toEqual([])
  })
})

describe("décimo de quien entró o salió", () => {
  it("cuenta lo proporcional y no reclama quincenas posteriores a la salida", () => {
    const d = company(person({ startDate: "2026-08-20", endDate: "2026-10-10", active: false }))
    const periods = [8, 9, 10, 11].flatMap((month) => [1, 2].map((half) => ({ year: 2026, month, half: half as 1 | 2 })))
    const partida = { periods } as Parameters<typeof calcDecimo>[1]
    const [row] = calcDecimo(d, partida, DEFAULT_DECIMO_OPTIONS, "2026-12-05").rows
    expect(row.periods.map((p) => p.source)).toEqual([
      "antes", "abierta", "abierta", "abierta", "abierta", "despues", "despues", "despues",
    ])
    // 12 de 16 días en agosto, septiembre completo y 10 de 15 días en octubre.
    expect(row.base).toBeCloseTo(225 + 600 + 200)
    expect(row.warnings).toHaveLength(1)
    expect(row.warnings[0]).toContain("Salió el")
  })
})
