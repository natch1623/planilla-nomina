import { describe, expect, it } from "vitest"
import { defaultData, defaultWeeklySchedule, normalizeData } from "../store"
import type { AppData, Employee, PayPeriod, TimeEntry } from "../types"
import { attendanceFor } from "./attendance"
import { calcPeriodSummaries, calcPeriodSummary, fmt, rulesFrom } from "./calculations"
import type { PayrollRules } from "./calculations"
import { employerCost } from "./employerCosts"
import { buildPayslipDoc } from "./exportPayslip"
import { daySplit, legalDays } from "./laborLaw"
import { findModalityMismatches } from "./modality"
import { closePayroll, payrollReportData, recalculateClosedPeriod, reopenPayroll } from "./payrollClosure"
import { DEFAULT_PAYSLIP } from "./payslipConfig"
import { slipsFor } from "./payslipQuarter"

// 1 al 15 de octubre de 2026: el 1 es jueves; domingos 4 y 11.
const Q1: PayPeriod = { year: 2026, month: 10, half: 1 }
const LEGAL: PayrollRules = { ...rulesFrom(defaultData), overtimeMode: "legal" as const }
const PRO: PayrollRules = { ...LEGAL, overtimeMode: "profesional" as const }
const person = (over: Partial<Employee> = {}): Employee => ({
  id: "e1", name: "Ana", idNumber: "", position: "", startDate: "", category: "empleado", paymentType: "hourly",
  hourlyRate: 10, dailyRate: 0, fixedSalary: 0, schedule: defaultWeeklySchedule(),
  socialSecurityRate: 9.75, educationRate: 1.25, active: true, ...over,
})
const day = (date: string, entryTime: string, exitTime: string, over: Partial<TimeEntry> = {}): TimeEntry => ({
  id: date + entryTime, employeeId: "e1", date: `2026-10-${date}`, dayType: "trabajo", entryTime, exitTime,
  lunchBreak: true, lunchDuration: 60, overtimeRate: 1, notes: "", attachments: [], ...over,
})
const split = (e: TimeEntry, p = person()) => daySplit(e, p, LEGAL)
const pay = (entries: TimeEntry[], p = person(), rules = LEGAL) => calcPeriodSummary(p, entries, Q1, rules)

