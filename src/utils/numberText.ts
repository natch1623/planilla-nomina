/**
 * Montos escritos a mano. El campo numérico del navegador depende de su
 * idioma: en uno en inglés, "3,50" se convertía en "350" sin avisar. Aquí se
 * acepta punto o coma y se entiende igual en cualquier equipo.
 */

/** Tope de cualquier monto: más arriba es casi seguro un dedo pegado. */
export const MAX_AMOUNT = 9_999_999.99

/**
 * Devuelve el número escrito, o `null` si no se entiende.
 *
 * Con punto y coma a la vez, el último es el decimal ("1.234,56" y
 * "1,234.56"). Una sola coma seguida de tres cifras es de miles ("1,250"),
 * que es como la aplicación muestra los montos; si no, es decimal ("3,50").
 */
export function parseNumberText(text: string): number | null {
  let raw = text.trim().replace(/^(-?)\s*(?:B\/\.|\$)\s*/i, "$1").replace(/\s+/g, "")
  if (!/^-?[\d.,]*\d[\d.,]*$/.test(raw)) return null
  const negative = raw.startsWith("-")
  if (negative) raw = raw.slice(1)

  const dot = raw.lastIndexOf(".")
  const comma = raw.lastIndexOf(",")
  let decimal = ""
  if (dot >= 0 && comma >= 0) decimal = dot > comma ? "." : ","
  else if (dot >= 0) decimal = raw.indexOf(".") === dot ? "." : ""
  else if (comma >= 0) {
    decimal = raw.indexOf(",") === comma && !/^[1-9]\d{0,2},\d{3}$/.test(raw) ? "," : ""
  }

  const cut = decimal ? raw.lastIndexOf(decimal) : raw.length
  const whole = raw.slice(0, cut)
  const fraction = raw.slice(cut + 1)
  if (/[.,]/.test(fraction)) return null
  // Los separadores de miles tienen que ir cada tres cifras: "1,2,3" es un error.
  if (/[.,]/.test(whole) && !/^\d{1,3}([.,])\d{3}(\1\d{3})*$/.test(whole)) return null

  const n = Number(`${whole.replace(/[.,]/g, "") || "0"}.${fraction || "0"}`)
  if (!Number.isFinite(n)) return null
  return negative && n !== 0 ? -n : n
}
