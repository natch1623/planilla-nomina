import { describe, expect, it } from "vitest"
import type { ClosedPeriod, Employee, EmployeeSummary } from "../types"
import { defaultWeeklySchedule, normalizeData } from "../store"
import { calcPeriodSummaries } from "./calculations"
import { closePayroll, recalculateClosedPeriod } from "./payrollClosure"
import type { PayrollRules } from "./calculations"
import {
  addModalityChange,
  defaultModality,
  employeeForPeriod,
  findModalityMismatches,
  modalitySegments,
  isRedundantChange,
  modalityAt,
  removeModalityChange,
  syncCurrentModality,
} from "./modality"

const RULES: PayrollRules = {
  overtimeThreshold: 8,
  standardDayHours: 8,
  holidayRate: 1.5,
  payVacations: true,
  payHolidays: true,
  paySickLeave: false,
}

/** Colaboradora sintética: servicios profesionales con salario fijo. */
function cecilia(overrides: Partial<Employee> = {}): Employee {
  return {
    id: "c1",
    name: "Colaboradora A",
    idNumber: "",
    position: "",
    startDate: "2026-06-01",
    category: "profesional",
    paymentType: "fixed",
    hourlyRate: 0,
    dailyRate: 0,
    fixedSalary: 500,
    schedule: defaultWeeklySchedule(),
    socialSecurityRate: 0,
    educationRate: 0,
    active: true,
    modalityHistory: [],
    ...overrides,
  }
}

/** Pasa a contrato laboral el 1 de agosto de 2026. */
function withAugustContract(emp = cecilia()): Employee {
  return addModalityChange(emp, {
    ...defaultModality("empleado"),
    from: "2026-08-01",
    note: "Firmó contrato",
  })
}

describe("historial de modalidad", () => {
  it("la primera vez guarda también la modalidad anterior desde el inicio", () => {
    const emp = withAugustContract()
    expect(emp.modalityHistory).toHaveLength(2)
    expect(emp.modalityHistory![0]).toMatchObject({ from: "", category: "profesional", socialSecurityRate: 0 })
    expect(emp.modalityHistory![1]).toMatchObject({ from: "2026-08-01", category: "empleado", socialSecurityRate: 9.75 })
  })

  it("usa la modalidad anterior indicada aunque la ficha ya se haya cambiado a mano", () => {
    const emp = addModalityChange(cecilia({ category: "empleado", socialSecurityRate: 9.75, educationRate: 1.25 }), {
      ...defaultModality("empleado"),
      from: "2026-08-01",
      note: "",
      previous: defaultModality("profesional"),
    })
    expect(modalityAt(emp, "2026-07-16").category).toBe("profesional")
    expect(modalityAt(emp, "2026-08-01").category).toBe("empleado")
  })

  it("acepta cualquier día válido y rechaza fechas imposibles", () => {
    expect(() =>
      addModalityChange(cecilia(), { ...defaultModality("empleado"), from: "2026-08-10", note: "" }),
    ).not.toThrow()
    expect(() =>
      addModalityChange(cecilia(), { ...defaultModality("empleado"), from: "2026-02-30", note: "" }),
    ).toThrow()
  })

  it("cada quincena toma la modalidad en vigor su primer día", () => {
    const emp = withAugustContract()
    expect(employeeForPeriod(emp, { year: 2026, month: 6, half: 1 }).category).toBe("profesional")
    expect(employeeForPeriod(emp, { year: 2026, month: 7, half: 2 }).category).toBe("profesional")
    expect(employeeForPeriod(emp, { year: 2026, month: 8, half: 1 }).category).toBe("empleado")
    expect(employeeForPeriod(emp, { year: 2026, month: 9, half: 2 }).socialSecurityRate).toBe(9.75)
  })

  it("junio y julio sin descuento; desde agosto con seguro social", () => {
    const emp = withAugustContract()
    const julio = calcPeriodSummaries([emp], [], { year: 2026, month: 7, half: 2 }, RULES)[0]
    const agosto = calcPeriodSummaries([emp], [], { year: 2026, month: 8, half: 1 }, RULES)[0]
    expect(julio.socialSecurityDeduction).toBe(0)
    expect(julio.educationDeduction).toBe(0)
    expect(julio.employee.category).toBe("profesional")
    expect(agosto.socialSecurityDeduction).toBeCloseTo(48.75)
    expect(agosto.educationDeduction).toBeCloseTo(6.25)
    expect(agosto.employee.category).toBe("empleado")
  })

  it("la ficha refleja la modalidad vigente hoy, no la programada", () => {
    const emp = withAugustContract()
    expect(syncCurrentModality(emp, "2026-07-20").category).toBe("profesional")
    expect(syncCurrentModality(emp, "2026-08-01").category).toBe("empleado")
  })

  it("un cambio con la misma fecha reemplaza al anterior", () => {
    const emp = addModalityChange(withAugustContract(), {
      ...defaultModality("empleado"),
      socialSecurityRate: 10,
      from: "2026-08-01",
      note: "",
    })
    expect(emp.modalityHistory).toHaveLength(2)
    expect(modalityAt(emp, "2026-08-01").socialSecurityRate).toBe(10)
  })

  it("detecta un cambio que no cambia nada", () => {
    const emp = withAugustContract()
    expect(isRedundantChange(emp, { ...defaultModality("empleado"), from: "2026-09-01", note: "" })).toBe(true)
    expect(isRedundantChange(emp, { ...defaultModality("profesional"), from: "2026-09-01", note: "" })).toBe(false)
  })

  it("quitar el único cambio vacía el historial y deja la modalidad inicial en la ficha", () => {
    const emp = withAugustContract()
    const back = removeModalityChange(emp, emp.modalityHistory![1].id)
    expect(back.modalityHistory).toEqual([])
    expect(back.category).toBe("profesional")
  })

  it("normalizeData conserva el historial y descarta fechas inválidas", () => {
    const emp = withAugustContract()
    const data = normalizeData({
      employees: [{ ...emp, modalityHistory: [...emp.modalityHistory!, { from: "2026-09-31", category: "profesional" }] }],
      timeEntries: [],
    })
    expect(data.employees[0].modalityHistory!.map((c) => c.from)).toEqual(["", "2026-08-01"])
  })

  it("datos anteriores sin historial siguen funcionando igual", () => {
    const data = normalizeData({ employees: [{ name: "X", category: "empleado" }], timeEntries: [] })
    expect(data.employees[0].modalityHistory).toEqual([])
    const p = { year: 2026, month: 6, half: 1 as const }
    expect(employeeForPeriod(data.employees[0], p)).toBe(data.employees[0])
  })
})

