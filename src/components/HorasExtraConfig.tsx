import { useMemo } from "react"
import type { AppData } from "../types"
import { periodLabel, periodKey } from "../store"
import { calcPeriodSummaries, calcTotals, fmt, rulesFrom } from "../utils/calculations"
import { Card, CardHeader, Segmented } from "./ui"

type Mode = AppData["overtimeMode"]

const OPTIONS: { value: Mode; label: string }[] = [
  { value: "profesional", label: "Servicio profesional" },
  { value: "legal", label: "Ley de Panamá" },
]

/** Cómo se pagan las horas extra de los empleados, con lo que cambia en la quincena abierta. */
export default function HorasExtraConfig({ data, onChange }: { data: AppData; onChange: (mode: Mode) => void }) {
  const period = data.currentPeriod
  const closed = data.closedPeriods.some((c) => c.key === periodKey(period))
  const legal = data.overtimeMode === "legal"
  const compare = useMemo(
    () =>
      closed
        ? []
        : OPTIONS.map(({ value, label }) => ({
            value,
            label,
            totals: calcTotals(
              calcPeriodSummaries(
                data.employees, data.timeEntries, period,
                { ...rulesFrom(data), overtimeMode: value }, data.loans, data.manualAdjustments,
              ),
            ),
          })),
    [data, period, closed],
  )

  return (
    <Card>
      <CardHeader
        title="Horas extra de los empleados"
        subtitle="Cambia lo que se paga en las quincenas abiertas. Las cerradas no se tocan."
      />
      <Segmented value={data.overtimeMode} onChange={onChange} options={OPTIONS} />

      {legal ? (
        <ul className="mt-3 space-y-1 text-xs text-muted list-disc pl-4">
          <li>Las horas extra y los recargos son salario: pagan seguro social y educativo, y salen en un solo comprobante.</li>
          <li>La extra lleva 25% de día, 50% de noche o en jornada mixta, y 75% si alarga una nocturna.</li>
          <li>Empieza después de 8 horas de día, 7½ en jornada mixta y 7 de noche.</li>
          <li>Lo que pase de 3 horas extra al día o 9 a la semana lleva otro 75%.</li>
          <li>Domingo o día libre según el horario de cada persona: 50% más. Feriado trabajado: 150% más.</li>
        </ul>
      ) : (
        <p className="mt-3 text-xs text-muted">
          Las horas extra se pagan aparte, sin seguro y con el recargo que elijas en cada día. En el formato de 4 por hoja salen en un segundo comprobante.
        </p>
      )}

      {compare.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-xs">
            <caption className="text-left font-semibold text-muted pb-1.5">{periodLabel(period)} con cada opción</caption>
            <thead>
              <tr className="text-left text-muted border-b border-line">
                <th className="py-1.5 pr-3 font-semibold">Opción</th>
                <th className="py-1.5 pr-3 font-semibold text-right">Extras y recargos</th>
                <th className="py-1.5 pr-3 font-semibold text-right">Seguros retenidos</th>
                <th className="py-1.5 font-semibold text-right">Total a pagar</th>
              </tr>
            </thead>
            <tbody>
              {compare.map(({ value, label, totals }) => (
                <tr key={value} className={`border-b border-line text-fg ${value === data.overtimeMode ? "font-bold" : ""}`}>
                  <td className="py-2 pr-3">{label}</td>
                  <td className="num py-2 pr-3 text-right">${fmt(totals.overtimePay + totals.holidayPay)}</td>
                  <td className="num py-2 pr-3 text-right">${fmt(totals.socialSecurity + totals.education)}</td>
                  <td className="num py-2 text-right">${fmt(totals.totalPay)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {legal && (
        <p className="mt-3 text-xs text-amber font-semibold">
          Antes de usarla, revisa el horario de cada persona y confirma el resultado con contabilidad. No calcula horas extra a quien cobra salario fijo o por día, ni el impuesto sobre la renta. Si una semana cae entre dos quincenas, el límite de 9 horas se cuenta por separado en cada una. Tampoco paga como 8 las 7 horas de una jornada nocturna, que la ley pide en algunos casos.
        </p>
      )}
    </Card>
  )
}
