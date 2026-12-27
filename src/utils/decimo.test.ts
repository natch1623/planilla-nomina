import { describe, expect, it } from "vitest"
import type { AppData, Employee, PayPeriod, TimeEntry } from "../types"
import { defaultData, defaultWeeklySchedule, periodKey } from "../store"
import { calcPeriodSummaries, rulesFrom } from "./calculations"
import { closePayroll } from "./payrollClosure"
import { calcDecimo, DEFAULT_DECIMO_OPTIONS, parseDecimoPrefs, partidaForPeriod, partidaFromIndex } from "./decimo"
import type { DecimoOptions } from "./decimo"
import { buildDecimoDoc, buildDecimoSheet } from "./exportDecimo"

const AUG: PayPeriod = { year: 2026, month: 8, half: 2 }
const DEC = partidaForPeriod(AUG)
const AFTER = "2026-12-20"

function person(patch: Partial<Employee> = {}): Employee {
  return {
    id: "e1", name: "Ana Prueba", idNumber: "8-000-0000", position: "Cajera", startDate: "2024-01-01",
    category: "empleado", paymentType: "fixed", hourlyRate: 0, dailyRate: 0, fixedSalary: 300,
    schedule: defaultWeeklySchedule(), socialSecurityRate: 9.75, educationRate: 1.25, active: true, ...patch,
  }
}

function day(date: string, patch: Partial<TimeEntry> = {}): TimeEntry {
  return {
    id: `t-${date}`, employeeId: "e1", date, dayType: "trabajo", entryTime: "08:00", exitTime: "17:00",
    lunchBreak: true, lunchDuration: 60, overtimeRate: 1.25, notes: "", attachments: [], ...patch,
  }
}

const company = (patch: Partial<AppData>): AppData => ({ ...structuredClone(defaultData), ...patch })

function close(data: AppData, period: PayPeriod): AppData {
  const at = { ...data, currentPeriod: period }
  return closePayroll(at, calcPeriodSummaries(
    at.employees, at.timeEntries, period, rulesFrom(at), at.loans, at.manualAdjustments))
}

const run = (data: AppData, options: Partial<DecimoOptions> = {}, today = AFTER, partida = DEC) =>
  calcDecimo(data, partida, { ...DEFAULT_DECIMO_OPTIONS, ...options }, today)

describe("partidas", () => {
  it("cubren las fechas de ley, ocho quincenas cada una", () => {
    const dates = [0, 1, 2].map((i) => {
      const p = partidaFromIndex(DEC.index - 2 + i)
      expect(p.periods).toHaveLength(8)
      return [p.start, p.end]
    })
    expect(dates).toEqual([
      ["2025-12-16", "2026-04-15"],
      ["2026-04-16", "2026-08-15"],
      ["2026-08-16", "2026-12-15"],
    ])
    expect(DEC.label).toBe("Partida de diciembre 2026")
  })

  it("cada quincena cae en una sola partida, también en los bordes", () => {
    const of = (year: number, month: number, half: 1 | 2) => partidaForPeriod({ year, month, half }).end
    expect(of(2025, 12, 1)).toBe("2025-12-15")
    expect(of(2025, 12, 2)).toBe("2026-04-15")
    expect(of(2026, 4, 1)).toBe("2026-04-15")
    expect(of(2026, 4, 2)).toBe("2026-08-15")
    expect(of(2026, 8, 1)).toBe("2026-08-15")
    for (const p of DEC.periods) expect(partidaForPeriod(p).index).toBe(DEC.index)
  })
})