function closed(month: number, half: 1 | 2, summary: Partial<EmployeeSummary>): ClosedPeriod {
  const period = { year: 2026, month, half }
  return {
    key: `2026-${String(month).padStart(2, "0")}-${half}`,
    period,
    closedAt: "2026-09-01T00:00:00.000Z",
    summaries: [{ regularPay: 500, socialSecurityDeduction: 0, educationDeduction: 0, ...summary } as EmployeeSummary],
  }
}

describe("revisión de quincenas cerradas", () => {
  const emp = withAugustContract()
  const asProfesional = { ...emp, category: "profesional" as const, socialSecurityRate: 0, educationRate: 0 }
  const asEmpleado = { ...emp, category: "empleado" as const, socialSecurityRate: 9.75, educationRate: 1.25 }

  it("no marca las quincenas que ya cuadran", () => {
    const list = [
      closed(7, 2, { employee: asProfesional }),
      closed(8, 1, { employee: asEmpleado, socialSecurityDeduction: 48.75, educationDeduction: 6.25 }),
    ]
    expect(findModalityMismatches([emp], list)).toEqual([])
  })

  it("marca julio cerrado con descuento y agosto cerrado sin él", () => {
    const list = [
      closed(8, 1, { employee: asProfesional }),
      closed(7, 1, { employee: asEmpleado, socialSecurityDeduction: 48.75, educationDeduction: 6.25 }),
    ]
    const found = findModalityMismatches([emp], list)
    expect(found.map((m) => m.periodKey)).toEqual(["2026-07-1", "2026-08-1"])
    expect(found[0]).toMatchObject({ registered: "empleado", registeredDeduction: 55, expectedDeduction: 0, difference: -55 })
    expect(found[0].expected[0].category).toBe("profesional")
    expect(found[1]).toMatchObject({ registered: "profesional", registeredDeduction: 0, difference: 55 })
    expect(found[1].expectedDeduction).toBeCloseTo(55)
  })

  it("ignora a quien no tiene historial", () => {
    const sinHistorial = cecilia()
    const list = [closed(7, 1, { employee: { ...sinHistorial, category: "empleado" }, socialSecurityDeduction: 48.75 })]
    expect(findModalityMismatches([sinHistorial], list)).toEqual([])
  })
})

