import type { Employee, TimeEntry } from "../types"
import { addDays, weekdayIndex } from "./dates"
import { worksOn } from "./employment"
import { modalityAt } from "./modality"
import { scheduleForDate } from "./schedule"

/**
 * Feriados nacionales de Panamá: los días de descanso obligatorio del artículo
 * 46 del Código de Trabajo y sus reformas. Si uno cae domingo, también es de
 * descanso el lunes siguiente (art. 47).
 *
 * No incluye asuetos del Gobierno, puentes ni fiestas de cada distrito: esos
 * se marcan a mano como cualquier otro feriado.
 */
const FIXED: [monthDay: string, name: string, since?: number][] = [
  ["01-01", "Año Nuevo"],
  ["01-09", "Día de los Mártires"],
  ["05-01", "Día del Trabajador"],
  ["11-03", "Separación de Colombia"],
  ["11-05", "Consolidación de la separación en Colón"],
  ["11-10", "Grito de La Villa de Los Santos"],
  ["11-28", "Independencia de España"],
  ["12-08", "Día de las Madres"],
  ["12-20", "Duelo Nacional", 2022],
  ["12-25", "Navidad"],
]

/** Domingo de Pascua (calendario gregoriano): de él salen Carnaval y Viernes Santo. */
function easter(year: number): string {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const n = h + l - 7 * m + 114
  return `${year}-${String(Math.floor(n / 31)).padStart(2, "0")}-${String((n % 31) + 1).padStart(2, "0")}`
}

const cache = new Map<number, Map<string, string>>()

/** Fecha → nombre de cada feriado nacional del año. */
export function holidaysOf(year: number): Map<string, string> {
  const known = cache.get(year)
  if (known) return known
  const sunday = easter(year)
  const base: [string, string][] = [
    ...FIXED.filter(([, , since]) => !since || year >= since).map(([md, name]): [string, string] => [`${year}-${md}`, name]),
    [addDays(sunday, -47), "Martes de Carnaval"],
    [addDays(sunday, -2), "Viernes Santo"],
  ]
  // Toma de posesión presidencial: cada cinco años.
  if (year % 5 === 4) base.push([`${year}-07-01`, "Toma de posesión presidencial"])
  const days = new Map(base)
  for (const [date, name] of base) {
    if (weekdayIndex(date) === 0) days.set(addDays(date, 1), `${name} (cayó domingo)`)
  }
  cache.set(year, days)
  return days
}

export function holidayName(date: string): string | null {
  return holidaysOf(Number(date.slice(0, 4))).get(date) ?? null
}

/** El feriado que le toca a alguien ese día; por servicios profesionales no aplica. */
export function holidayFor(employee: Employee, date: string): string | null {
  const name = holidayName(date)
  if (!name) return null
  const { category } = employee.modalityHistory?.length ? modalityAt(employee, date) : employee
  return category === "empleado" ? name : null
}

/** Un feriado sin horas es un feriado no trabajado, no un olvido. */
export function restedHoliday(entry: Pick<TimeEntry, "dayType" | "entryTime" | "exitTime">): boolean {
  return entry.dayType === "feriado" && !entry.entryTime && !entry.exitTime
}

/**
 * A quién le tocaba trabajar un feriado y no tiene nada anotado ese día. A un
 * salario fijo sin control de horas no le hace falta: ya lo cobra.
 */
export function unmarkedHolidays(
  employees: Employee[],
  entries: TimeEntry[],
  dates: string[],
): { employee: Employee; date: string; name: string }[] {
  const holidays = dates.filter(holidayName)
  if (holidays.length === 0) return []
  const taken = new Set(entries.map((e) => `${e.employeeId}|${e.date}`))
  return holidays.flatMap((date) =>
    employees.flatMap((employee) => {
      const name = holidayFor(employee, date)
      const counts = employee.paymentType !== "fixed" || employee.trackHours
      return name && counts && worksOn(employee, date) && scheduleForDate(employee, date) && !taken.has(`${employee.id}|${date}`)
        ? [{ employee, date, name }]
        : []
    }),
  )
}
