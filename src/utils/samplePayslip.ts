import type { AppData, Employee, TimeEntry } from "../types"
import { defaultWeeklySchedule, getPeriodDates } from "../store"
import { calcPeriodSummary, rulesFrom } from "./calculations"
import { datesBetween } from "./dates"
import { buildAllPayslipsDoc } from "./exportPayslip"

/** Comprobantes de personas inventadas, con el diseño de la empresa. */
export function buildSamplePayslip(data: AppData) {
  const { start, end } = getPeriodDates(data.currentPeriod)
  const employee: Employee = {
    id: "ejemplo", name: "Persona de Ejemplo", idNumber: "0-000-0000", position: "Cargo de ejemplo",
    startDate: "2024-01-15", category: "empleado", paymentType: "hourly",
    hourlyRate: 5, dailyRate: 0, fixedSalary: 0, schedule: defaultWeeklySchedule(),
    socialSecurityRate: 9.75, educationRate: 1.25, active: true,
  }
  const professional: Employee = {
    ...employee, id: "ejemplo-2", name: "Profesional de Ejemplo", category: "profesional",
    socialSecurityRate: 0, educationRate: 0,
  }
  // Para recortar se enseñan los dos modelos; en hoja completa basta uno.
  const people = data.payslip.format === "cuartos" ? [employee, professional] : [employee]
  const base: TimeEntry[] = datesBetween(start, end)
    .filter((date) => ![0, 6].includes(new Date(`${date}T12:00:00`).getDay()))
    .map((date, i) => ({
      id: `ejemplo-${date}`, employeeId: employee.id, date, dayType: "trabajo",
      entryTime: "08:00", exitTime: i === 1 ? "19:00" : "17:00",
      lunchBreak: true, lunchDuration: 60, overtimeRate: 1.5, notes: "", attachments: [],
    }))
  const rules = rulesFrom(data)
  const entries = people.flatMap((p) => base.map((e) => ({ ...e, id: `${p.id}-${e.date}`, employeeId: p.id })))
  const summaries = people.map((p) =>
    calcPeriodSummary(p, entries.filter((e) => e.employeeId === p.id), data.currentPeriod, rules),
  )
  return buildAllPayslipsDoc(summaries, data.currentPeriod, data.companyName, entries, [], rules, data.payslip)
}
