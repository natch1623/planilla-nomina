import jsPDF from "jspdf"
import type { EmployeeSummary, PayPeriod, PayrollAdjustment, PayslipConfig } from "../types"
import { MONTHS_ES, getPeriodDates } from "../store"
import { adjustmentsForPeriod, fmt } from "./calculations"
import { PAYSLIP_TITLE } from "./payslipConfig"
import { fitText } from "./pdfText"

/**
 * Comprobantes para recortar: cuatro por hoja carta, con renglones para firmar.
 * Quien cobra por servicios profesionales lleva su propio modelo, sin seguro.
 */

/** Un cuarto de hoja carta, en milímetros. */
const CELL_W = 107.95
const CELL_H = 139.7
const M = 13
const ROW = 6.35
/** Los renglones que se firman a mano necesitan más aire. */
const SIGN_ROW = 8.5

export interface SlipRow {
  label: string
  value: string
  sign?: boolean
}

export interface Slip {
  title: string
  rows: SlipRow[]
}

/** El `+ 0` evita el cero negativo, que se imprimiría como "-0.00". */
const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) + 0
const money = (c: number) => `$${fmt(c / 100)}`

type Amount = [label: string, cents: number]

/**
 * Los comprobantes de una persona. Si la empresa paga según la ley es uno solo,
 * con las extras dentro del salario. Si no, a un empleado regular se le pagan como
 * servicio profesional: van en un segundo comprobante, sin seguro, y
 * entre los dos suman exactamente lo que recibe.
 */
export function slipsFor(
  s: EmployeeSummary,
  period: PayPeriod,
  adjustments: PayrollAdjustment[],
  design: PayslipConfig,
): Slip[] {
  // Se suma en centavos y a partir de lo que de verdad se paga: así los
  // renglones cuadran al centavo aunque cada monto se haya redondeado aparte.
  const paid = cents(s.totalPay ?? s.netSalary)
  const applied = cents(s.manualAdjustment || 0)
  const noted = cents(
    adjustmentsForPeriod(s.employee.id, period, adjustments)
      .filter((a) => a.kind === "bono")
      .reduce((sum, a) => sum + a.amount, 0),
  )
  // Un cierre viejo puede traer el ajuste sin su desglose: queda el neto.
  const bonus = Math.max(noted, applied, 0)
  const deductions: Amount[] = [
    ["Seguro Social", cents(s.socialSecurityDeduction)],
    ["Seguro Educativo", cents(s.educationDeduction)],
    ["Préstamo o adelanto", cents(s.loanDeduction || 0)],
    ["Otros descuentos", bonus - applied],
  ]
  const make = (professional: boolean, net: number, bonus: number, deductions: Amount[]) =>
    buildSlip(s, period, design, professional, net, bonus, deductions)

  const extra = cents(s.overtimePay)
  if (s.employee.category === "profesional" || s.overtimeInSalary || extra <= 0) {
    return [make(s.employee.category === "profesional", paid, bonus, deductions)]
  }

  // Si un préstamo o descuento no cabe en el salario, el resto sale de las extras.
  let missing = Math.max(0, extra - paid)
  const moved: Amount[] = []
  for (let i = deductions.length - 1; i >= 0 && missing > 0; i--) {
    const [label, amount] = deductions[i]
    const part = Math.min(amount, missing)
    if (part <= 0) continue
    deductions[i] = [label, amount - part]
    moved.unshift([label, part])
    missing -= part
  }
  const fromExtra = moved.reduce((sum, [, amount]) => sum + amount, 0)
  const regular = make(false, paid - extra + fromExtra, bonus, deductions)
  const overtime = make(true, extra - fromExtra, 0, moved)
  // Quien solo hizo horas extra no necesita un comprobante de salario en cero.
  const empty = paid - extra + fromExtra === 0 && bonus === 0 && deductions.every(([, amount]) => amount === 0)
  return empty ? [overtime] : [regular, overtime]
}

