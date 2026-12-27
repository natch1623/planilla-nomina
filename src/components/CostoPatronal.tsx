import { useMemo } from "react"
import type { AppData, EmployeeSummary, EmployerCosts } from "../types"
import { MONTHS_ES } from "../store"
import { fmt } from "../utils/calculations"
import {
  employerCost,
  employerCostsFor,
  employerRates,
  legalSocialSecurity,
  monthlyContribution,
  sumEmployerCosts,
} from "../utils/employerCosts"
import { todayISO } from "../utils/dates"
import { Button, Card, CardHeader, Field, NumberInput, Toggle, inputNumClass } from "./ui"

/** Tarjeta de Inicio: cuánto cuesta de verdad la quincena y cuánto va a la CSS. */
export default function CostoPatronal({ data, summaries }: { data: AppData; summaries: EmployeeSummary[] }) {
  const period = data.currentPeriod
  const { rates, cost, month } = useMemo(() => {
    const r = employerRates(employerCostsFor(data, period), period)
    return {
      rates: r,
      cost: sumEmployerCosts(summaries.map((s) => employerCost(s, r))),
      month: monthlyContribution(data, period),
    }
  }, [data, period, summaries])

  const sum = (pick: (s: EmployeeSummary) => number) => summaries.reduce((n, s) => n + pick(s), 0)
  const earned = sum((s) => s.regularPay + s.overtimePay + s.holidayPay)
  const adjustments = sum((s) => s.manualAdjustment || 0)

  return (
    <Card>
      <CardHeader title="Costo para la empresa" subtitle="Lo que se paga además del salario" />
      <dl className="divide-y divide-line text-sm">
        <Row label="Salarios de la quincena" amount={earned} />
        {adjustments !== 0 && <Row label="Bonos y descuentos manuales" amount={adjustments} />}
        <Row label={`Seguro social de la empresa (${rates.socialSecurity}%)`} amount={cost.socialSecurity} />
        <Row label={`Seguro educativo de la empresa (${rates.education}%)`} amount={cost.education} />
        <Row
          label={rates.risk > 0 ? `Riesgos profesionales (${rates.risk}%)` : "Riesgos profesionales"}
          note={rates.risk > 0 ? undefined : "Falta el porcentaje en Configuración"}
          amount={cost.risk}
        />
        <Row label="Costo total de la quincena" amount={earned + adjustments + cost.total} strong />
      </dl>
      <div className="mt-3 rounded-xl bg-sunken p-3">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-xs font-semibold text-fg">
            Para la CSS por {MONTHS_ES[period.month - 1].toLowerCase()} {period.year}
          </p>
          <span className="font-mono font-bold text-fg">${fmt(month.total + month.withheld)}</span>
        </div>
        <p className="mt-1 text-xs text-muted">
          ${fmt(month.total)} de la empresa y ${fmt(month.withheld)} retenidos a los colaboradores, por las dos
          quincenas.
          {month.estimated && " Es un estimado hasta cerrar ambas."}
        </p>
      </div>
      <p className="mt-3 text-xs text-muted">
        No incluye décimo, vacaciones, prima de antigüedad ni impuesto sobre la renta.
      </p>
    </Card>
  )
}

function Row({ label, note, amount, strong }: { label: string; note?: string; amount: number; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <dt className={strong ? "font-bold text-fg" : "text-muted"}>
        {label}
        {note && <span className="block text-xs text-amber">{note}</span>}
      </dt>
      <dd className={`font-mono shrink-0 ${strong ? "font-bold text-fg" : "text-fg"}`}>
        {amount < 0 ? "−" : ""}${fmt(Math.abs(amount))}
      </dd>
    </div>
  )
}

/** Tarjeta de Configuración: encenderlo y ajustar los porcentajes. */
export function AjustesPatronales({ value, onChange }: { value: EmployerCosts; onChange: (v: EmployerCosts) => void }) {
  const legal = legalSocialSecurity(todayISO())
  const set = (patch: Partial<EmployerCosts>) => onChange({ ...value, ...patch })
  return (
    <Card>
      <CardHeader
        title="Costo patronal"
        subtitle="Calcula lo que paga la empresa además del salario. No cambia lo que cobra nadie ni se suma a Contabilidad."
        action={<Toggle checked={value.enabled} onChange={(enabled) => set({ enabled })} label="Mostrar el costo patronal" />}
      />
      {value.enabled && (
        <div className="grid sm:grid-cols-3 gap-4">
          <Field
            label="Seguro social (%)"
            hint={
              value.socialSecurity === null ? (
                "Según la ley: 13.25% hasta febrero de 2027, 14.25% desde marzo de 2027 y 15.25% desde marzo de 2029."
              ) : (
                <>
                  Fijado a mano: no cambiará con la ley.{" "}
                  <Button size="sm" variant="ghost" onClick={() => set({ socialSecurity: null })}>
                    Usar el de ley
                  </Button>
                </>
              )
            }
          >
            <NumberInput
              required
              showZero
              max={100}
              value={value.socialSecurity ?? legal}
              onChange={(n) => set({ socialSecurity: n === legal ? null : n })}
              className={inputNumClass}
            />
          </Field>
          <Field label="Seguro educativo (%)" hint="Lo habitual es 1.5%.">
            <NumberInput
              required
              showZero
              max={100}
              value={value.education}
              onChange={(education) => set({ education })}
              className={inputNumClass}
            />
          </Field>
          <Field
            label="Riesgos profesionales (%)"
            hint="Depende de la actividad de la empresa. Está en la planilla que envías a la CSS."
          >
            <NumberInput
              max={100}
              value={value.risk}
              onChange={(risk) => set({ risk })}
              placeholder="0.00"
              className={inputNumClass}
            />
          </Field>
        </div>
      )}
    </Card>
  )
}