describe("horas extra según la ley", () => {
  it.each([
    // entrada, salida, jornada, normales, extra, multiplicador
    ["08:00", "17:00", "diurna", 8, 0, 1],
    ["08:00", "18:00", "diurna", 8, 1, 1.25],
    ["08:00", "20:00", "diurna", 8, 3, (1.25 + 1.5 * 2) / 3],
    ["12:00", "22:00", "mixta", 7.5, 1.5, 1.5],
    ["04:00", "14:00", "mixta", 7.5, 1.5, 1.75],
    ["14:00", "23:00", "nocturna", 7, 1, 1.75],
    ["22:00", "06:00", "nocturna", 7, 0, 1],
    ["22:00", "07:00", "nocturna", 7, 1, 1.75],
  ])("de %s a %s la jornada es %s", (from, to, shift, regular, overtime, rate) => {
    const s = split(day("01", from as string, to as string))
    expect(s.legal?.shift).toBe(shift)
    expect(s.regular).toBeCloseTo(regular as number)
    expect(s.overtime).toBeCloseTo(overtime as number)
    expect(s.rate).toBeCloseTo(rate as number)
  })

  it("lo que pasa de 3 horas en un día lleva otro 75 % encima", () => {
    // 4 extra: 1 de día y 3 de noche; la última, de noche, con recargo adicional.
    expect(split(day("01", "08:00", "21:00")).rate).toBeCloseTo((1.25 + 1.5 * 3 + 1.5 * 0.75) / 4)
  })

  it("lo que pasa de 9 horas en la semana también, y el lunes vuelve a empezar", () => {
    const list = ["05", "06", "07", "08", "12"].map((d) => day(d, "06:00", "18:00"))
    const rates = [...legalDays(list, person(), LEGAL).values()].map((d) => d.rate)
    expect(rates).toEqual([1.25, 1.25, 1.25, 1.25 * 1.75, 1.25].map((n) => expect.closeTo(n)))
  })

  it("domingo, día libre y feriado", () => {
    const factor = (e: TimeEntry, p = person()) => split(e, p).legal?.factor
    expect(factor(day("04", "08:00", "12:00"))).toBe(1.5)
    expect(factor(day("03", "08:00", "12:00"))).toBe(1.5)
    expect(factor(day("03", "18:00", "23:00"))).toBe(1.75)
    const sixDays = person({ schedule: defaultWeeklySchedule().map((d, i) => ({ ...d, works: i !== 3 })) })
    expect(factor(day("07", "18:00", "23:00"), sixDays)).toBe(1.5)
    expect(factor(day("03", "08:00", "12:00"), sixDays)).toBe(1)
    expect(factor(day("04", "08:00", "12:00", { dayType: "feriado" }))).toBe(2.5)
  })

  it("las extras y los recargos cotizan, y todo cuadra", () => {
    // Jueves: 8 h + 1 extra. Domingo feriado: 8 h + 1 extra, con los recargos uno sobre otro.
    const s = pay([day("01", "08:00", "18:00"), day("04", "08:00", "18:00", { dayType: "feriado" })])
    expect(s.regularPay).toBeCloseTo(160)
    expect(s.overtimePay).toBeCloseTo(10 * 1.25 + 10 * 2.5 * 1.25)
    expect(s.holidayPay).toBeCloseTo(8 * 10 * 1.5)
    const gross = s.regularPay + s.overtimePay + s.holidayPay
    expect(s.socialSecurityDeduction).toBeCloseTo(gross * 0.0975)
    expect(s.educationDeduction).toBeCloseTo(gross * 0.0125)
    expect(s.totalPay).toBeCloseTo(gross * 0.89)
    expect(employerCost(s, { socialSecurity: 13.25, education: 1.5, risk: 0 }).base).toBeCloseTo(gross, 1)
  })

  it("salario fijo y por día: recargo del día, sin horas extra", () => {
    const holiday = [day("05", "08:00", "17:00", { dayType: "feriado" })]
    expect(pay(holiday, person({ paymentType: "daily", dailyRate: 40 })).holidayPay).toBeCloseTo(60)
    const fixed = pay([...holiday, day("04", "08:00", "20:00")], person({ paymentType: "fixed", fixedSalary: 300 }))
    expect(fixed.holidayPay).toBeCloseTo(20 * 1.5 + 20 * 0.5)
    expect(fixed.restPay).toBeCloseTo(10)
    expect(fixed.overtimePay).toBe(0)
  })

  it("el feriado sin trabajar se paga aunque la regla de la empresa esté apagada", () => {
    const off = { ...LEGAL, payHolidays: false }
    expect(pay([day("05", "", "", { dayType: "feriado" })], person(), off).regularPay).toBeCloseTo(80)
    expect(pay([day("05", "", "", { dayType: "feriado" })], person(), { ...off, overtimeMode: "profesional" }).regularPay).toBe(0)
  })

  it("no cambia nada a los servicios profesionales", () => {
    const pro = person({ category: "profesional", socialSecurityRate: 0, educationRate: 0 })
    const list = [day("01", "08:00", "22:00"), day("04", "08:00", "18:00", { dayType: "feriado", overtimeRate: 1.5 })]
    expect(pay(list, pro)).toEqual(pay(list, pro, PRO))
  })

  it("en una quincena partida solo cotizan las extras del tramo con contrato", () => {
    const change = (from: string, category: "profesional" | "empleado", ss: number, ed: number) =>
      ({ id: from, from, category, socialSecurityRate: ss, educationRate: ed, note: "", recordedAt: "" })
    const p = person({ modalityHistory: [change("", "profesional", 0, 0), change("2026-10-06", "empleado", 9.75, 1.25)] })
    const s = pay([day("01", "08:00", "18:00"), day("06", "08:00", "18:00")], p)
    expect(s.socialSecurityDeduction).toBeCloseTo((80 + 12.5) * 0.0975)
    expect(s.overtimePay).toBeCloseTo(10 + 12.5)
  })

  it("un solo comprobante, que suma lo que se paga", () => {
    const s = pay([day("01", "08:00", "20:00"), day("04", "08:00", "17:00")])
    const [slip, ...rest] = slipsFor(s, Q1, [], { ...DEFAULT_PAYSLIP, format: "cuartos" })
    expect(rest).toEqual([])
    const value = (l: string) => slip.rows.find((r) => r.label === l)?.value
    expect(value("Salario Bruto")).toBe(`$${fmt(s.grossSalary + s.overtimePay)}`)
    expect(value("Salario Neto")).toBe(`$${fmt(s.totalPay)}`)
    const text = buildPayslipDoc(s, Q1, "", [day("01", "08:00", "20:00"), day("04", "08:00", "17:00")], [], LEGAL).output()
    for (const t of ["Horas extra con su recargo", "Recargo por domingo", "SALARIO BRUTO"]) expect(text).toContain(t)
    expect(text).not.toContain("SALARIO NETO")
  })

  it("la asistencia muestra las mismas horas y recargos que se pagan", () => {
    const list = [day("01", "12:00", "22:00"), day("02", "08:00", "17:00")]
    const { records } = attendanceFor(list, "e1", "2026-10-01", "2026-10-02", person(), LEGAL)
    expect(records[0]).toMatchObject({ regularHours: 7.5, overtimeHours: 1.5, overtimeRate: 1.5 })
    expect(records[1].detail).not.toContain("Extra")
    expect(records.reduce((n, r) => n + r.overtimeHours, 0)).toBe(pay(list).overtimeHours)
  })
})

