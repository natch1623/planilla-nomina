import type jsPDF from "jspdf"

/** Achica la letra hasta que el texto quepa; si ni así, lo corta con puntos. */
export function fitText(doc: jsPDF, text: string, size: number, min: number, width: number): string {
  for (let s = size; s >= min; s -= 0.5) {
    doc.setFontSize(s)
    if (doc.getTextWidth(text) <= width) return text
  }
  let cut = text
  while (cut && doc.getTextWidth(`${cut}...`) > width) cut = cut.slice(0, -1)
  return `${cut.trimEnd()}...`
}
