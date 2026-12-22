/**
 * Gustos de quien usa este equipo: color, tamaño de letra y pantalla inicial.
 *
 * Van en su propia clave y no en `AppData`: no son datos de la empresa, no
 * viajan a la nube y, si se dañan, se vuelve a los valores de fábrica sin
 * tocar la planilla.
 */

export const ACCENTS = [
  { id: "azul", label: "Azul", swatch: "#2f6fd0" },
  { id: "turquesa", label: "Turquesa", swatch: "#0f766e" },
  { id: "verde", label: "Verde", swatch: "#166f36" },
  { id: "morado", label: "Morado", swatch: "#6d3bd1" },
  { id: "vino", label: "Vino", swatch: "#b01750" },
  { id: "terracota", label: "Terracota", swatch: "#a8420f" },
  { id: "grafito", label: "Grafito", swatch: "#475569" },
] as const

export type AccentId = (typeof ACCENTS)[number]["id"]

export const TEXT_SIZES = [
  { value: "normal", label: "Normal" },
  { value: "grande", label: "Grande" },
  { value: "mayor", label: "Muy grande" },
] as const

export type TextSize = (typeof TEXT_SIZES)[number]["value"]

export interface Prefs {
  /** Color por empresa: ayuda a no confundir en cuál se está trabajando. */
  accents: Record<string, AccentId>
  textSize: TextSize
  startTab: string
  /** Empresas donde ya se cerró la guía de primeros pasos. */
  guideDone: string[]
}

export const DEFAULT_PREFS: Prefs = {
  accents: {},
  textSize: "normal",
  startTab: "dashboard",
  guideDone: [],
}

const KEY = "planilla_prefs"

export function parsePrefs(raw: string | null): Prefs {
  try {
    const value = JSON.parse(raw ?? "null")
    if (!value || typeof value !== "object") return DEFAULT_PREFS
    const accents: Record<string, AccentId> = {}
    for (const [id, accent] of Object.entries(value.accents ?? {})) {
      const known = ACCENTS.find((a) => a.id === accent)
      if (known) accents[id] = known.id
    }
    return {
      accents,
      textSize: TEXT_SIZES.find((t) => t.value === value.textSize)?.value ?? "normal",
      startTab: typeof value.startTab === "string" ? value.startTab : "dashboard",
      guideDone: Array.isArray(value.guideDone)
        ? value.guideDone.filter((x: unknown) => typeof x === "string")
        : [],
    }
  } catch {
    return DEFAULT_PREFS
  }
}

export function loadPrefs(): Prefs {
  try {
    return parsePrefs(localStorage.getItem(KEY))
  } catch {
    return DEFAULT_PREFS
  }
}

export function savePrefs(prefs: Prefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs))
  } catch {
    // Perder un color no merece interrumpir a nadie: dura hasta recargar.
  }
}
