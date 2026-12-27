import { describe, expect, it } from "vitest"
import { defaultData, defaultWeeklySchedule } from "../store"
import type { Employee, PayPeriod, PayrollAdjustment, TimeEntry } from "../types"
import { calcPeriodSummary, rulesFrom } from "./calculations"
import { datesBetween } from "./dates"
import { buildAllPayslipsDoc, buildPayslipDoc } from "./exportPayslip"
import { DEFAULT_PAYSLIP } from "./payslipConfig"
import { slipsFor } from "./payslipQuarter"

const period: PayPeriod = { year: 2026, month: 10, half: 2 }
const design = { ...DEFAULT_PAYSLIP, format: "cuartos" as const }
const person = (over: Partial<Employee> = {}): Employee => ({
  id: "e1", name: "María Ejemplo", idNumber: "8-888-8888", position: "", startDate: "", category: "empleado",
  paymentType: "hourly", hourlyRate: 3.37, dailyRate: 0, fixedSalary: 0, schedule: defaultWeeklySchedule(),
  socialSecurityRate: 9.75, educationRate: 1.25, active: true, ...over,
})
const pro = (over: Partial<Employee> = {}) =>
  person({ category: "profesional", socialSecurityRate: 0, educationRate: 0, ...over })
const entries = (id = "e1", exitTime = "18:35"): TimeEntry[] =>
  datesBetween("2026-10-16", "2026-10-31").map((date) => ({
    id: `${id}${date}`, employeeId: id, date, dayType: "trabajo", entryTime: "08:00", exitTime,
    lunchBreak: true, lunchDuration: 60, overtimeRate: 1.25, notes: "", attachments: [],
  }))
const adj = (kind: "bono" | "descuento", amount: number, i = 0): PayrollAdjustment => ({
  id: `${kind}${i}`, employeeId: "e1", periodKey: "2026-10-2", kind, amount, note: "", createdAt: "",
})
const pay = (e: Employee, loan = 0, manual = 0, exit?: string) =>
  calcPeriodSummary(e, entries(e.id, exit), period, rulesFrom(defaultData), loan, manual)
const slipFor = (...args: Parameters<typeof slipsFor>) => slipsFor(...args)[0]
const labels = (s: ReturnType<typeof pay>, a: PayrollAdjustment[] = [], d = design) =>
  slipFor(s, period, a, d).rows.map((r) => r.label)
const value = (rows: { label: string; value: string }[], label: string) =>
  Math.round(Number(rows.find((r) => r.label === label)?.value.replace(/[$,]/g, "") ?? 0) * 100)

