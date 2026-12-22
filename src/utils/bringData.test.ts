import { describe, expect, it } from "vitest"
import type { AppData, ClosedPeriod, Employee, Loan, TimeEntry } from "../types"
import { defaultData } from "../store"
import { bringData, periodsWithData } from "./bringData"

const emp = (id: string, name: string) => ({ id, name }) as Employee
const entry = (id: string, employeeId: string, date: string) => ({ id, employeeId, date }) as TimeEntry
const closed = (key: string, id: string) =>
  ({ key, closedAt: "", summaries: [{ employee: { id } }] }) as unknown as ClosedPeriod
const data = (over: Partial<AppData>): AppData => ({ ...defaultData, ...over })

const source = data({
  employees: [emp("x", "Xenia"), emp("y", "Yadira")],
  timeEntries: [entry("1", "x", "2026-11-03"), entry("2", "y", "2026-11-20")],
  closedPeriods: [closed("2026-11-1", "x")],
  loans: [{ id: "l", employeeId: "x", charges: { "2026-11-1": 10, "2026-10-1": 5 } } as unknown as Loan],
})

describe("traer datos de otra empresa", () => {
  it("lista las quincenas de la empresa de origen, no de la actual", () => {
    expect(periodsWithData(source)).toEqual([
      { key: "2026-11-2", entries: 1, closed: false },
      { key: "2026-11-1", entries: 1, closed: true },
    ])
  })
  it("con quincenas elegidas trae solo esa nómina y su gente", () => {
    const { data: out } = bringData(data({}), source, new Set(["2026-11-1"]))
    expect(out.employees.map((e) => e.id)).toEqual(["x"])
    expect(out.timeEntries.map((e) => e.id)).toEqual(["1"])
    expect(out.closedPeriods.map((c) => c.key)).toEqual(["2026-11-1"])
    expect(out.loans).toEqual([])
  })
  it("un cierre ajeno no congela registros que aquí siguen sin pagar", () => {
    const current = data({ employees: [emp("a", "Ana")], timeEntries: [entry("9", "a", "2026-11-05")] })
    const { data: out, reopened } = bringData(current, source, null)
    expect(reopened).toEqual(["2026-11-1"])
    expect(out.closedPeriods).toEqual([])
    expect(out.timeEntries).toHaveLength(3)
    expect(out.loans[0].charges).toEqual({ "2026-10-1": 5 })
  })
  it("no toca una quincena que aquí ya está cerrada y avisa de nombres repetidos", () => {
    const current = data({
      employees: [emp("a", " xenia ")], timeEntries: [entry("9", "a", "2026-11-05")], closedPeriods: [closed("2026-11-1", "a")],
    })
    const { data: out, reopened, sameName } = bringData(current, source, null)
    expect(reopened).toEqual([])
    expect(sameName).toEqual(["Xenia"])
    expect(out.closedPeriods).toEqual(current.closedPeriods)
    expect(out.timeEntries.map((e) => e.id).sort()).toEqual(["2", "9"])
  })
})
