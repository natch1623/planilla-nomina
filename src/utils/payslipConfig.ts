import type { PayslipConfig, PayslipPart } from "../types"

/** Cómo sale el comprobante de una empresa. Cambia su aspecto, nunca un monto. */
export const DEFAULT_PAYSLIP: PayslipConfig = {
  format: "hoja",
  logo: "",
  color: "#16243d",
  title: "",
  taxId: "",
  address: "",
  phone: "",
  email: "",
  hidden: [],
  signerName: "",
  signerRole: "",
  note: "",
}

export const PAYSLIP_TITLE = "Comprobante de pago"

/** Largo máximo de cada texto: lo que de verdad cabe en la hoja. */
export const PAYSLIP_LIMITS = {
  title: 40,
  taxId: 40,
  address: 90,
  phone: 30,
  email: 60,
  signerName: 45,
  signerRole: 35,
  note: 200,
} as const

export const PAYSLIP_PARTS: { id: PayslipPart; label: string }[] = [
  { id: "cedula", label: "Cédula" },
  { id: "cargo", label: "Cargo" },
  { id: "categoria", label: "Categoría" },
  { id: "tarifa", label: "Tarifa o salario" },
  { id: "ingreso", label: "Fecha de ingreso" },
  { id: "dias", label: "Días trabajados" },
  { id: "asistencia", label: "Asistencia día por día" },
  { id: "firmas", label: "Espacio para firmas" },
]

/**
 * El logo viaja dentro de los datos de la empresa, que comparten unos 5 MB con
 * la planilla: se guarda reducido y nunca pasa de aquí.
 */
export const MAX_LOGO_CHARS = 120_000
const LOGO_RE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/

export function isLogo(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_LOGO_CHARS && LOGO_RE.test(value)
}

export function normalizePayslip(raw: any): PayslipConfig {
  const text = (key: keyof typeof PAYSLIP_LIMITS) =>
    typeof raw?.[key] === "string" ? raw[key].slice(0, PAYSLIP_LIMITS[key]) : ""
  return {
    format: raw?.format === "cuartos" ? "cuartos" : "hoja",
    logo: isLogo(raw?.logo) ? raw.logo : "",
    color: /^#[0-9a-f]{6}$/i.test(raw?.color) ? raw.color.toLowerCase() : DEFAULT_PAYSLIP.color,
    title: text("title"),
    taxId: text("taxId"),
    address: text("address"),
    phone: text("phone"),
    email: text("email"),
    hidden: Array.isArray(raw?.hidden)
      ? PAYSLIP_PARTS.map((p) => p.id).filter((id) => raw.hidden.includes(id))
      : [],
    signerName: text("signerName"),
    signerRole: text("signerRole"),
    note: text("note"),
  }
}

export type Rgb = [number, number, number]

export function hexToRgb(hex: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb
}

/** Blanco o azul oscuro, el que mejor se lea sobre ese color. */
export function inkOn(hex: string): Rgb {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return light > 0.22 ? [22, 36, 61] : [255, 255, 255]
}

/** Renglones de la empresa que van bajo su nombre; vacío si no hay ninguno. */
export function companyLines(c: PayslipConfig): string[] {
  const clean = (s: string) => s.trim().replace(/\s+/g, " ")
  return [
    clean(c.taxId) && `RUC ${clean(c.taxId).replace(/^ruc[\s:.]*/i, "")}`,
    clean(c.address),
    [clean(c.phone), clean(c.email)].filter(Boolean).join(" · "),
  ].filter(Boolean)
}
