import jsPDF from "jspdf"
import autoTable from "jspdf-autotable"
import * as XLSX from "xlsx"
import { periodLabel } from "../store"
import { fmt } from "./calculations"
import { formatDate } from "./dates"
import type { DecimoResult, DecimoRow } from "./decimo"

const NAVY: [number, number, number] = [22, 36, 61]
const MUTED: [number, number, number] = [100, 116, 139]
const LINE: [number, number, number] = [225, 231, 240]

const MONEY = '"$"#,##0.00'

const NOTE: Partial<Record<DecimoRow["periods"][number]["source"], string>> = {
  "sin-datos": "sin datos",
  "sin-derecho": "servicios profesionales",
  antes: "no había ingresado",
  despues: "ya había salido",
  futura: "por venir",
}

export function slug(text: string): string {
  return text
    .normalize("NFD")
    .replace(new RegExp("[\\u0300-\\u036f]", "g"), "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .toLowerCase()
}

function drawSlip(doc: jsPDF, result: DecimoResult, row: DecimoRow, companyName: string): void {
  const { partida } = result
  const W = doc.internal.pageSize.getWidth()
  const H = doc.internal.pageSize.getHeight()
  const M = 14

  doc.setFillColor(...NAVY)
  doc.rect(0, 0, W, 22, "F")
  doc.setTextColor(255, 255, 255)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(12)
  doc.text("DÉCIMO TERCER MES", M, 10)
  if (companyName) {
    doc.setFontSize(9.5)
    doc.text(companyName, W - M, 10, { align: "right", maxWidth: W / 2 - M })
  }
  doc.setFont("helvetica", "normal")
  doc.setFontSize(8)
  doc.text(`${partida.label} · del ${formatDate(partida.start)} al ${formatDate(partida.end)}`, M, 16.5)

  doc.setTextColor(...NAVY)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(11)
  doc.text(row.employee.name || "Sin nombre", M, 31, { maxWidth: W - M * 2 })
  doc.setFont("helvetica", "normal")
  doc.setFontSize(8)
  doc.setTextColor(...MUTED)
  doc.text(
    [
      `Cédula: ${row.employee.idNumber || "—"}`,
      `Cargo: ${row.employee.position || "—"}`,
      `Ingreso: ${row.employee.startDate ? formatDate(row.employee.startDate) : "—"}`,
    ].join("     "),
    M,
    37,
    { maxWidth: W - M * 2 },
  )

  const base = {
    theme: "grid" as const,
    headStyles: { fillColor: NAVY, textColor: 255, fontSize: 8, fontStyle: "bold" as const },
    bodyStyles: { fontSize: 8.5, textColor: NAVY, lineColor: LINE },
    columnStyles: { 1: { halign: "right" as const, cellWidth: 38 } },
    margin: { left: M, right: M },
  }

  const earned = row.periods.map((p) => [
    periodLabel(p.period) + (p.amount === 0 && NOTE[p.source] ? ` (${NOTE[p.source]})` : ""),
    `$${fmt(p.amount)}`,
  ])
  if (row.other > 0) earned.push(["Otros ingresos del período", `$${fmt(row.other)}`])
  earned.push(["Total ganado en el período", `$${fmt(row.base)}`])
  autoTable(doc, {
    ...base,
    startY: 43,
    head: [["Salarios del período", "Monto"]],
    body: earned,
    didParseCell: (d) => {
      if (d.section === "body" && d.row.index === earned.length - 1) d.cell.styles.fontStyle = "bold"
    },
  })

  autoTable(doc, {
    ...base,
    startY: (doc as any).lastAutoTable.finalY + 6,
    head: [["Cálculo", "Monto"]],
    body: [
      ["Décimo bruto (total ganado ÷ 12)", `$${fmt(row.decimo)}`],
      [`Seguro social (${row.rate}%)`, `-$${fmt(row.socialSecurity)}`],
    ],
  })

  const y = (doc as any).lastAutoTable.finalY + 6
  doc.setFillColor(...NAVY)
  doc.roundedRect(M, y, W - M * 2, 14, 2, 2, "F")
  doc.setTextColor(255, 255, 255)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(9)
  doc.text("TOTAL A PAGAR", M + 5, y + 9)
  doc.setFontSize(13)
  doc.text(`$${fmt(row.net)}`, W - M - 5, y + 9.5, { align: "right" })

  // Un comprobante con quincenas sin cerrar no es el definitivo: se dice en él.
  if (result.open.length + result.pending.length > 0) {
    doc.setFontSize(8)
    doc.setTextColor(...MUTED)
    doc.text("CÁLCULO PRELIMINAR: hay quincenas del período sin cerrar.", M, y + 20)
  }

  const signY = H - 26
  const half = (W - M * 2 - 20) / 2
  doc.setDrawColor(...MUTED)
  doc.setLineWidth(0.3)
  doc.line(M, signY, M + half, signY)
  doc.line(W - M - half, signY, W - M, signY)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(7.5)
  doc.setTextColor(...MUTED)
  doc.text("Recibí conforme — colaborador", M, signY + 4.5)
  doc.text("Autorizado por", W - M - half, signY + 4.5)
  doc.setFontSize(7)
  doc.text(`Generado el ${new Date().toLocaleDateString("es-PA")}`, W - M, H - 8, { align: "right" })
}

/** Una hoja por persona. Separado de la descarga para poder probarlo. */
export function buildDecimoDoc(result: DecimoResult, rows: DecimoRow[], companyName = ""): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", format: "letter", unit: "mm" })
  rows.forEach((row, i) => {
    if (i > 0) doc.addPage()
    drawSlip(doc, result, row, companyName)
  })
  return doc
}

