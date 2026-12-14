/**
 * Horas escritas a mano en el registro. Se aceptan las formas rápidas que
 * usa la gente al marcar —"21", "2130", "21:30", "9.30", "9pm", "930 a. m."—
 * y se guardan siempre como "HH:MM" de 24 h, que es lo que espera el resto de
 * la app.
 */

export type Meridiem = "AM" | "PM"

const pad = (n: number) => String(n).padStart(2, "0")

/** "21:30" → "PM". Vacío si no hay hora. */
export function meridiemOf(value: string): Meridiem | "" {
  if (!value) return ""
  return Number(value.slice(0, 2)) < 12 ? "AM" : "PM"
}

/** "21:30" → "09:30": la parte numérica que se ve junto a la marca AM/PM. */
export function format12h(value: string): string {
  if (!value) return ""
  const h = Number(value.slice(0, 2))
  return `${pad(h % 12 === 0 ? 12 : h % 12)}${value.slice(2, 5)}`
}

/** Pasa la hora a la otra mitad del día: "04:00" ↔ "16:00". */
export function flipMeridiem(value: string): string {
  if (!value) return value
  const h = Number(value.slice(0, 2))
  return pad((h + 12) % 24) + value.slice(2)
}

/**
 * Interpreta lo escrito. Devuelve "HH:MM" de 24 h, "" si se dejó vacío a
 * propósito, o null si no se entiende.
 *
 * Una hora de 13 a 23, o 0, ya dice de qué mitad del día es. Una de 1 a 12
 * sin "am"/"pm" conserva la mitad del día que tenía el campo (`keep`): así,
 * corregir "07:30 PM" a "8" deja "08:00 PM" y no salta a la mañana. Sin
 * referencia, 1–11 es de mañana y 12 es mediodía.
 */
export function parseTimeText(text: string, keep?: Meridiem | ""): string | null {
  const raw = text.trim().toLowerCase()
  if (raw === "") return ""

  const suffix = raw.match(/\s*([ap])\.?\s*m?\.?\s*$/)
  const meridiem: Meridiem | null = suffix ? (suffix[1] === "a" ? "AM" : "PM") : null
  const body = suffix ? raw.slice(0, suffix.index).trim() : raw
  if (!/^\d{1,2}([:.,h]\d{0,2})?$|^\d{3,4}$/.test(body)) return null

  let hour: number
  let minute: number
  const parts = body.split(/[:.,h]/)
  if (parts.length === 2) {
    hour = Number(parts[0])
    minute = parts[1] === "" ? 0 : Number(parts[1].padEnd(2, "0"))
  } else if (body.length <= 2) {
    hour = Number(body)
    minute = 0
  } else {
    hour = Number(body.slice(0, -2))
    minute = Number(body.slice(-2))
  }
  if (minute > 59) return null

  if (meridiem) {
    if (hour < 1 || hour > 12) return null
    hour = (hour % 12) + (meridiem === "PM" ? 12 : 0)
  } else {
    if (hour > 23) return null
    if (hour >= 1 && hour <= 12 && keep) {
      hour = (hour % 12) + (keep === "PM" ? 12 : 0)
    }
  }
  return `${pad(hour)}:${pad(minute)}`
}