describe("cálculo del décimo", () => {
  it("un salario fijo de $600 al mes recibe un tercio: $200 menos 7.25 %", () => {
    const { rows, totals } = run(company({ employees: [person()] }))
    expect(rows[0]).toMatchObject({ base: 2400, decimo: 200, socialSecurity: 14.5, net: 185.5 })
    expect(totals).toEqual({ base: 2400, decimo: 200, socialSecurity: 14.5, net: 185.5 })
  })

  it("quien entra a mitad del período solo suma desde su ingreso", () => {
    const { rows } = run(company({ employees: [person({ startDate: "2026-10-16" })] }))
    expect(rows[0].periods.map((p) => p.source)).toEqual([
      "antes", "antes", "antes", "antes", "abierta", "abierta", "abierta", "abierta"])
    expect(rows[0].base).toBe(1200)
    expect(rows[0].decimo).toBe(100)
  })

  it("suma horas extra y recargo de feriado, y no resta préstamos ni descuentos", () => {
    const data = company({
      employees: [person({ paymentType: "hourly", hourlyRate: 5, fixedSalary: 0 })],
      timeEntries: [day("2026-09-01", { exitTime: "19:00" }), day("2026-11-03", { dayType: "feriado" })],
      manualAdjustments: [{ id: "a", employeeId: "e1", periodKey: "2026-09-1", kind: "descuento", amount: 20, note: "", createdAt: "" }],
      loans: [{ id: "l", employeeId: "e1", date: "2026-09-01", amount: 50, installment: 10, startPeriodKey: "2026-09-1", charges: {}, notes: "", active: true }],
    })
    // 8 h × 5 + 2 h extra × 5 × 1.25 = 52.50; feriado 40 + 20 = 60.
    const { rows } = run(data)
    expect(rows[0].base).toBe(112.5)
    expect(rows[0].decimo).toBe(9.38)
    expect(rows[0].warnings[0]).toContain("6 quincenas sin nada registrado")
  })

  it("los bonos solo cuentan si se pide", () => {
    const data = company({
      employees: [person()],
      manualAdjustments: [{ id: "a", employeeId: "e1", periodKey: "2026-09-1", kind: "bono", amount: 120, note: "", createdAt: "" }],
    })
    expect(run(data).rows[0].decimo).toBe(200)
    expect(run(data, { includeBonuses: true }).rows[0].decimo).toBe(210)
    expect(run(close(data, { year: 2026, month: 9, half: 1 }), { includeBonuses: true }).rows[0].decimo).toBe(210)
  })

  it("suma los otros ingresos y respeta el porcentaje elegido", () => {
    const row = run(company({ employees: [person()] }), { other: { e1: 600 }, rate: 9.75 }).rows[0]
    expect(row).toMatchObject({ payroll: 2400, base: 3000, decimo: 250, socialSecurity: 24.38, net: 225.62 })
  })

  it("no descuenta seguro a quien no lo paga en la planilla", () => {
    const row = run(company({ employees: [person({ socialSecurityRate: 0 })] })).rows[0]
    expect(row).toMatchObject({ rate: 0, socialSecurity: 0, net: 200 })
  })

  it("una quincena cerrada conserva su monto aunque después suba el salario", () => {
    const closed = close(company({ employees: [person()] }), AUG)
    const { rows, open } = run({ ...closed, employees: [person({ fixedSalary: 400 })] })
    expect(rows[0].periods[0]).toMatchObject({ source: "cerrada", amount: 300 })
    expect(rows[0].base).toBe(300 + 7 * 400)
    expect(open).toHaveLength(7)
  })

  it("incluye a quien ya no trabaja, por lo que cobró en sus cierres", () => {
    const closed = close(company({ employees: [person()] }), AUG)
    expect(run({ ...closed, employees: [] }).rows[0]).toMatchObject({ base: 300, decimo: 25 })
    expect(run({ ...closed, employees: [person({ active: false })] }).rows[0].base).toBe(300)
  })

  it("no suma quincenas que no han empezado", () => {
    const { rows, pending } = run(company({ employees: [person()] }), {}, "2026-10-20")
    expect(pending.map(periodKey)).toEqual(["2026-11-1", "2026-11-2", "2026-12-1"])
    expect(rows[0].base).toBe(1500)
  })

  it("no muta los datos", () => {
    const data = close(company({ employees: [person()], timeEntries: [day("2026-09-01")] }), AUG)
    const before = structuredClone(data)
    run(data, { includeBonuses: true, other: { e1: 5 } })
    expect(data).toEqual(before)
  })
})

