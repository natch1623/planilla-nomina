import { describe, expect, it } from "vitest"
import type { AppData } from "../types"
import { defaultWeeklySchedule, normalizeData } from "../store"
import { calcWorkedHours } from "./calculations"
import { periodStatus } from "./periodStatus"
import { EXIT, NO_TABLETA, applyMark, applyMarks, checkTabletaPin, clock, markState, parseTableta, pinHash, tabletaPeople } from "./tableta"
import type { Mark } from "./tableta"

// Lunes 14 de septiembre de 2026.
const DAY = "2026-09-14"
function company(entries: object[] = [], extra: object = {}, more: object = {}): AppData {
  return normalizeData({
    employees: [{ id: "a", name: "Ana", paymentType: "hourly", hourlyRate: 5, active: true, schedule: defaultWeeklySchedule(), ...extra }],
    timeEntries: entries.map((e, i) => ({ id: `t${i}`, employeeId: "a", dayType: "trabajo", lunchBreak: true, lunchDuration: 60, ...e })),
    ...more,
  })
}
const state = (d: AppData, time: string, date = DAY) => markState(d, d.employees[0], date, time)
const mark = (kind: Mark["kind"], time: string, date = DAY): Mark => ({ employeeId: "a", kind, time, date })

describe("tableta: qué se puede marcar", () => {
  it("entrada, luego salida y luego nada", () => {
    let d = company()
    expect(state(d, "08:02").options).toEqual([{ kind: "entrada", date: DAY }])
    d = applyMark(d, mark("entrada", "08:02"))
    expect(state(d, "08:02").message).toContain("ya está anotada")
    expect(state(d, "17:05").options).toEqual([{ kind: "salida", date: DAY, since: "08:02" }])
    d = applyMark(d, mark("salida", "17:05"))
    expect(d.timeEntries).toHaveLength(1)
    expect(d.timeEntries[0]).toMatchObject({ entryTime: "08:02", exitTime: "17:05", dayType: "trabajo", overtimeRate: 1 })
    expect(calcWorkedHours(d.timeEntries[0]).invalid).toBe(false)
    expect(state(d, "18:00").message).toContain("ya están anotadas")
  })
  it("el turno nocturno cierra el día en que empezó", () => {
    const d = company([{ date: "2026-09-13", entryTime: "22:00", exitTime: "" }])
    expect(state(d, "06:00").options).toEqual([
      { kind: "salida", date: "2026-09-13", since: "22:00", overnight: true },
      { kind: "entrada", date: DAY },
    ])
    const done = applyMark(d, mark("salida", "06:00", "2026-09-13"))
    expect(calcWorkedHours(done.timeEntries[0])).toMatchObject({ total: 7, crossesMidnight: true })
    expect(state(done, "22:00").options).toEqual([{ kind: "entrada", date: DAY }])
  })
  it("una salida olvidada ayer no se confunde con un turno de 24 horas", () => {
    const d = company([{ date: "2026-09-13", entryTime: "08:00", exitTime: "" }])
    expect(state(d, "08:00").options).toEqual([{ kind: "entrada", date: DAY }])
  })
  it("respeta vacaciones, días a medias y quincenas cerradas", () => {
    expect(state(company([{ date: DAY, dayType: "vacaciones" }]), "08:00").message).toContain("Vacaciones")
    expect(state(company([{ date: DAY, entryTime: "", exitTime: "17:00" }]), "08:00").message).toContain("a medias")
    const closed = { ...company(), closedPeriods: [{ key: "2026-09-1" }] } as unknown as AppData
    expect(state(closed, "08:00").message).toContain("cerrada")
    expect(applyMark(closed, mark("entrada", "08:00"))).toBe(closed)
  })
  it("en un feriado queda como feriado trabajado", () => {
    const d = applyMark(company([], { category: "empleado" }), mark("entrada", "08:00", "2026-12-25"))
    expect(d.timeEntries[0]).toMatchObject({ dayType: "feriado", entryTime: "08:00" })
  })
  it("quien cobra por día marca una vez y el día se paga", () => {
    const d = company([], { paymentType: "daily", dailyRate: 40 })
    expect(state(d, "07:50").options).toEqual([{ kind: "dia", date: DAY }])
    const done = applyMark(d, mark("dia", "07:50"))
    expect(calcWorkedHours(done.timeEntries[0]).total).toBeGreaterThan(0)
    expect(state(done, "17:00").message).toContain("ya está anotado")
  })
})