describe("comprobantes para recortar", () => {
  it("el empleado lleva los renglones del formato en papel", () => {
    const slip = slipFor(pay(person()), period, [], design)
    expect(slip.title).toBe("COMPROBANTE DE PAGO")
    expect(slip.rows.map((r) => r.label)).toEqual([
      "Nombre", "Cédula", "Salario Bruto", "Seguro Social", "Seguro Educativo",
      "Total de Deducciones", "Salario Neto", "Entregado por", "Recibido por", "Fecha",
    ])
    expect(slip.rows.at(-1)?.value).toBe("31 de octubre de 2026")
  })

  it("servicios profesionales: solo el monto y el concepto", () => {
    const slip = slipFor(pay(pro()), period, [], design)
    expect(slip.title).toBe("Comprobante de Pago de Serv. Prof.")
    expect(slip.rows.map((r) => r.label)).toEqual([
      "Nombre", "Cédula", "Monto por recibir", "En concepto de", "Entregado por", "Recibido por", "Fecha",
    ])
  })

  it("un regular con horas extra recibe dos: salario con seguro y extras aparte", () => {
    const s = pay(person())
    const [salary, extra, ...rest] = slipsFor(s, period, [], design)
    expect(rest).toEqual([])
    expect(value(salary.rows, "Salario Bruto")).toBe(Math.round(s.grossSalary * 100))
    expect(value(salary.rows, "Salario Neto") / 100).toBeCloseTo(s.netSalary, 1)
    expect(extra.title).toBe("Comprobante de Pago de Serv. Prof.")
    expect(extra.rows.map((r) => r.label)).toEqual([
      "Nombre", "Cédula", "Monto por recibir", "En concepto de", "Entregado por", "Recibido por", "Fecha",
    ])
    expect(value(extra.rows, "Monto por recibir")).toBe(Math.round((s.overtimePay + Number.EPSILON) * 100))
  })

  it("sin horas extra, o si ya es profesional, recibe uno solo", () => {
    expect(slipsFor(pay(person(), 0, 0, "17:00"), period, [], design)).toHaveLength(1)
    expect(slipsFor(pay(pro()), period, [], design)).toHaveLength(1)
  })

  it("quien solo tiene horas extra no recibe un comprobante de salario en cero", () => {
    const s = { ...pay(person()), grossSalary: 0, socialSecurityDeduction: 0, educationDeduction: 0, totalDeductions: 0, netSalary: 0, overtimePay: 30, totalPay: 30 }
    const slips = slipsFor(s, period, [], design)
    expect(slips).toHaveLength(1)
    expect(value(slips[0].rows, "Monto por recibir")).toBe(3000)
  })

  it("todos los renglones cuadran al centavo con lo que se paga", () => {
    let checked = 0
    let spilled = 0
    for (const make of [person, pro]) for (let i = 0; i < 90; i++) {
      const bono = i % 3 === 0 ? 12.35 + i : 0
      const descuento = i % 4 === 0 ? 5.05 + i * 40 : 0
      const list = [...(bono ? [adj("bono", bono)] : []), ...(descuento ? [adj("descuento", descuento)] : [])]
      const loan = i % 5 === 0 ? 33.33 : i % 7 === 0 ? 5000 : 0
      const s = pay(make({ hourlyRate: 2.13 + i * 0.377 }), loan, bono - descuento, i % 2 ? "19:07" : i % 6 ? "17:00" : "20:11")
      // También sin el desglose, como en un cierre viejo.
      for (const a of [list, []]) {
        let received = 0
        slipsFor(s, period, a, design).forEach(({ rows }, n) => {
          expect(rows.map((r) => r.value).join()).not.toContain("-0.00")
          const net = value(rows, "Monto por recibir") + value(rows, "Salario Neto")
          expect(net).toBeGreaterThanOrEqual(0)
          received += net
          const gross = value(rows, "Monto Bruto") + value(rows, "Salario Bruto")
          if (!gross) return
          const lines = ["Seguro Social", "Seguro Educativo", "Préstamo o adelanto", "Otros descuentos"]
            .reduce((sum, l) => sum + value(rows, l), 0)
          expect(lines).toBe(value(rows, "Total de Deducciones"))
          expect(gross + value(rows, "Bonos") - lines).toBe(net)
          const expected = make === pro ? s.grossSalary + s.overtimePay : n === 0 ? s.grossSalary : s.overtimePay
          expect(Math.abs(gross / 100 - expected)).toBeLessThan(0.03)
          if (n === 1) {
            spilled++
            expect(rows.some((r) => r.label.startsWith("Seguro"))).toBe(false)
          }
          checked++
        })
        expect(received).toBe(Math.round((s.totalPay + Number.EPSILON) * 100) + 0)
      }
    }
    expect(checked).toBeGreaterThan(200)
    // Hubo casos en que el préstamo no cabía en el salario.
    expect(spilled).toBeGreaterThan(5)
  })

  it("un préstamo o un descuento aparecen, también al profesional", () => {
    expect(labels(pay(person(), 20, -5), [adj("descuento", 5)])).toEqual(expect.arrayContaining(["Préstamo o adelanto", "Otros descuentos"]))
    expect(labels(pay(pro(), 20))).toEqual(expect.arrayContaining(["Monto Bruto", "Préstamo o adelanto", "Total de Deducciones"]))
  })

  it("se puede quitar la cédula y las firmas, y poner quién entrega", () => {
    const out = labels(pay(person()), [], { ...design, hidden: ["cedula", "firmas"] })
    for (const l of ["Cédula", "Entregado por", "Recibido por"]) expect(out).not.toContain(l)
    const rows = slipFor(pay(person()), period, [], { ...design, signerName: "Ana Ruiz" }).rows
    expect(rows.find((r) => r.label === "Entregado por")?.value).toBe("Ana Ruiz")
  })

  it("los dos de una persona van seguidos y se envían en un mismo archivo", () => {
    const list = [pay(pro({ id: "z", name: "Zeta" })), pay(person({ name: "Alfa" }))]
    const out = buildAllPayslipsDoc(list, period, "", [], [], undefined, design).output()
    expect([...out.matchAll(/\((Alfa|Zeta)\)/g)].map((m) => m[1])).toEqual(["Alfa", "Alfa", "Zeta"])
    expect(buildPayslipDoc(list[1], period, "", [], [], undefined, design).getNumberOfPages()).toBe(2)
  })

  it("van cuatro por hoja y nadie se queda fuera", () => {
    const people = Array.from({ length: 13 }, (_, i) => (i % 2 ? person : pro)({ id: `p${i}`, name: `Persona${i}x` }))
    const list = people.map((p) => pay(p, 0, 0, "17:00"))
    for (const [n, pages] of [[1, 1], [4, 1], [5, 2], [13, 4]])
      expect(buildAllPayslipsDoc(list.slice(0, n), period, "Empresa", [], [], undefined, design).getNumberOfPages()).toBe(pages)
    const out = buildAllPayslipsDoc(list, period, "Empresa", [], [], undefined, design).output()
    for (const p of people) expect(out.split(`(${p.name})`).length).toBe(2)
    expect(buildAllPayslipsDoc(list, period, "Empresa", [], []).getNumberOfPages()).toBe(13)
  })

  it("el que se envía ocupa solo su cuarto de hoja", () => {
    const doc = buildPayslipDoc(pay(person(), 0, 0, "17:00"), period, "Empresa", [], [], undefined, design)
    expect(doc.getNumberOfPages()).toBe(1)
    expect(doc.internal.pageSize.getWidth()).toBeCloseTo(107.95, 0)
    expect(doc.internal.pageSize.getHeight()).toBeCloseTo(139.7, 0)
  })
})
