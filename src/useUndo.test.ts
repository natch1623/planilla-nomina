// @vitest-environment happy-dom
import { act, createElement, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { defaultData } from "./store"
import type { AppData, ClosedPeriod } from "./types"
import { useUndo } from "./useUndo"

let root: Root
let hook: ReturnType<typeof useUndo>
let data: AppData
let remote: (d: AppData) => void
let open: (id: string) => void

function Host() {
  const [state, setState] = useState<AppData>(defaultData)
  const [id, setId] = useState("a")
  data = state
  remote = setState
  open = setId
  hook = useUndo(state, setState, id)
  return null
}
const set = (patch: Partial<AppData>, ms = 2000) => act(() => {
  vi.advanceTimersByTime(ms)
  hook.edit((d) => ({ ...d, ...patch }))
})

beforeEach(() => {
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  root = createRoot(document.createElement("div"))
  act(() => root.render(createElement(Host)))
})
afterEach(() => { act(() => root.unmount()); vi.useRealTimers() })

describe("deshacer", () => {
  it("vuelve paso a paso y conserva el tema elegido", () => {
    set({ openingBalance: 1 })
    set({ openingBalance: 2 })
    act(() => remote({ ...data, theme: "dark" }))
    act(() => void hook.undo())
    expect(data.openingBalance).toBe(1)
    act(() => void hook.undo())
    expect(data).toMatchObject({ openingBalance: 0, theme: "dark" })
    expect(hook.canUndo).toBe(false)
    expect(hook.undo()).toBe(false)
  })
  it("escribir de corrido es un solo cambio", () => {
    set({ companyName: "A" })
    set({ companyName: "AC" }, 100)
    set({ companyName: "ACME" }, 100)
    act(() => void hook.undo())
    expect(data.companyName).toBe("")
  })
  it("no deshace sobre datos llegados de la nube, otra empresa ni un cierre", () => {
    set({ openingBalance: 1 })
    act(() => { vi.advanceTimersByTime(5000); remote({ ...data, openingBalance: 50 }) })
    expect(hook.canUndo).toBe(false)
    set({ openingBalance: 2 })
    act(() => open("b"))
    expect(hook.canUndo).toBe(false)
    set({ openingBalance: 3, closedPeriods: [] })
    expect(hook.canUndo).toBe(true)
    set({ closedPeriods: [{ key: "2026-12-1" } as ClosedPeriod] })
    expect(hook.canUndo).toBe(false)
  })
})