describe("tableta: volver a aplicar marcas", () => {
  it("repetirlas no cambia nada y no pisa lo corregido", () => {
    const marks = [mark("entrada", "08:00"), mark("salida", "17:00")]
    const d = applyMarks(company(), marks)
    expect(applyMarks(d, marks)).toBe(d)
    const fixed = company([{ date: DAY, entryTime: "07:30", exitTime: "" }])
    expect(applyMarks(fixed, marks).timeEntries[0]).toMatchObject({ entryTime: "07:30", exitTime: "17:00" })
  })
  it("una salida sin su entrada se conserva para completar", () => {
    expect(applyMark(company(), mark("salida", "17:00")).timeEntries[0]).toMatchObject({ entryTime: "", exitTime: "17:00" })
  })
  it("ignora a quien ya no está", () => {
    const d = company()
    expect(applyMark(d, { ...mark("entrada", "08:00"), employeeId: "z" })).toBe(d)
  })
})

describe("tableta: PIN y este equipo", () => {
  it("acepta el correcto y pausa solo a quien falla", async () => {
    let t = { ...NO_TABLETA, pins: { a: await pinHash("a", "1234"), b: await pinHash("b", "1234") }, exitPin: await pinHash(EXIT, "9876") }
    expect(t.pins.a).not.toBe(t.pins.b)
    for (let i = 0; i < 5; i++) t = { ...t, tries: { ...t.tries, a: (await checkTabletaPin(t, "a", "0000", 1000)).tries } }
    expect(await checkTabletaPin(t, "a", "1234", 1000)).toMatchObject({ ok: false })
    expect(await checkTabletaPin(t, "b", "1234", 1000)).toMatchObject({ ok: true })
    expect(await checkTabletaPin(t, "a", "1234", 32_000)).toMatchObject({ ok: true })
    expect(await checkTabletaPin(t, EXIT, "9876", 1000)).toMatchObject({ ok: true })
    expect(await checkTabletaPin(t, "nadie", "1234", 1000)).toMatchObject({ ok: false })
  })
  it("lee lo guardado y descarta lo dañado", async () => {
    const exitPin = await pinHash(EXIT, "9876")
    expect(parseTableta("{")).toEqual(NO_TABLETA)
    expect(parseTableta(JSON.stringify({ on: true })).on).toBe(false)
    expect(parseTableta(JSON.stringify({ on: true, exitPin, pins: { a: "x" }, pending: [mark("entrada", "08:00"), { kind: "otro" }] })))
      .toEqual({ on: true, exitPin, pins: {}, tries: {}, pending: [mark("entrada", "08:00")] })
  })
  it("solo aparece quien tiene PIN y trabaja hoy", () => {
    const t = { ...NO_TABLETA, pins: { a: "x" } }
    expect(tabletaPeople(company(), t, DAY)).toHaveLength(1)
    expect(tabletaPeople(company([], { endDate: "2026-09-10" }), t, DAY)).toHaveLength(0)
    expect(tabletaPeople(company(), NO_TABLETA, DAY)).toHaveLength(0)
  })
  it("usa la hora de este equipo", () => {
    expect(clock(new Date(2026, 8, 4, 7, 5))).toEqual({ date: "2026-09-04", time: "07:05" })
  })
})

describe("tableta: avisos en Inicio", () => {
  it("no alarma por quien sigue trabajando, salvo el día del cierre", () => {
    const d = company([{ date: DAY, entryTime: "08:00", exitTime: "" }], {}, { currentPeriod: { year: 2026, month: 9, half: 1 } })
    const kinds = (today: string) => periodStatus(d, today).issues.map((i) => i.kind)
    expect(kinds(DAY)).not.toContain("incompleto")
    expect(kinds("2026-09-15")).toContain("incompleto")
    const last = company([{ date: "2026-09-15", entryTime: "08:00", exitTime: "" }], {}, { currentPeriod: { year: 2026, month: 9, half: 1 } })
    expect(periodStatus(last, "2026-09-15").issues.map((i) => i.kind)).toContain("incompleto")
  })
})
