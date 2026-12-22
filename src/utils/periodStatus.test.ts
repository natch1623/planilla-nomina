import { describe, expect, it } from "vitest"
import type { AppData, Employee, TimeEntry } from "../types"
import { defaultData, defaultWeeklySchedule } from "../store"
import { periodStatus } from "./periodStatus"

const emp = (id: string, over: Partial<Employee> = {}): Employee => ({
  id, name: `Persona ${id}`, idNumber: "", position: "", startDate: "", category: "empleado",
  paymentType: "hourly", hourlyRate: 5, dailyRate: 0, fixedSalary: 0, schedule: defaultWeeklySchedule(),
  socialSecurityRate: 9.75, educationRate: 1.25, active: true, ...over,
})
const day = (employeeId: string, date: string, entryTime: string, exitTime: string, over: Partial<TimeEntry> = {}): TimeEntry => ({
  id: `${employeeId}${date}`, employeeId, date, dayType: "trabajo", entryTime, exitTime,
  lunchBreak: false, lunchDuration: 0, overtimeRate: 1.5, notes: "", attachments: [], ...over,
})
const data = (over: Partial<AppData>): AppData => ({ ...defaultData, currentPeriod: { year: 2026, month: 12, half: 1 }, ...over })
const kinds = (d: AppData, today = "2026-12-20") => periodStatus(d, today).issues.map((i) => i.kind)

describe("estado de la quincena", () => {
  it("sin problemas y ya terminada queda lista", () => {
    const d = data({ employees: [emp("a")], timeEntries: [day("a", "2026-12-01", "08:00", "16:00")] })
    expect(periodStatus(d, "2026-12-20")).toEqual({ stage: "lista", issues: [] })
    expect(periodStatus(d, "2026-12-10").stage).toBe("en-curso")
    expect(periodStatus(d, "2026-11-10").stage).toBe("futura")
  })
  it("detecta horas faltantes, imposibles y turnos eternos", () => {
    const d = data({ employees: [emp("a")], timeEntries: [
      day("a", "2026-12-01", "08:00", ""),
      day("a", "2026-12-02", "08:00", "08:00"),
      day("a", "2026-12-03", "08:00", "05:00"),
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