export function exportDecimoPDF(result: DecimoResult, rows: DecimoRow[], companyName = ""): void {
  const who = rows.length === 1 ? `_${slug(rows[0].employee.name)}` : ""
  buildDecimoDoc(result, rows, companyName).save(`decimo${who}_${result.partida.end}.pdf`)
}

export function buildDecimoSheet(result: DecimoResult): XLSX.WorkSheet {
  const { partida, rows, totals } = result
  const head = [
    "Nombre",
    "Cédula",
    ...partida.periods.map((p) => periodLabel(p, true)),
    "Otros ingresos",
    "Total ganado",
    "Décimo bruto",
    "Seguro social %",
    "Seguro social",
    "Neto a pagar",
    "Por revisar",
  ]
  const sum = (pick: (r: DecimoRow) => number) => Math.round(rows.reduce((t, r) => t + pick(r), 0) * 100) / 100
  const ws = XLSX.utils.aoa_to_sheet([
    head,
    ...rows.map((r) => [
      r.employee.name,
      r.employee.idNumber,
      ...r.periods.map((p) => p.amount),
      r.other,
      r.base,
      r.decimo,
      r.rate,
      r.socialSecurity,
      r.net,
      r.warnings.join("; "),
    ]),
    [
      "TOTAL",
      "",
      ...partida.periods.map((_, i) => sum((r) => r.periods[i].amount)),
      sum((r) => r.other),
      totals.base,
      totals.decimo,
      "",
      totals.socialSecurity,
      totals.net,
      "",
    ],
  ])
  const rateColumn = head.indexOf("Seguro social %")
  for (let r = 1; r <= rows.length + 1; r++) {
    for (let c = 2; c < head.length - 1; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })]
      if (cell?.t === "n" && c !== rateColumn) cell.z = MONEY
    }
  }
  ws["!cols"] = head.map((h, i) => ({ wch: i === 0 ? 28 : i === head.length - 1 ? 50 : Math.max(12, h.length + 2) }))
  return ws
}

export function exportDecimoExcel(result: DecimoResult): void {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, buildDecimoSheet(result), "Décimo")
  XLSX.writeFile(wb, `decimo_${result.partida.end}.xlsx`)
}