describe("modalidad", () => {
  const history = (from: string): Employee["modalityHistory"] => [
    { id: "a", from: "", category: "profesional", socialSecurityRate: 0, educationRate: 0, note: "", recordedAt: "" },
    { id: "b", from, category: "empleado", socialSecurityRate: 9.75, educationRate: 1.25, note: "", recordedAt: "" },
  ]

  it("los servicios profesionales no generan décimo", () => {
    expect(run(company({ employees: [person({ category: "profesional", socialSecurityRate: 0 })] })).rows).toEqual([])
  })

  it("cuenta solo desde que pasó a contrato", () => {
    const { rows } = run(company({ employees: [person({ modalityHistory: history("2026-10-16") })] }))
    expect(rows[0].periods.slice(0, 4).every((p) => p.source === "sin-derecho")).toBe(true)
    expect(rows[0].base).toBe(1200)
  })

  it("parte la quincena del cambio, con salario fijo y por hora", () => {
    // Del 11 al 15 de octubre son 5 de 15 días.
    const fixed = run(company({ employees: [person({ modalityHistory: history("2026-10-11") })] }))
    expect(fixed.rows[0].periods[3].amount).toBe(100)

    const hourly = company({
      employees: [person({ paymentType: "hourly", hourlyRate: 5, fixedSalary: 0, modalityHistory: history("2026-10-11") })],
      timeEntries: [day("2026-10-05", { exitTime: "20:00" }), day("2026-10-12", { exitTime: "18:00" })],
    })
    // Solo el día 12: 8 h × 5 + 1 h extra × 5 × 1.25.
    expect(run(hourly).rows[0].periods[3].amount).toBe(46.25)
    expect(run(close(hourly, { year: 2026, month: 10, half: 1 })).rows[0].periods[3])
      .toMatchObject({ source: "cerrada", amount: 46.25 })
  })
})

describe("avisos", () => {
  it("señala incapacidades que la planilla no pagó", () => {
    const data = company({
      employees: [person({ paymentType: "daily", dailyRate: 25, fixedSalary: 0 })],
      timeEntries: [day("2026-09-01"), day("2026-09-02", { dayType: "incapacidad", entryTime: "", exitTime: "" })],
    })
    expect(run(data).rows[0].warnings.join()).toContain("1 día de incapacidad")
  })

  it("señala un cierre pagado antes de la fecha de ingreso", () => {
    // Se pagó con otra fecha en la ficha, que después se corrigió.
    const paid = close(company({ employees: [person()] }), AUG)
    const data = { ...paid, employees: [person({ startDate: "2026-10-16" })] }
    const row = run(data).rows[0]
    expect(row.base).toBe(300 + 1200)
    expect(row.warnings.join()).toContain("Cobró 1 quincena anterior a su fecha de ingreso")
  })

  it("muestra en cero a quien debería tener algo, y calla a los inactivos", () => {
    const hourly = person({ paymentType: "hourly", hourlyRate: 5 })
    expect(run(company({ employees: [hourly] })).rows).toHaveLength(1)
    expect(run(company({ employees: [{ ...hourly, active: false }] })).rows).toEqual([])
    expect(run(company({ employees: [person({ startDate: "2027-01-05" })] })).rows).toEqual([])
  })
})

describe("preferencias y archivos", () => {
  it("descarta lo dañado sin fallar", () => {
    const clean = { rate: 7.25, includeBonuses: false, other: {} }
    for (const raw of [null, "", "{", "7", '{"rate":-4,"other":{"9":{"x":-1,"y":"2"}}}', '{"other":null}']) {
      expect(parseDecimoPrefs(raw)).toEqual(clean)
    }
    expect(parseDecimoPrefs('{"rate":9.75,"includeBonuses":true,"other":{"9":{"x":10}}}'))
      .toEqual({ rate: 9.75, includeBonuses: true, other: { 9: { x: 10 } } })
  })

  it("una hoja de PDF por persona y un Excel que cuadra", () => {
    const result = run(company({ employees: [person(), person({ id: "e2", name: "Luis Demo", fixedSalary: 450 })] }), { other: { e1: 12.5 } })
    expect(buildDecimoDoc(result, result.rows, "Empresa").getNumberOfPages()).toBe(2)
    const ws = buildDecimoSheet(result)
    expect(ws.P4.v).toBe(result.totals.net)
    expect(ws.L4.v).toBe(2400 + 12.5 + 3600)
    expect(ws.P1.v).toBe("Neto a pagar")
  })
})
