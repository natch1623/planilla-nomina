import { describe, expect, it } from "vitest"
import type { AppData, Employee, TimeEntry } from "../types"
import { defaultData, defaultWeeklySchedule } from "../store"
import { applyFill, resolveFillTargets } from "../components/LlenadoRapido"
import type { FillOptions } from "../components/LlenadoRapido"
import { missingTime } from "./calculations"
import { datesBetween } from "./dates"
import { holidayFor, holidayName, holidaysOf, unmarkedHolidays } from "./holidays"
import { periodStatus } from "./periodStatus"

const emp = (id: string, over: Partial<Employee> = {}): Employee => ({
  id, name: `Persona ${id}`, idNumber: "", position: "", startDate: "", category: "empleado",
  paymentType: "hourly", hourlyRate: 5, dailyRate: 0, fixedSalary: 0, schedule: defaultWeeklySchedule(),
  socialSecurityRate: 9.75, educationRate: 1.25, active: true, ...over,
})
const day = (employeeId: string, date: string, over: Partial<TimeEntry> = {}): TimeEntry => ({
  id: employeeId + date, employeeId, date, dayType: "trabajo", entryTime: "08:00", exitTime: "16:00",
  lunchBreak: false, lunchDuration: 0, overtimeRate: 1, notes: "", attachments: [], ...over,
})
const fill = (over: Partial<FillOptions> = {}): FillOptions => ({
  employeeIds: ["a", "p"], source: "horario", scope: "laborables", dayType: "trabajo", entryTime: "08:00",
  exitTime: "17:00", lunchBreak: true, lunchDuration: 60, overtimeRate: 1, overwrite: false, holidays: true, ...over,
})
const january = datesBetween("2027-01-01", "2027-01-15")

describe("feriados nacionales", () => {
  it("2027 completo, con el lunes por el domingo 28 de noviembre", () => {
    expect([...holidaysOf(2027).keys()].sort()).toEqual([
      "2027-01-01", "2027-01-09", "2027-02-09", "2027-03-26", "2027-05-01", "2027-11-03", "2027-11-05",
      "2027-11-10", "2027-11-28", "2027-11-29", "2027-12-08", "2027-12-20", "2027-12-25",
    ])
  })
  it("Carnaval y Viernes Santo de otros años", () => {
    expect(["2024-02-13", "2024-03-29", "2025-03-04", "2025-04-18", "2026-02-17", "2026-04-03"].map(holidayName))
      .toEqual(["Martes de Carnaval", "Viernes Santo", "Martes de Carnaval", "Viernes Santo", "Martes de Carnaval", "Viernes Santo"])
  })
  it("no cuenta el 4 de noviembre ni el lunes de Carnaval; la toma de posesión, cada cinco años", () => {
    expect(["2027-11-04", "2027-02-08", "2028-07-01"].map(holidayName)).toEqual([null, null, null])
    expect(holidayName("2029-07-01")).toBe("Toma de posesión presidencial")
  })
  it("no aplica por servicios profesionales", () => {
    expect(holidayFor(emp("p", { category: "profesional" }), "2027-01-01")).toBeNull()
  })
})

describe("feriados en el registro", () => {
  it("el llenado deja el feriado como no trabajado, solo a empleados y si se quiere", () => {
    const people = [emp("a"), emp("p", { category: "profesional" })]
    const on = (opts: FillOptions) =>
      applyFill([], resolveFillTargets(people, january, opts), opts).entries.filter((e) => e.date === "2027-01-01")
        .map((e) => [e.employeeId, e.dayType, e.entryTime !== ""])
    expect(on(fill())).toEqual([["a", "feriado", false], ["p", "trabajo", true]])
    expect(on(fill({ holidays: false }))).toEqual([["a", "trabajo", true], ["p", "trabajo", true]])
    expect(on(fill({ dayType: "vacaciones" })).map((x) => x[1])).toEqual(["vacaciones", "vacaciones"])
  })
  it("un feriado sin horas no está incompleto; a medias sí", () => {
    expect(missingTime(day("a", "2027-01-01", { dayType: "feriado", entryTime: "", exitTime: "" }))).toBeNull()
    expect(missingTime(day("a", "2027-01-01", { dayType: "feriado", exitTime: "" }))).toBe("salida")
  })
  it("encuentra a quien le tocaba y no está anotado", () => {
    const people = [
      emp("a"), emp("b"), emp("c", { paymentType: "fixed", fixedSalary: 300 }),
      emp("d", { startDate: "2027-01-04" }), emp("p", { category: "profesional" }),
    ]
    // El sábado 9 no le tocaba a nadie.
    expect(unmarkedHolidays(people, [day("b", "2027-01-01")], january).map((x) => [x.employee.id, x.date]))
      .toEqual([["a", "2027-01-01"]])
  })
  it("Inicio avisa del feriado sin anotar y del trabajado sin marcar", () => {
    const d: AppData = {
      ...defaultData, currentPeriod: { year: 2027, month: 1, half: 1 }, employees: [emp("a"), emp("b")],
      timeEntries: [day("a", "2027-01-04"), day("b", "2027-01-01")],
    }
    const found = (today: string) => periodStatus(d, today).issues.map((i) => [i.kind, i.items])
    expect(found("2027-01-05")).toEqual([
      ["feriado-trabajado", ["Persona b · día 1"]],
      ["feriado-sin-anotar", ["Persona a · día 1"]],
    ])
    const early = { ...d, timeEntries: [] }
    expect(periodStatus(early, "2026-12-31").issues).toEqual([])
  })
})