function buildSlip(
  s: EmployeeSummary,
  period: PayPeriod,
  design: PayslipConfig,
  professional: boolean,
  net: number,
  bonus: number,
  all: Amount[],
): Slip {
  const hides = new Set(design.hidden)
  // El seguro sale siempre en el de salario, aunque sea cero.
  const deductions = all.filter(([label, amount]) => amount > 0 || (!professional && label.startsWith("Seguro")))
  const total = deductions.reduce((sum, [, amount]) => sum + amount, 0)
  const gross = net + total - bonus

  const rows: SlipRow[] = [{ label: "Nombre", value: s.employee.name }]
  if (!hides.has("cedula")) rows.push({ label: "Cédula", value: s.employee.idNumber.trim() })
  // A un profesional sin descuentos ni bonos le basta con lo que recibe.
  if (!professional || total > 0 || bonus > 0) {
    rows.push({ label: professional ? "Monto Bruto" : "Salario Bruto", value: money(gross) })
    if (bonus > 0) rows.push({ label: "Bonos", value: money(bonus) })
    for (const [label, amount] of deductions) rows.push({ label, value: money(amount) })
    if (!professional || total > 0) rows.push({ label: "Total de Deducciones", value: money(total) })
  }
  rows.push({ label: professional ? "Monto por recibir" : "Salario Neto", value: money(net) })
  if (professional) rows.push({ label: "En concepto de", value: "Servicios profesionales" })
  if (!hides.has("firmas")) {
    rows.push({ label: "Entregado por", value: design.signerName.trim(), sign: true })
    rows.push({ label: "Recibido por", value: "", sign: true })
  }
  const [year, month, day] = getPeriodDates(period).end.split("-").map(Number)
  rows.push({ label: "Fecha", value: `${day} de ${MONTHS_ES[month - 1].toLowerCase()} de ${year}` })

  return {
    title: design.title.trim() || (professional ? "Comprobante de Pago de Serv. Prof." : PAYSLIP_TITLE.toUpperCase()),
    rows,
  }
}

function drawSlip(doc: jsPDF, slip: Slip, companyName: string, design: PayslipConfig, x: number, y: number): void {
  const left = x + M
  const right = x + CELL_W - M
  const width = right - left
  doc.setTextColor(0, 0, 0)

  let hasLogo = false
  if (design.logo) {
    try {
      const { width: w, height: h } = doc.getImageProperties(design.logo)
      const scale = Math.min(14 / h, 50 / w)
      doc.addImage(
        design.logo, design.logo.startsWith("data:image/png") ? "PNG" : "JPEG",
        left, y + 12 + (14 - h * scale), w * scale, h * scale, "logo", "FAST",
      )
      hasLogo = true
    } catch (err) {
      // Un logo dañado no puede dejar a nadie sin comprobante.
      console.error("No se pudo dibujar el logo", err)
    }
  }
  if (!hasLogo && companyName.trim()) {
    doc.setFont("times", "bold")
    doc.text(fitText(doc, companyName.trim(), 13, 7, width), left, y + 24)
  }

  doc.setFont("times", "bold")
  doc.text(fitText(doc, slip.title, 12.5, 8, width), left, y + 33)

  let line = y + 37.5
  for (const row of slip.rows) {
    line += row.sign ? SIGN_ROW : ROW
    doc.setFont("times", "normal")
    doc.setFontSize(11)
    doc.text(row.label, left, line)
    const from = left + doc.getTextWidth(row.label) + 2
    doc.setDrawColor(150, 150, 150)
    doc.setLineWidth(0.2)
    doc.line(from, line + 0.8, right, line + 0.8)
    if (row.value) {
      doc.setFont("helvetica", "normal")
      doc.text(fitText(doc, row.value, 10.5, 6.5, right - from - 1), from + 0.8, line)
    }
  }
}

/** Todos los comprobantes, cuatro por hoja: primero empleados y luego profesionales. */
export function buildQuarterSheet(
  summaries: EmployeeSummary[],
  period: PayPeriod,
  companyName: string,
  adjustments: PayrollAdjustment[],
  design: PayslipConfig,
): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", format: "letter", unit: "mm" })
  const isPro = (s: EmployeeSummary) => s.employee.category === "profesional"
  // Los dos de una misma persona van seguidos, para entregarlos juntos.
  const slips = [...summaries.filter((s) => !isPro(s)), ...summaries.filter(isPro)].flatMap((s) =>
    slipsFor(s, period, adjustments, design),
  )
  slips.forEach((slip, i) => {
    const spot = i % 4
    if (spot === 0) {
      if (i > 0) doc.addPage()
      doc.setDrawColor(190, 190, 190)
      doc.setLineWidth(0.2)
      doc.setLineDashPattern([1, 1.4], 0)
      doc.line(CELL_W, 8, CELL_W, CELL_H * 2 - 8)
      doc.line(8, CELL_H, CELL_W * 2 - 8, CELL_H)
      doc.setLineDashPattern([], 0)
    }
    drawSlip(doc, slip, companyName, design, (spot % 2) * CELL_W, spot < 2 ? 0 : CELL_H)
  })
  return doc
}

/** Los de una persona, cada uno en una página de su tamaño: es lo que se envía por WhatsApp o correo. */
export function buildQuarterSlip(
  s: EmployeeSummary,
  period: PayPeriod,
  companyName: string,
  adjustments: PayrollAdjustment[],
  design: PayslipConfig,
): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", format: [CELL_W, CELL_H], unit: "mm" })
  slipsFor(s, period, adjustments, design).forEach((slip, i) => {
    if (i > 0) doc.addPage([CELL_W, CELL_H], "portrait")
    drawSlip(doc, slip, companyName, design, 0, 0)
  })
  return doc
}
