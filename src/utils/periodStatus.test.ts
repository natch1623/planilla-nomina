import { describe, expect, it } from "vitest"
import type { AppData, Employee, TimeEntry } from "../types"
import { defaultData, defaultWeeklySchedule } from "../store"
import { periodStatus, periodToCloseToday } from "./periodStatus"

const emp = (id: string, over: Partial<Employee> = {}): Employee => ({
  id, name: `Persona ${id}`, idNumber: "", position: "", startDate: "", category: "empleado",
  paymentType: "hourly", hourlyRate: 5, dailyRate: 0, fixedSalary: 0, schedule: defaultWeeklySchedule(),
  socialSecurityRate: 9.75, educationRate: 1.25, active: true, ...over,
})
const day = (employeeId: string, date: string, entryTime: string, exitTime: string, over: Partial<TimeEntry> = {}): TimeEntry => ({
  id: `${employeeId}${date}`, employeeId, date, dayType: "trabajo", entryTime, exitTime,
  lunchBreak: false, lunchDuration: 0, overtimeRate: 1.5, notes: "", attachments: [], ...over,
})
// El 8 de diciembre es feriado.
const rest = (employeeId: string) => day(employeeId, "2026-12-08", "", "", { dayType: "feriado" })
const data = (over: Partial<AppData>): AppData => ({ ...defaultData, currentPeriod: { year: 2026, month: 12, half: 1 }, ...over })
const kinds = (d: AppData, today = "2026-12-20") => periodStatus(d, today).issues.map((i) => i.kind)

describe("estado de la quincena", () => {
  it("sin problemas y ya terminada queda lista", () => {
    const d = data({ employees: [emp("a")], timeEntries: [day("a", "2026-12-01", "08:00", "16:00"), rest("a")] })
    expect(periodStatus(d, "2026-12-20")).toEqual({ stage: "lista", issues: [] })
    expect(periodStatus(d, "2026-12-10").stage).toBe("en-curso")
    expect(periodStatus(d, "2026-11-10").stage).toBe("futura")
  })
  it("detecta horas faltantes, imposibles y turnos eternos", () => {
    const d = data({ employees: [emp("a")], timeEntries: [
      day("a", "2026-12-01", "08:00", ""),
      day("a", "2026-12-02", "08:00", "08:00"),
      day("a", "2026-12-03", "08:00", "05:00"),
      rest("a"),
    ] })
    expect(kinds(d)).toEqual(["invalido", "incompleto", "turno-largo"])
  })
  it("un feriado no trabajado no es un olvido", () => {
    const d = data({ employees: [emp("a")], timeEntries: [day("a", "2026-12-08", "", "", { dayType: "feriado" })] })
    expect(kinds(d)).toEqual([])
  })
  it("avisa de quien no tiene días ni tarifa, salvo salario fijo o inactivo", () => {
    const d = data({ employees: [
      emp("a", { hourlyRate: 0 }), emp("b", { paymentType: "fixed", fixedSalary: 300 }), emp("c", { active: false }),
    ] })
    const s = periodStatus(d, "2026-12-20")
    expect(s.stage).toBe("vacia")
    expect(s.issues.map((i) => [i.kind, i.items.length])).toEqual([["sin-tarifa", 1], ["sin-registro", 1]])
  })
})

describe("día de cierre", () => {
  const fixed = data({ employees: [emp("a", { paymentType: "fixed", fixedSalary: 300 })] })

  it("solo el 15 y el último día real de cada mes", () => {
    const days = (month: string, last: number) =>
      Array.from({ length: last }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)
        .filter((d) => periodToCloseToday(fixed, d))
        .map((d) => Number(d.slice(8)))
    expect(days("2026-12", 31)).toEqual([15, 31])
    expect(days("2026-11", 30)).toEqual([15, 30])
    expect(days("2027-02", 28)).toEqual([15, 28])
    expect(days("2028-02", 29)).toEqual([15, 29])
  })

  it("es la de hoy aunque se esté mirando otra, y desaparece al cerrarla", () => {
    const period = { year: 2026, month: 12, half: 2 as const }
    expect(periodToCloseToday(fixed, "2026-12-31")).toEqual(period)
    const closed = { ...fixed, closedPeriods: [{ key: "2026-12-2", period, closedAt: "", summaries: [] }] }
    expect(periodToCloseToday(closed, "2026-12-31")).toBeNull()
  })

  it("no aparece sin nada que pagar", () => {
    expect(periodToCloseToday(data({ employees: [emp("a")] }), "2026-12-15")).toBeNull()
    const worked = data({ employees: [emp("a")], timeEntries: [day("a", "2026-12-01", "08:00", "16:00")] })
    expect(periodToCloseToday(worked, "2026-12-15")).not.toBeNull()
  })

  it("avisa si falta la jornada de hoy, solo a quien le tocaba", () => {
    // El 15 de diciembre de 2026 es martes.
    const off = defaultWeeklySchedule().map((d, i) => (i === 2 ? { ...d, works: false } : d))
    const d = data({
      employees: [emp("a"), emp("b", { schedule: off }), emp("c")],
      timeEntries: [
        ...["a", "b", "c"].flatMap((id) => [day(id, "2026-12-01", "08:00", "16:00"), rest(id)]),
        day("c", "2026-12-15", "08:00", "16:00"),
      ],
    })
    expect(periodStatus(d, "2026-12-15").issues).toMatchObject([{ kind: "sin-hoy", items: ["Persona a"] }])
    expect(kinds(d, "2026-12-14")).toEqual([])
    expect(kinds(d, "2026-12-16")).toEqual([])
  })
})
