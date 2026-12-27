import jsPDF from "jspdf"
import autoTable from "jspdf-autotable"
import { fmt } from "./calculations"
import { formatDate } from "./dates"
import { slug } from "./exportDecimo"
import { EXIT_REASONS } from "./liquidacion"
import type { ExitReason, Liquidacion } from "./liquidacion"

const NAVY: [number, number, number] = [22, 36, 61]
const MUTED: [number, number, number] = [100, 116, 139]
const LINE: [number, number, number] = [225, 231, 240]

/** Separado de la descarga para poder probarlo. */
export function buildLiquidacionDoc(result: Liquidacion, reason: ExitReason, companyName = ""): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", format: "letter", unit: "mm" })
  const { employee } = result
  const W = doc.internal.pageSize.getWidth()
  const H = doc.internal.pageSize.getHeight()
  const M = 14

  doc.setFillColor(...NAVY)
  doc.rect(0, 0, W, 22, "F")
  doc.setTextColor(255, 255, 255)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(12)
  doc.text("LIQUIDACIÓN", M, 10)
  if (companyName) {
    doc.setFontSize(9.5)
    doc.text(companyName, W - M, 10, { align: "right", maxWidth: W / 2 - M })
  }
  doc.setFont("helvetica", "normal")
  doc.setFontSize(8)
  doc.text(EXIT_REASONS[reason], M, 16.5)

  doc.setTextColor(...NAVY)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(11)
  doc.text(employee.name || "Sin nombre", M, 31, { maxWidth: W - M * 2 })
  doc.setFont("helvetica", "normal")
  doc.setFontSize(8)
  doc.setTextColor(...MUTED)
  doc.text(
    [
      `Cédula: ${employee.idNumber || "—"}`,
      `Cargo: ${employee.position || "—"}`,
      `Contrato: ${formatDate(result.start)} al ${formatDate(result.end)}`,
    ].join("     "),
    M, 37, { maxWidth: W - M * 2 },
  )

  const table = (title: string, rows: string[][], startY: number) =>
    autoTable(doc, {
      theme: "grid",
      startY,
      head: [[title, "Cálculo", "Monto"]],
      body: rows,
      headStyles: { fillColor: NAVY, textColor: 255, fontSize: 8, fontStyle: "bold" },
      bodyStyles: { fontSize: 8.5, textColor: NAVY, lineColor: LINE },
      columnStyles: { 0: { cellWidth: 58 }, 2: { halign: "right", cellWidth: 32 } },
      margin: { left: M, right: M },
    })
  table("A favor", [
    ...result.earnings.map((l) => [l.label, l.detail, `$${fmt(l.amount)}`]),
    ["Total a favor", "", `$${fmt(result.gross)}`],
  ], 43)
  if (result.deductions.length > 0) {
    table("Descuentos", result.deductions.map((l) => [l.label, l.detail, `-$${fmt(l.amount)}`]),
      (doc as any).lastAutoTable.finalY + 6)
  }

  const y = (doc as any).lastAutoTable.finalY + 6
  doc.setFillColor(...NAVY)
  doc.roundedRect(M, y, W - M * 2, 14, 2, 2, "F")
  doc.setTextColor(255, 255, 255)
  doc.setFont("helvetica", "bold")
  doc.setFontSize(9)
  doc.text("TOTAL A PAGAR", M + 5, y + 9)
  doc.setFontSize(13)
  doc.text(`$${fmt(result.net)}`, W - M - 5, y + 9.5, { align: "right" })

  doc.setFont("helvetica", "bold")
  doc.setFontSize(8)
  doc.setTextColor(...MUTED)
  doc.text("CÁLCULO POR CONFIRMAR con contabilidad antes de pagar y firmar.", M, y + 21)
  doc.setFont("helvetica", "normal")
  doc.text(
    "No incluye el salario de los últimos días, que se paga en su quincena, ni el impuesto sobre la renta.",
    M, y + 25.5, { maxWidth: W - M * 2 },
  )

  const signY = H - 26
  const half = (W - M * 2 - 20) / 2
  doc.setDrawColor(...MUTED)
  doc.setLineWidth(0.3)
  doc.line(M, signY, M + half, signY)
  doc.line(W - M - half, signY, W - M, signY)
  doc.setFontSize(7.5)
  doc.text("Recibí conforme — colaborador", M, signY + 4.5)
  doc.text("Autorizado por", W - M - half, signY + 4.5)
  doc.setFontSize(7)
  doc.text(`Generado el ${new Date().toLocaleDateString("es-PA")}`, W - M, H - 8, { align: "right" })
  return doc
}

export function exportLiquidacionPDF(result: Liquidacion, reason: ExitReason, companyName = ""): void {
  buildLiquidacionDoc(result, reason, companyName).save(`liquidacion_${slug(result.employee.name)}_${result.end}.pdf`)
}
