import { describe, expect, it, vi } from "vitest"
import { defaultData, defaultWeeklySchedule, mergeAppData, normalizeData } from "../store"
import type { Employee, PayPeriod, PayslipConfig, TimeEntry } from "../types"
import { calcPeriodSummary, rulesFrom } from "./calculations"
import { datesBetween } from "./dates"
import { buildPayslipDoc } from "./exportPayslip"
import { buildSamplePayslip } from "./samplePayslip"
import { DEFAULT_PAYSLIP, MAX_LOGO_CHARS, PAYSLIP_LIMITS, PAYSLIP_PARTS, companyLines, hexToRgb, inkOn, normalizePayslip } from "./payslipConfig"

const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="

const long = (key: keyof typeof PAYSLIP_LIMITS) => "W".repeat(PAYSLIP_LIMITS[key])
/** Todo lleno con las letras más anchas: lo que más espacio pide. */
const FULL: PayslipConfig = {
  format: "hoja",
  logo: PIXEL, color: "#f5d90a", hidden: [],
  title: long("title"), taxId: long("taxId"), address: long("address"), phone: long("phone"),
  email: long("email"), signerName: long("signerName"), signerRole: long("signerRole"), note: long("note"),
}

const period: PayPeriod = { year: 2026, month: 8, half: 2 }
const employee: Employee = {
  id: "e1", name: "María Fernández", idNumber: "8-888-8888", position: "Analista", startDate: "2024-03-01",
  category: "empleado", paymentType: "hourly", hourlyRate: 6.5, dailyRate: 0, fixedSalary: 0,
  schedule: defaultWeeklySchedule(), socialSecurityRate: 9.75, educationRate: 1.25, active: true,
}
const entries: TimeEntry[] = datesBetween("2026-08-16", "2026-08-31").map((date) => ({
  id: date, employeeId: "e1", date, dayType: "trabajo", entryTime: "08:00", exitTime: "18:30",
  lunchBreak: true, lunchDuration: 60, overtimeRate: 1.5, notes: "", attachments: [],
}))
const summary = calcPeriodSummary(employee, entries, period, rulesFrom(defaultData), 30, 25)
const adjustments = [1, 2, 3, 4].map((i) => ({
  id: `a${i}`, employeeId: "e1", periodKey: "2026-08-2", kind: "bono" as const, amount: 10, note: `Concepto ${i}`, createdAt: "",
}))
const make = (design?: PayslipConfig) =>
  buildPayslipDoc(summary, period, "Empresa de Prueba", entries, adjustments, { overtimeThreshold: 8 }, design)
const raw = (design?: PayslipConfig) => make(design).output()