describe("cambio a mitad de quincena", () => {
  // Del 2 al 8 de enero servicios profesionales; desde el 9, contrato laboral.
  function enero(overrides: Partial<Employee> = {}): Employee {
    return addModalityChange(cecilia({ startDate: "2027-01-02", ...overrides }), {
      ...defaultModality("empleado"),
      from: "2027-01-09",
      note: "",
      previous: defaultModality("profesional"),
    })
  }
  const q1 = { year: 2027, month: 1, half: 1 as const }
  const q2 = { year: 2027, month: 1, half: 2 as const }

  it("parte la quincena en dos tramos", () => {
    const segs = modalitySegments(enero(), q1)
    expect(segs.map((s) => [s.start, s.end, s.category, s.days])).toEqual([
      ["2027-01-01", "2027-01-08", "profesional", 8],
      ["2027-01-09", "2027-01-15", "empleado", 7],
    ])
    expect(modalitySegments(enero(), q2)).toHaveLength(1)
  })

  it("salario fijo: seguros solo sobre los días con contrato", () => {
    const s = calcPeriodSummaries([enero()], [], q1, RULES)[0]
    expect(s.regularPay).toBeCloseTo(500)
    expect(s.socialSecurityDeduction).toBeCloseTo(500 * (7 / 15) * 0.0975)
    expect(s.educationDeduction).toBeCloseTo(500 * (7 / 15) * 0.0125)
    expect(s.modalityKey).toContain("2027-01-09:empleado")
    // La segunda quincena ya es completa con contrato.
    expect(calcPeriodSummaries([enero()], [], q2, RULES)[0].socialSecurityDeduction).toBeCloseTo(48.75)
  })

  it("pago por hora: seguros solo sobre las horas de los días con contrato", () => {
    const emp = enero({ paymentType: "hourly", hourlyRate: 10, fixedSalary: 0 })
    const day = (date: string) => ({
      id: date, employeeId: "c1", date, dayType: "trabajo" as const, entryTime: "08:00", exitTime: "17:00",
      lunchBreak: true, lunchDuration: 60, overtimeRate: 1.5, notes: "", attachments: [],
    })
    const entries = ["2027-01-05", "2027-01-06", "2027-01-11", "2027-01-12", "2027-01-13"].map(day)
    const s = calcPeriodSummaries([emp], entries, q1, RULES)[0]
    expect(s.regularPay).toBeCloseTo(400) // 5 días × 8 h × $10
    expect(s.socialSecurityDeduction).toBeCloseTo(240 * 0.0975) // solo 3 días con contrato
    expect(s.educationDeduction).toBeCloseTo(240 * 0.0125)
  })

  it("registrar el cambio hoy con fecha pasada recalcula una quincena cerrada", () => {
    const base = normalizeData({ employees: [cecilia({ startDate: "2027-01-02" })], timeEntries: [] })
    const atQ1 = { ...base, currentPeriod: q1 }
    const closedData = closePayroll(atQ1, calcPeriodSummaries(atQ1.employees, [], q1, RULES))
    expect(closedData.closedPeriods[0].summaries[0].socialSecurityDeduction).toBe(0)

    const withHistory = { ...closedData, employees: [enero()] }
    const pending = findModalityMismatches(withHistory.employees, withHistory.closedPeriods)
    expect(pending).toHaveLength(1)
    expect(pending[0].expectedDeduction).toBeCloseTo(500 * (7 / 15) * 0.11)

    const fixed = recalculateClosedPeriod(withHistory, q1)
    const s = fixed.closedPeriods[0].summaries[0]
    expect(s.socialSecurityDeduction).toBeCloseTo(500 * (7 / 15) * 0.0975)
    expect(fixed.closedPeriods[0].revision).toBe(2)
    expect(fixed.payrollArchives).toHaveLength(1)
    expect(fixed.currentPeriod).toEqual(q1)
    expect(findModalityMismatches(fixed.employees, fixed.closedPeriods)).toEqual([])
  })

  it("al recalcular conserva el salario de la foto del cierre", () => {
    const base = normalizeData({ employees: [cecilia({ startDate: "2027-01-02" })], timeEntries: [] })
    const atQ1 = { ...base, currentPeriod: q1 }
    const closedData = closePayroll(atQ1, calcPeriodSummaries(atQ1.employees, [], q1, RULES))
    // Después del cierre le suben el salario y se registra el cambio.
    const later = { ...closedData, employees: [enero({ fixedSalary: 800 })] }
    const s = recalculateClosedPeriod(later, q1).closedPeriods[0].summaries[0]
    expect(s.regularPay).toBeCloseTo(500)
  })

  it("editar la modalidad inicial no pide fecha", () => {
    const emp = enero()
    const initial = emp.modalityHistory![0]
    const edited = addModalityChange(emp, { ...defaultModality("empleado"), socialSecurityRate: 5, from: "", note: "" }, undefined, initial.id)
    expect(edited.modalityHistory).toHaveLength(2)
    expect(edited.modalityHistory![0]).toMatchObject({ from: "", category: "empleado", socialSecurityRate: 5 })
  })

  it("editar un cambio puede moverle la fecha", () => {
    const emp = enero()
    const change = emp.modalityHistory![1]
    const moved = addModalityChange(emp, { ...defaultModality("empleado"), from: "2027-01-12", note: "" }, undefined, change.id)
    expect(moved.modalityHistory!.map((c) => c.from)).toEqual(["", "2027-01-12"])
  })
})

describe("integridad del colaborador", () => {
  it("la modalidad devuelta no trae id ni otros campos del historial", () => {
    const emp = withAugustContract()
    expect(Object.keys(modalityAt(emp, "2026-09-01")).sort()).toEqual(["category", "educationRate", "socialSecurityRate"])
    expect(Object.keys(modalitySegments(emp, { year: 2026, month: 8, half: 1 })[0]).sort()).toEqual(
      ["category", "days", "educationRate", "end", "socialSecurityRate", "start"],
    )
  })

  it("sincronizar o resolver la quincena conserva el id del colaborador", () => {
    const emp = withAugustContract()
    expect(syncCurrentModality(emp, "2026-09-01").id).toBe("c1")
    expect(employeeForPeriod(emp, { year: 2026, month: 8, half: 1 }).id).toBe("c1")
    expect({ ...emp, ...modalityAt(emp, "2026-09-01") }.id).toBe("c1")
  })
})
