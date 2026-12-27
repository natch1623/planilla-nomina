// @vitest-environment happy-dom
import { act, createElement, useCallback, useEffect, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { defaultWeeklySchedule, loadProfileData, normalizeData, saveProfileData } from "./store"
import type { AppData } from "./types"
import { readLinks, writeLinks } from "./cloud/sync"
import { useCloud, type Cloud } from "./cloud/useCloud"
import * as api from "./cloud/client"
import type { Section } from "./cloud/sections"
import { readStored } from "./persistence"
import { NO_TABLETA, loadTableta, saveTableta } from "./utils/tableta"
import type { Mark } from "./utils/tableta"
import { useTableta } from "./useTableta"

vi.mock("./cloud/client", async () => ({
  ...await vi.importActual("./cloud/client"), cloudAvailable: true,
  getSession: vi.fn(), onSessionChange: vi.fn(() => () => {}), listCompanies: vi.fn(), fetchRevision: vi.fn(),
  fetchSection: vi.fn(), saveSection: vi.fn(), subscribeCompany: vi.fn(),
}))

const DAY = "2026-09-14"
const access = { role: "asistencia", label: "Asistencia", readsAll: false, writesAll: false, managesMembers: false, sections: ["asistencia"] as Section[] }
const company = { id: "ca", name: "A", revision: 10, updatedAt: "", updatedByEmail: "", access }
const base = normalizeData({
  companyName: "A",
  employees: ["a", "b"].map((id) => ({ id, name: id, paymentType: "hourly", active: true, schedule: defaultWeeklySchedule() })),
})
const entry = (employeeId: string, entryTime: string, exitTime = "") =>
  ({ id: `x${employeeId}`, employeeId, date: DAY, dayType: "trabajo", entryTime, exitTime, lunchBreak: true, lunchDuration: 60, overtimeRate: 1, notes: "", attachments: [] })
const part = (timeEntries: object[], revision: number) =>
  ({ payload: { companyName: "A", employees: base.employees, timeEntries, closedPeriods: [] }, revision, updatedAt: "", updatedByEmail: "otra@example.invalid" }) as any
const mark = (employeeId: string, kind: Mark["kind"], time: string): Mark => ({ employeeId, kind, time, date: DAY })

const noop = () => {}
const profiles = [{ id: "a", name: "A" }]
const supported: Section[] = ["asistencia"]
let root: Root
let cloud: Cloud
let current: AppData
let markTime: (m: Mark) => boolean
let notifyRemote: (revision: number) => void

function Host() {
  const [data, setState] = useState(() => loadProfileData("a"))
  const [saved, setSaved] = useState(data)
  const setData = useCallback((d: any) => setState(d), [])
  // Igual que App: guarda con una pausa y solo entonces se puede subir.
  useEffect(() => {
    if (saved === data) return
    const t = setTimeout(() => { saveProfileData("a", data); setSaved(data) }, 400)
    return () => clearTimeout(t)
  }, [data, saved])
  cloud = useCloud({ activeId: "a", data, setData, notify: noop, openAsNewProfile: () => "n", switchProfile: noop, forgetProfiles: noop,
    supportedSections: supported, profiles, adoptMerged: noop, persisted: saved === data })
  const t = useTableta({ activeId: "a", data, setData, persisted: saved === data, enabled: true, cloud })
  current = data
  markTime = t.markTime
  return null
}
// Por tramos: dentro de un mismo `act` React no vuelve a pintar entre temporizadores.
async function wait(ms: number) {
  for (let left = ms; left > 0; left -= 250) await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(250, left)) })
}
async function open() {
  root = createRoot(document.createElement("div"))
  await act(async () => { root.render(createElement(Host)) })
  await wait(10)
}
const times = () => current.timeEntries.map((e) => [e.employeeId, e.entryTime, e.exitTime]).sort()
const sent = () => vi.mocked(api.saveSection).mock.calls.map((c) => (c[2] as any).timeEntries.map((e: any) => `${e.employeeId} ${e.entryTime}`).sort())

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  vi.clearAllMocks()
  localStorage.clear()
  readStored("planilla_data_a")
  saveProfileData("a", base)
  readLinks(); writeLinks({ a: { companyId: "ca", revision: 10, dirty: false } })
  saveTableta("a", { ...NO_TABLETA, on: true, exitPin: "0".repeat(64) })
  vi.mocked(api.getSession).mockResolvedValue({ user: { email: "tableta@example.invalid" } } as any)
  vi.mocked(api.listCompanies).mockResolvedValue([company])
  vi.mocked(api.fetchRevision).mockResolvedValue(10)
  vi.mocked(api.saveSection).mockResolvedValue({ ok: true, revision: 11 })
  vi.mocked(api.subscribeCompany).mockImplementation((_, cb) => { notifyRemote = cb; return noop })
})
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers() })

describe("tableta sincronizada", () => {
  it("la marca sube sola y deja de estar pendiente", async () => {
    await open()
    await act(async () => { expect(markTime(mark("a", "entrada", "08:00"))).toBe(true) })
    expect(loadTableta("a").pending).toHaveLength(1)
    await wait(3000)
    expect(sent()).toEqual([["a 08:00"]])
    expect(loadTableta("a").pending).toHaveLength(0)
    expect(cloud.status).toBe("synced")
  })
  it("si otra persona guardó a la vez, quedan las dos cosas sin preguntar", async () => {
    vi.mocked(api.saveSection).mockResolvedValueOnce({ ok: false, conflict: true })
    vi.mocked(api.fetchSection).mockResolvedValue(part([entry("b", "07:30")], 11))
    await open()
    await act(async () => { markTime(mark("a", "entrada", "08:00")) })
    await wait(6000)
    expect(cloud.conflict).toBeNull()
    expect(times()).toEqual([["a", "08:00", ""], ["b", "07:30", ""]])
    expect(sent().at(-1)).toEqual(["a 08:00", "b 07:30"])
    expect(vi.mocked(api.saveSection).mock.calls.at(-1)![3]).toBe(11)
    expect(loadTableta("a").pending).toHaveLength(0)
  })
  it("si falla la conexión, la conserva y reintenta sin que nadie toque nada", async () => {
    vi.mocked(api.saveSection).mockRejectedValueOnce(new Error("sin red"))
    await open()
    await act(async () => { markTime(mark("a", "entrada", "08:00")) })
    await wait(3000)
    expect(cloud.status).toBe("error")
    expect(loadTableta("a").pending).toHaveLength(1)
    await wait(65_000)
    expect(cloud.status).toBe("synced")
    expect(api.saveSection).toHaveBeenCalledTimes(2)
    expect(loadTableta("a").pending).toHaveLength(0)
  })
  it("si se cerró antes de guardar, la recupera al abrir", async () => {
    saveTableta("a", { ...loadTableta("a"), pending: [mark("a", "entrada", "08:00")] })
    await open()
    await wait(3000)
    expect(times()).toEqual([["a", "08:00", ""]])
    expect(sent()).toEqual([["a 08:00"]])
  })
  it("no revive una marca ya subida que el encargado borró", async () => {
    await open()
    await act(async () => { markTime(mark("a", "entrada", "08:00")) })
    await wait(3000)
    vi.mocked(api.fetchSection).mockResolvedValue(part([], 12))
    await act(async () => notifyRemote(12))
    await wait(3000)
    expect(times()).toEqual([])
    await act(async () => { markTime(mark("b", "entrada", "09:00")) })
    await wait(3000)
    expect(times()).toEqual([["b", "09:00", ""]])
  })
})