describe("cambiar de forma de pago", () => {
  const data = (over: Partial<AppData> = {}): AppData => ({
    ...defaultData, employees: [person()], timeEntries: [day("01", "08:00", "20:00")], currentPeriod: Q1, ...over,
  })
  const sums = (d: AppData) => calcPeriodSummaries(d.employees, d.timeEntries, Q1, rulesFrom(d))

  it("los datos de antes siguen pagando las extras aparte", () => {
    expect(normalizeData({ employees: [] }).overtimeMode).toBe("profesional")
    expect(normalizeData({ employees: [], overtimeMode: "legal" }).overtimeMode).toBe("legal")
    expect(normalizeData({ employees: [], overtimeMode: "x" }).overtimeMode).toBe("profesional")
  })

  it("una quincena cerrada conserva su forma, también en cierres sin la opción", () => {
    const open = data()
    const closed = closePayroll(open, sums(open))
    const later = { ...closed, overtimeMode: "legal" as const }
    expect(payrollReportData(later).overtimeMode).toBe("profesional")
    const { overtimeMode: _, ...snapshot } = closed.closedPeriods[0].snapshot!
    const old = { ...later, closedPeriods: [{ ...closed.closedPeriods[0], snapshot }] }
    expect(payrollReportData(old).overtimeMode).toBe("profesional")
    const again = recalculateClosedPeriod(old, Q1)
    expect(again.closedPeriods[0].summaries[0].totalPay).toBeCloseTo(closed.closedPeriods[0].summaries[0].totalPay)
    expect(again.overtimeMode).toBe("legal")
    // Al reabrirla sí se paga como diga la empresa hoy.
    expect(sums(reopenPayroll(later))[0].overtimeInSalary).toBe(true)
  })

  it("un cierre legal no se marca como mal descontado", () => {
    const history = [{ id: "a", from: "", category: "empleado" as const, socialSecurityRate: 9.75, educationRate: 1.25, note: "", recordedAt: "" }]
    const open = data({ overtimeMode: "legal" })
    const closed = closePayroll(open, sums(open))
    expect(findModalityMismatches([person({ modalityHistory: history })], closed.closedPeriods)).toEqual([])
  })
})
