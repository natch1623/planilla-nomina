import { beforeEach, describe, expect, it } from "vitest"
import { cleanImported, defaultData, loadIndex, loadProfileData, normalizeData, saveProfileData, storageFailure } from "./store"
import type { AppData, ClosedPeriod, TimeEntry } from "./types"

const values = new Map<string, string>()
beforeEach(() => {
  values.clear()
  globalThis.localStorage = {
    get length() { return values.size }, key: (i) => [...values.keys()][i] ?? null,
    getItem: (k) => values.get(k) ?? null, setItem: (k, v) => void values.set(k, String(v)),
    removeItem: (k) => void values.delete(k), clear: () => values.clear(),
  }
})
const employee = { id: "a", name: "Ana" }
const raw = (over: object): AppData => normalizeData({ ...defaultData, employees: [employee], ...over })
const entry = (id: string, date: string, over: object = {}) => ({ id, employeeId: "a", date, dayType: "trabajo", entryTime: "08:00", exitTime: "16:00", ...over })

describe("archivos importados", () => {
  it("una hora imposible queda vacía en vez de pagarse", () => {
    const d = raw({ timeEntries: [entry("1", "2026-12-01", { exitTime: "99:99" }), entry("2", "2026-12-02", { exitTime: "24:00" })] })
    expect(d.timeEntries.map((e: TimeEntry) => e.exitTime)).toEqual(["", ""])
  })
  it.each(["2026-13-45", "2026-02-30", "0000-01-01"])("rechaza la fecha %s", (date) => {
    expect(() => cleanImported(raw({ timeEntries: [entry("1", date)] }))).toThrow(/fecha/)
  })
  it("un día repetido no se paga dos veces: queda el último", () => {
    const d = cleanImported(raw({ timeEntries: [entry("1", "2026-12-01"), entry("2", "2026-12-01", { exitTime: "12:00" })] }))
    expect(d.timeEntries).toHaveLength(1)
    expect(d.timeEntries[0].exitTime).toBe("12:00")
  })
  it("rechaza dos colaboradores con el mismo identificador", () => {
    expect(() => cleanImported(raw({ employees: [employee, employee] }))).toThrow(/identificador/)
  })
})

describe("cambios que las reglas no permiten", () => {
  it("se rechazan sin dar por dañado lo guardado", () => {
    const { activeId } = loadIndex()
    const closed = { key: "2026-12-1", period: { year: 2026, month: 12, half: 1 }, closedAt: "2026-12-16T00:00:00Z", summaries: [] } as unknown as ClosedPeriod
    const good = raw({ timeEntries: [entry("1", "2026-12-01")], closedPeriods: [closed] })
    expect(saveProfileData(activeId, good)).toBe(true)
    expect(saveProfileData(activeId, { ...good, timeEntries: [] })).toBe(false)
    expect(storageFailure()?.kind).toBe("rejected")
    expect(loadProfileData(activeId).timeEntries).toHaveLength(1)
    expect(saveProfileData(activeId, { ...good, companyName: "ACME" })).toBe(true)
  })
})
