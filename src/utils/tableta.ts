import type { AppData, Employee, TimeEntry } from "../types"
import { periodKeyForDate } from "../store"
import { DAY_TYPE_META, usesSchedule } from "./calculations"
import { hashPin } from "./costs"
import { addDays } from "./dates"
import { worksOn } from "./employment"
import { holidayFor } from "./holidays"
import { LONG_SHIFT_HOURS } from "./periodStatus"
import { employeeOn } from "./salary"
import { usualHours } from "./schedule"
import { NO_TRIES, afterFail, waitSeconds } from "./pinGuard"
import type { PinTries } from "./pinGuard"

/**
 * Tableta para marcar entrada y salida.
 *
 * Los PIN y el modo viven solo en este equipo, no en `AppData`: la nube no le
 * manda a una cuenta de asistencia nada de la ficha que no esté en su lista, y
 * así no hace falta cambiar el servidor. Lo que sí viaja son las horas, en el
 * mismo registro diario de siempre.
 */

export type MarkKind =
  | "entrada"
  | "salida"
  /** Quien cobra por día marca una sola vez: se anota el día con sus horas habituales. */
  | "dia"

export interface Mark {
  employeeId: string
  /** Día al que pertenece; la salida de un turno nocturno va en el día en que entró. */
  date: string
  time: string
  kind: MarkKind
}

export interface MarkOption {
  kind: MarkKind
  date: string
  /** Entrada que esta salida completa. */
  since?: string
  overnight?: boolean
}

export type MarkState = { options: MarkOption[]; message?: undefined } | { options: []; message: string }

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

const isClosed = (data: AppData, date: string) =>
  data.closedPeriods.some((c) => c.key === periodKeyForDate(date))

const entryOn = (data: AppData, employeeId: string, date: string) =>
  data.timeEntries.find((e) => e.employeeId === employeeId && e.date === date)

/** Fecha y hora de este equipo. */
export function clock(now: Date): { date: string; time: string } {
  const two = (n: number) => String(n).padStart(2, "0")
  return {
    date: `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`,
    time: `${two(now.getHours())}:${two(now.getMinutes())}`,
  }
}

/** Qué puede marcar alguien ahora; la primera opción es la que se propone. */
export function markState(data: AppData, employee: Employee, date: string, time: string): MarkState {
  const no = (message: string): MarkState => ({ options: [], message })
  const today = entryOn(data, employee.id, date)
  const closed = isClosed(data, date)

  if (employeeOn(employee, date).paymentType === "daily") {
    if (today && !usesSchedule(today.dayType)) return no(`Hoy tienes anotado: ${DAY_TYPE_META[today.dayType].label}. Habla con tu encargado.`)
    if (today?.entryTime && today.exitTime) return no("Tu día de hoy ya está anotado.")
    if (closed) return no("Esta quincena ya está cerrada. Habla con tu encargado.")
    if (today?.entryTime || today?.exitTime) return no("El día de hoy tiene horas a medias. Habla con tu encargado.")
    return { options: [{ kind: "dia", date }] }
  }

  if (today?.entryTime && !today.exitTime && usesSchedule(today.dayType)) {
    if (closed) return no("Esta quincena ya está cerrada. Habla con tu encargado.")
    if (minutes(time) <= minutes(today.entryTime)) return no("Tu entrada ya está anotada.")
    return { options: [{ kind: "salida", date, since: today.entryTime }] }
  }

  const options: MarkOption[] = []
  // Turno nocturno: entró ayer y todavía no ha marcado la salida.
  const before = addDays(date, -1)
  const open = entryOn(data, employee.id, before)
  if (
    open?.entryTime && !open.exitTime && usesSchedule(open.dayType) && !isClosed(data, before) &&
    24 * 60 - minutes(open.entryTime) + minutes(time) <= LONG_SHIFT_HOURS * 60
  ) {
    options.push({ kind: "salida", date: before, since: open.entryTime, overnight: true })
  }
  if (!closed && (!today || (usesSchedule(today.dayType) && !today.entryTime && !today.exitTime))) {
    options.push({ kind: "entrada", date })
  }
  if (options.length > 0) return { options }
  if (closed) return no("Esta quincena ya está cerrada. Habla con tu encargado.")
  if (today && !usesSchedule(today.dayType)) return no(`Hoy tienes anotado: ${DAY_TYPE_META[today.dayType].label}. Habla con tu encargado.`)
  if (today?.entryTime && today.exitTime) return no("Tu entrada y tu salida de hoy ya están anotadas. Si hay un error, habla con tu encargado.")
  return no("El día de hoy tiene horas a medias. Habla con tu encargado.")
}

/**
 * Anota una marca. Nunca pisa una hora que ya esté escrita ni toca una
 * quincena cerrada, así que repetirla no cambia nada: devuelve los mismos datos.
 */
