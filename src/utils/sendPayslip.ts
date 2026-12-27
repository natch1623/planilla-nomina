import type { PayPeriod } from "../types"
import { periodLabel } from "../store"

/**
 * Enviar el comprobante. Ni WhatsApp ni el correo dejan que una página adjunte
 * un archivo por su cuenta: donde el equipo permite compartir archivos se abre
 * su menú con el PDF; si no, se descarga y se abre el chat o el correo con el
 * texto listo. Quien envía siempre es la persona.
 *
 * El texto no lleva montos ni cédula: viaja en la dirección que se abre.
 */

/** Número para WhatsApp, solo dígitos y con país. Ocho dígitos se toman como celular de Panamá. */
export function whatsappNumber(text: string): string | null {
  const international = /^\s*(\+|00)/.test(text)
  const digits = text.replace(/\D/g, "").replace(/^00/, "")
  if (!international) {
    if (/^6\d{7}$/.test(digits)) return `507${digits}`
    return /^5076\d{7}$/.test(digits) ? digits : null
  }
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null
}

export function isEmail(text: string): boolean {
  return /^[^\s@,;?&]+@[^\s@,;?&]+\.[^\s@,;?&]+$/.test(text.trim())
}

export function payslipMessage(name: string, period: PayPeriod, companyName: string): { subject: string; body: string } {
  const label = periodLabel(period)
  const first = name.trim().split(/\s+/)[0]
  const company = companyName.trim()
  return {
    subject: `Comprobante de pago · ${label}`,
    body: `Hola${first ? ` ${first}` : ""}, te comparto tu comprobante de pago de la ${label}${company ? ` (${company})` : ""}.`,
  }
}

export function whatsappLink(number: string, body: string): string {
  return `https://wa.me/${number}?text=${encodeURIComponent(body)}`
}

export function mailLink(email: string, subject: string, body: string): string {
  const to = encodeURIComponent(email.trim()).replace(/%40/g, "@")
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}

/** ¿Este equipo puede compartir archivos con otras aplicaciones? */
export function canShareFile(file: File): boolean {
  try {
    return typeof navigator.share === "function" && !!navigator.canShare?.({ files: [file] })
  } catch {
    return false
  }
}
