import type { Employee, TimeEntry } from "../types"
import { calcWorkedHours, splitHours } from "./calculations"
import type { PayrollRules } from "./calculations"
import { addDays, weekdayIndex } from "./dates"
import { modalityAt } from "./modality"

/**
 * Horas extra y recargos según el Código de Trabajo de Panamá.
 *
 * - Art. 30: el período diurno va de 6 a. m. a 6 p. m. Con más de tres horas de
 *   noche la jornada es nocturna; con menos, mixta.
 * - Art. 31: jornada máxima de 8 h diurna, 7½ mixta y 7 nocturna.
 * - Art. 33: extra al 25 % de día; 50 % de noche o si alarga una mixta que
 *   empezó de día; 75 % si alarga una nocturna o una mixta que empezó de noche.
 * - Art. 36: lo que pase de 3 h al día o 9 a la semana lleva otro 75 %.
 * - Arts. 48 y 49: domingo o día libre, 50 %; el día libre de una semana de menos
 *   de seis días, 75 % si la jornada es mixta o nocturna; feriado, 150 %.
 * - Art. 50: los recargos van uno sobre otro, no sumados.
 *
 * Todo eso es salario y cotiza (Ley 51 de 2005, art. 91). Solo alcanza a quien
 * tiene contrato laboral, no a los servicios profesionales.
 */

export const LEGAL_HOLIDAY_FACTOR = 2.5
const MAX_DAILY_EXTRA = 3
const MAX_WEEKLY_EXTRA = 9
const EXCESS = 0.75

export type Shift = "diurna" | "mixta" | "nocturna"

export interface LegalDay {
  shift: Shift
  regular: number
  overtime: number
  /** Multiplicador promedio de las horas extra, sin el recargo del día. */
  rate: number
  /** Multiplicador del día: 1 normal, 1.5 domingo o libre, 2.5 feriado. */
  factor: number
}

type Rules = Pick<PayrollRules, "overtimeThreshold" | "overtimeMode">
export type LegalEmployee = Partial<Pick<Employee, "category" | "modalityHistory" | "schedule">>

/** ¿Ese día se le paga según la ley? Depende de la empresa y de su modalidad. */
export function followsLaw(employee: LegalEmployee, date: string, rules: Pick<PayrollRules, "overtimeMode">): boolean {
  return rules.overtimeMode === "legal" && modalityAt(employee as Employee, date).category === "empleado"
}

/** Minutos de noche entre dos momentos contados desde la medianoche del primer día. */
function nightMinutes(from: number, to: number): number {
  return [[0, 360], [1080, 1800], [2520, 3240]].reduce(
    (sum, [a, b]) => sum + Math.max(0, Math.min(to, b) - Math.max(from, a)),
    0,
  )
}

const minutes = (time: string) => {
  const [h, m] = time.split(":").map(Number)
  return h * 60 + m
}

function legalDay(entry: TimeEntry, employee: LegalEmployee, threshold: number, weekUsed: number): LegalDay {
  const { total } = calcWorkedHours(entry)
  const start = total > 0 ? minutes(entry.entryTime) : 0
  const lunch = entry.lunchBreak ? entry.lunchDuration : 0
  const end = start + total * 60 + lunch
  // La jornada se clasifica por su parte ordinaria, no por lo que se alargó.
  const night = nightMinutes(start, Math.min(end, start + 480 + lunch))
  const shift: Shift = total <= 0 || night === 0 ? "diurna" : night > 180 ? "nocturna" : "mixta"
  const limit = shift === "diurna" ? 8 : shift === "mixta" ? 7.5 : 7
  const { regular, overtime } = splitHours(total, Math.min(threshold, limit))

  // Horas ya multiplicadas por su recargo, en el tramo final del turno.
  const weighted = (hours: number) => {
    if (shift === "nocturna") return hours * 1.75
    if (shift === "mixta") return hours * (start < 360 || start >= 1080 ? 1.75 : 1.5)
    const dark = nightMinutes(end - hours * 60, end) / 60
    return (hours - dark) * 1.25 + dark * 1.5
  }
  const excess = Math.max(0, overtime - MAX_DAILY_EXTRA, overtime - Math.max(0, MAX_WEEKLY_EXTRA - weekUsed))
  const rate = overtime > 0 ? (weighted(overtime) + weighted(excess) * EXCESS) / overtime : 1

  let factor = 1
  const weekday = weekdayIndex(entry.date)
  const free = employee.schedule?.[weekday]?.works === false
  if (entry.dayType === "feriado") factor = LEGAL_HOLIDAY_FACTOR
  else if (weekday === 0) factor = 1.5
  else if (free) {
    const shortWeek = employee.schedule!.filter((d) => d.works).length < 6
    factor = shortWeek && shift !== "diurna" ? 1.75 : 1.5
  }
  return { shift, regular, overtime, rate, factor }
}

/**
 * Cómo se paga cada día de una persona según la ley; los días que no le aplica
 * no aparecen. La cuenta de nueve horas semanales va de lunes a domingo y solo
 * ve los registros recibidos: una semana partida entre dos quincenas cuenta
 * por separado en cada una.
 */
export function legalDays(
  entries: TimeEntry[],
  employee: LegalEmployee,
  rules: Rules,
): Map<TimeEntry, LegalDay> {
  const out = new Map<TimeEntry, LegalDay>()
  if (rules.overtimeMode !== "legal") return out
  const used = new Map<string, number>()
  for (const entry of [...entries].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!followsLaw(employee, entry.date, rules)) continue
    const monday = addDays(entry.date, -((weekdayIndex(entry.date) + 6) % 7))
    const before = used.get(monday) ?? 0
    const day = legalDay(entry, employee, rules.overtimeThreshold, before)
    used.set(monday, before + day.overtime)
    out.set(entry, day)
  }
  return out
}

/** Horas normales y extra de un solo día, con la regla que le toque a la persona. */
export function daySplit(entry: TimeEntry, employee: LegalEmployee, rules: Rules): { regular: number; overtime: number; rate: number; legal?: LegalDay } {
  const legal = legalDays([entry], employee, rules).get(entry)
  return legal
    ? { ...legal, legal }
    : { ...splitHours(calcWorkedHours(entry).total, rules.overtimeThreshold), rate: entry.overtimeRate }
}