export function applyMark(data: AppData, mark: Mark): AppData {
  const employee = data.employees.find((e) => e.id === mark.employeeId)
  if (!employee || isClosed(data, mark.date)) return data
  const existing = entryOn(data, mark.employeeId, mark.date)
  if (existing && !usesSchedule(existing.dayType)) return data
  const put = (patch: Partial<TimeEntry>) => ({
    ...data,
    timeEntries: data.timeEntries.map((e) => (e === existing ? { ...e, ...patch } : e)),
  })

  if (existing && (mark.kind === "salida" ? existing.exitTime : existing.entryTime || existing.exitTime)) return data

  const key = periodKeyForDate(mark.date)
  const template = data.timeEntries
    .filter((e) => e.employeeId === mark.employeeId && e.date < mark.date && usesSchedule(e.dayType) && periodKeyForDate(e.date) === key)
    .reduce<TimeEntry | null>((last, e) => (last && last.date > e.date ? last : e), null)
  const usual = usualHours(employee, mark.date, template)
  const hours =
    mark.kind === "dia" ? usual
      : mark.kind === "entrada" ? { ...usual, entryTime: mark.time, exitTime: "" }
        : { ...usual, entryTime: "", exitTime: mark.time }
  if (existing) return put(mark.kind === "salida" ? { exitTime: mark.time } : hours)
  return {
    ...data,
    timeEntries: [
      ...data.timeEntries,
      {
        id: crypto.randomUUID(),
        employeeId: mark.employeeId,
        date: mark.date,
        dayType: holidayFor(employee, mark.date) ? "feriado" : "trabajo",
        ...hours,
        overtimeRate: template?.overtimeRate ?? 1,
        notes: "",
        attachments: [],
      },
    ],
  }
}

export const applyMarks = (data: AppData, marks: Mark[]): AppData => marks.reduce(applyMark, data)

/* ------------------------------------------------------- Este equipo */

export interface Tableta {
  /** La pantalla de marcar está puesta; se mantiene al recargar. */
  on: boolean
  /** Huella del PIN de cada persona, por id. */
  pins: Record<string, string>
  /** Huella del PIN con que se sale de la pantalla. */
  exitPin: string
  tries: Record<string, PinTries>
  /** Marcas que todavía no están confirmadas en la nube (o en este equipo). */
  pending: Mark[]
}

export const NO_TABLETA: Tableta = { on: false, pins: {}, exitPin: "", tries: {}, pending: [] }

/** Clave del PIN de salida entre los intentos. */
export const EXIT = "salida"

const storageKey = (companyId: string) => `planilla_tableta_${companyId}`

export function parseTableta(raw: string | null): Tableta {
  try {
    const v = JSON.parse(raw ?? "null")
    if (!v || typeof v !== "object") return NO_TABLETA
    const hash = (x: unknown) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x)
    const pins = Object.fromEntries(Object.entries(v.pins ?? {}).filter(([, p]) => hash(p))) as Record<string, string>
    const exitPin = hash(v.exitPin) ? v.exitPin : ""
    const tries = Object.fromEntries(
      Object.entries<any>(v.tries ?? {}).filter(([, t]) => Number.isSafeInteger(t?.fails) && Number.isFinite(t?.until)),
    ) as Record<string, PinTries>
    const pending = (Array.isArray(v.pending) ? v.pending : []).filter(
      (m: any) =>
        typeof m?.employeeId === "string" && /^\d{4}-\d{2}-\d{2}$/.test(m.date) && /^\d{2}:\d{2}$/.test(m.time) &&
        ["entrada", "salida", "dia"].includes(m.kind),
    )
    // Sin PIN de salida nadie podría quitar la pantalla.
    return { on: v.on === true && exitPin !== "", pins, exitPin, tries, pending }
  } catch {
    return NO_TABLETA
  }
}

export function loadTableta(companyId: string): Tableta {
  try {
    return parseTableta(localStorage.getItem(storageKey(companyId)))
  } catch {
    return NO_TABLETA
  }
}

export function saveTableta(companyId: string, value: Tableta): boolean {
  try {
    localStorage.setItem(storageKey(companyId), JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

/** El id va dentro de la huella: dos personas con el mismo PIN no se notan. */
export const pinHash = (owner: string, pin: string) => hashPin(`${owner}:${pin}`)

/** Comprueba un PIN. Cada persona tiene su propia pausa: los errores de una no frenan a las demás. */
export async function checkTabletaPin(
  value: Tableta,
  owner: string,
  pin: string,
  now: number,
): Promise<{ ok: boolean; tries: PinTries; message: string }> {
  const tries = value.tries[owner] ?? NO_TRIES
  const wait = waitSeconds(tries, now)
  if (wait > 0) return { ok: false, tries, message: `Demasiados intentos. Espera ${wait} segundos.` }
  const expected = owner === EXIT ? value.exitPin : value.pins[owner]
  if (expected && (await pinHash(owner, pin)) === expected) return { ok: true, tries: NO_TRIES, message: "" }
  const next = afterFail(tries, now)
  const pause = waitSeconds(next, now)
  return { ok: false, tries: next, message: pause > 0 ? `PIN incorrecto. Espera ${pause} segundos.` : "PIN incorrecto. Intenta otra vez." }
}

/** Quién puede marcar hoy en esta tableta. */
export function tabletaPeople(data: AppData, value: Tableta, date: string): Employee[] {
  return data.employees
    .filter((e) => value.pins[e.id] && e.active && worksOn(e, date))
    .sort((a, b) => a.name.localeCompare(b.name, "es"))
}
