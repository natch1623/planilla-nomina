import { describe, expect, it } from "vitest"
import { defaultWeeklySchedule, normalizeData } from "../store"
import { isEmail, mailLink, payslipMessage, whatsappLink, whatsappNumber } from "./sendPayslip"

const PERIOD = { year: 2026, month: 12, half: 2 as const }

describe("enviar comprobante", () => {
  it("reconoce celulares de Panamá y números con país", () => {
    expect(["6123-4567", "507 6123 4567", "+507 6123-4567", "00507 61234567"].map(whatsappNumber))
      .toEqual(Array(4).fill("50761234567"))
    expect(whatsappNumber("+57 300 123 4567")).toBe("573001234567")
  })
  it("no adivina: fijos, incompletos o sin país quedan fuera", () => {
    expect(["", "223-4567", "6123-456", "300 123 4567", "+0 123", "abc"].map(whatsappNumber)).toEqual(Array(6).fill(null))
  })
  it("distingue un correo", () => {
    expect(["ana@ejemplo.com", " ana.p@correo.com.pa "].map(isEmail)).toEqual([true, true])
    expect(["", "ana", "ana@", "ana@ejemplo", "a@b.com,c@d.com", "a@b.com?cc=x@y.com"].map(isEmail)).toEqual(Array(6).fill(false))
  })
  it("el mensaje nombra la quincena y escapa lo que va en la dirección", () => {
    const m = payslipMessage("Ana Prueba", PERIOD, "Pan & Café")
    expect(m.body).toBe("Hola Ana, te comparto tu comprobante de pago de la 2ª quincena de diciembre 2026 (Pan & Café).")
    const text = new URL(whatsappLink("50761234567", m.body)).searchParams.get("text")
    expect(text).toBe(m.body)
    const mail = new URL(mailLink("ana@ejemplo.com", m.subject, m.body))
    expect([mail.pathname, mail.searchParams.get("subject"), mail.searchParams.get("body")]).toEqual(["ana@ejemplo.com", m.subject, m.body])
  })
  it("el teléfono y el correo se conservan en la ficha", () => {
    const load = (extra: object) =>
      normalizeData({ employees: [{ id: "a", name: "Ana", schedule: defaultWeeklySchedule(), ...extra }] }).employees[0]
    expect(load({ phone: "6123-4567", email: "ana@ejemplo.com" })).toMatchObject({ phone: "6123-4567", email: "ana@ejemplo.com" })
    expect(load({ phone: 5 })).toMatchObject({ phone: "", email: "" })
  })
})