describe("diseño del comprobante", () => {
  it("los datos anteriores reciben el diseño de fábrica", () => {
    expect(normalizeData({ employees: [], version: 17 }).payslip).toEqual(DEFAULT_PAYSLIP)
  })

  it("se conserva al guardar y abrir, y descarta lo que no sirve", () => {
    expect(normalizeData(JSON.parse(JSON.stringify({ ...defaultData, payslip: FULL }))).payslip).toEqual(FULL)
    expect(normalizePayslip({
      logo: "data:image/svg+xml;base64,AAAA", color: "red", title: 5, hidden: ["cedula", "total", "cedula"], note: "x".repeat(900),
    })).toEqual({ ...DEFAULT_PAYSLIP, hidden: ["cedula"], note: "x".repeat(PAYSLIP_LIMITS.note) })
    expect(normalizePayslip({ logo: `data:image/png;base64,${"A".repeat(MAX_LOGO_CHARS)}` }).logo).toBe("")
  })

  it("traer datos de otra empresa no cambia el diseño de esta", () => {
    const mine = { ...defaultData, payslip: { ...DEFAULT_PAYSLIP, taxId: "1-1-1" } }
    expect(mergeAppData(mine, { ...defaultData, payslip: FULL }).data.payslip.taxId).toBe("1-1-1")
  })

  it("con todo lleno sigue cabiendo en una hoja", () => {
    expect(make(FULL).getNumberOfPages()).toBe(1)
    expect(make({ ...FULL, hidden: ["firmas"] }).getNumberOfPages()).toBe(1)
    expect(make({ ...FULL, hidden: PAYSLIP_PARTS.map((p) => p.id) }).getNumberOfPages()).toBe(1)
  })

  it("imprime los datos de la empresa y omite lo que se oculta", () => {
    const shown = raw({ ...DEFAULT_PAYSLIP, taxId: "RUC 155-2-9", signerName: "Ana Ruiz", note: "Consultas" })
    for (const t of ["RUC 155-2-9", "Ana Ruiz", "Consultas", "8-888-8888"]) expect(shown).toContain(t)
    expect(shown).not.toContain("RUC RUC")
    const hidden = raw({ ...DEFAULT_PAYSLIP, hidden: PAYSLIP_PARTS.map((p) => p.id), signerName: "Ana Ruiz" })
    for (const t of ["8-888-8888", "Analista", "TARIFA POR HORA", "Autorizado por", "Ana Ruiz", "08:00"]) expect(hidden).not.toContain(t)
    // Lo que explica el pago no se puede quitar.
    for (const t of ["Salario bruto", "Total deducciones", "TOTAL A PAGAR"]) expect(hidden).toContain(t)
  })

  it("un nombre de empresa largo sale completo, con logo y sin él", () => {
    const name = "Compañía Panameña de Servicios Integrales y Suministros Industriales S.A."
    for (const logo of ["", PIXEL]) {
      const doc = buildPayslipDoc(summary, period, name, [], [], undefined, { ...DEFAULT_PAYSLIP, logo })
      expect(doc.output()).toContain("Suministros Industriales S.A.")
    }
  })

  it("ocultar el salario también lo quita del aviso de cambio de salario", () => {
    const raised: Employee = {
      ...employee, payHistory: ["", "2026-08-20"].map((from, i) => ({
        id: from, from, paymentType: "hourly" as const, hourlyRate: 6.13 + i, dailyRate: 0, fixedSalary: 0, note: "", recordedAt: "",
      })),
    }
    const s = calcPeriodSummary(raised, entries, period, rulesFrom(defaultData))
    const out = (hidden: PayslipConfig["hidden"]) =>
      buildPayslipDoc(s, period, "", entries, [], { overtimeThreshold: 8 }, { ...DEFAULT_PAYSLIP, hidden }).output()
    expect(out([])).toContain("$7.13")
    expect(out(["tarifa"])).toContain("Cambio de salario")
    expect(out(["tarifa"])).not.toContain("$7.13")
  })

  it("un logo dañado no impide sacar el comprobante", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {})
    expect(make({ ...DEFAULT_PAYSLIP, logo: "data:image/png;base64,AAAA" }).getNumberOfPages()).toBe(1)
    expect(quiet).toHaveBeenCalled()
    quiet.mockRestore()
  })

  it("el texto se lee sobre cualquier color", () => {
    const lum = (rgb: number[]) => {
      const [r, g, b] = rgb.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    let worst = 21
    for (let r = 0; r < 256; r += 15) for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 15) {
      const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`
      const [hi, lo] = [lum(hexToRgb(hex)), lum(inkOn(hex))].sort((a, c) => c - a)
      worst = Math.min(worst, (hi + 0.05) / (lo + 0.05))
    }
    expect(worst).toBeGreaterThan(3.7)
  })

  it("junta teléfono y correo, y no deja renglones vacíos", () => {
    expect(companyLines(DEFAULT_PAYSLIP)).toEqual([])
    expect(companyLines({ ...DEFAULT_PAYSLIP, taxId: " ruc: 9 ", phone: "200", email: "a@b.co" })).toEqual(["RUC 9", "200 · a@b.co"])
  })

  it("el ejemplo sale aunque la empresa esté vacía", () => {
    expect(buildSamplePayslip({ ...defaultData, payslip: FULL }).getNumberOfPages()).toBe(1)
  })
})
