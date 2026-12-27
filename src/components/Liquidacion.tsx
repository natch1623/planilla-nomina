import { useMemo, useState } from "react"
import type { AppData, Employee } from "../types"
import { periodForDate } from "../store"
import { fmt } from "../utils/calculations"
import { formatDate } from "../utils/dates"
import { loadDecimoOptions, partidaForPeriod } from "../utils/decimo"
import {
  EXIT_REASONS,
  calcLiquidacion,
  loadLiquidacionOptions,
  saveLiquidacionOptions,
} from "../utils/liquidacion"
import type { ExitReason, LiquidacionLine, LiquidacionOptions, SalaryBase } from "../utils/liquidacion"
import { Button, Field, Modal, NumberInput, Toggle, inputClass } from "./ui"
import type { Tone } from "./ui"

const BLOCKED = {
  "sin-ingreso": "Falta su fecha de ingreso, o es posterior a la salida. Corrígela en su ficha.",
  "sin-salida": "Falta su fecha de salida.",
  "no-aplica": "Al salir estaba por servicios profesionales: no genera vacaciones, décimo ni prima.",
}

/** Cálculo de lo que se le debe a quien se va. Consultarlo no cambia la planilla. */
export default function Liquidacion({
  data,
  employee,
  companyId,
  onClose,
  onNotify,
}: {
  data: AppData
  employee: Employee
  companyId: string
  onClose: () => void
  onNotify: (text: string, tone?: Tone) => void
}) {
  const [options, setOptions] = useState(() => loadLiquidacionOptions(companyId, employee.id))
  const [busy, setBusy] = useState(false)
  const result = useMemo(() => {
    const end = employee.endDate ?? ""
    const partida = end ? partidaForPeriod(periodForDate(end)).index : 0
    return calcLiquidacion(data, employee, options, loadDecimoOptions(companyId, partida))
  }, [data, employee, options, companyId])
  const v = result.kind === "ok" ? result.value : null
  const { reason } = options

  function update(patch: Partial<LiquidacionOptions>) {
    const next = { ...options, ...patch }
    setOptions(next)
    if (!saveLiquidacionOptions(companyId, employee.id, next)) {
      onNotify("Este equipo no dejó guardar el ajuste: se perderá al cerrar", "amber")
    }
  }

  function setSalary(key: SalaryBase, amount: number, empty: boolean) {
    const { [key]: _, ...rest } = options.salaries
    update({ salaries: empty ? rest : { ...rest, [key]: amount } })
  }

  async function download() {
    if (!v || !reason) return
    setBusy(true)
    try {
      const { exportLiquidacionPDF } = await import("../utils/exportLiquidacion")
      exportLiquidacionPDF(v, reason, data.companyName)
      onNotify("Liquidación descargada")
    } catch (err) {
      console.error("Falló la liquidación", err)
      onNotify("No se pudo generar el archivo. Intenta de nuevo.", "danger")
    } finally {
      setBusy(false)
    }
  }

  const bases: [SalaryBase, string][] = [["vacaciones", "Para vacaciones"]]
  if (reason && reason !== "fin-contrato") bases.push(["prima", "Para la prima"])
  if (reason === "despido-injustificado") bases.push(["indemnizacion", "Para la indemnización"])

  return (
    <Modal
      title="Liquidación"
      subtitle={v ? `${employee.name} · ${formatDate(v.start)} – ${formatDate(v.end)}` : employee.name}
      onClose={onClose}
      width="max-w-xl"
      footer={
        <Button icon="document" variant="primary" className="flex-1" disabled={busy || !v || !reason} onClick={download}>
          Descargar PDF
        </Button>
      }
    >
      {!v ? (
        <p className="rounded-xl bg-amber-soft text-amber p-3 text-sm">{BLOCKED[result.kind as keyof typeof BLOCKED]}</p>
      ) : (
        <div className="space-y-4">
          <p className="rounded-xl bg-amber-soft text-amber p-3 text-xs">
            <strong>Cálculo por confirmar.</strong> Revísalo con contabilidad antes de pagar o firmar. No cambia la
            planilla.
          </p>

          <Field label="¿Por qué termina?">
            <select
              value={reason ?? ""}
              onChange={(e) => update({ reason: (e.target.value || null) as ExitReason | null, notice: true })}
              className={inputClass}
            >
              <option value="">Elige la causa</option>
              {Object.entries(EXIT_REASONS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </Field>

          {reason === "renuncia" && (
            <Switch
              label="Avisó con 15 días"
              hint="Sin aviso se puede descontar una semana de la prima. Un trabajador técnico avisa con dos meses."
              checked={options.notice}
              onChange={(notice) => update({ notice })}
            />
          )}
          {reason === "despido-injustificado" && (
            <Switch
              label="Se le avisó con 30 días"
              hint="Aplica sobre todo a quien tiene menos de dos años. Sin aviso se pagan esos 30 días."
              checked={options.notice}
              onChange={(notice) => update({ notice })}
            />
          )}

          {v.warnings.length > 0 && (
            <ul className="rounded-xl bg-amber-soft text-amber p-3 text-xs space-y-1">
              {v.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}

          {reason && (
            <div className="border border-line rounded-xl overflow-hidden">
              <Lines lines={v.earnings} />
              {v.deductions.length > 0 && <Lines lines={v.deductions} minus />}
              <div className="flex items-baseline justify-between gap-3 bg-brand-soft text-brand px-3 py-3">
                <span className="text-sm font-bold">Total a pagar</span>
                <span className="text-lg font-bold font-mono tabular-nums">${fmt(v.net)}</span>
              </div>
            </div>
          )}

          {reason && (
            <details className="border border-line rounded-xl p-3" open={v.vacation.suggested === null}>
              <summary className="text-sm font-semibold text-fg cursor-pointer">Datos usados en el cálculo</summary>
              <div className="space-y-4 mt-3">
                <Field
                  label="Días de vacaciones pendientes"
                  hint={
                    v.vacation.suggested === null
                      ? "Su ficha no tiene un saldo."
                      : "Sale de su ficha. Bórralo para volver a ese valor."
                  }
                >
                  <NumberInput
                    showZero
                    max={365}
                    value={v.vacation.days}
                    onChange={(n, empty) => update({ vacationDays: empty ? null : n })}
                  />
                </Field>
                <div className="grid sm:grid-cols-2 gap-3">
                  {bases.map(([key, label]) => (
                    <Field key={key} label={`Salario mensual ${label.toLowerCase()} ($)`} hint={v.salaries[key].source}>
                      <NumberInput
                        value={v.salaries[key].amount}
                        onChange={(n, empty) => setSalary(key, n, empty)}
                      />
                    </Field>
                  ))}
                </div>
                <Switch
                  label="Sumar las vacaciones al décimo"
                  hint="Pregúntale a contabilidad si las incluye."
                  checked={options.vacationInDecimo}
                  onChange={(vacationInDecimo) => update({ vacationInDecimo })}
                />
                {v.loanBalance > 0 && (
                  <Switch
                    label={`Descontar préstamos: $${fmt(v.loanBalance)}`}
                    hint="Confirma antes que la ley y su contrato lo permiten."
                    checked={options.deductLoans}
                    onChange={(deductLoans) => update({ deductLoans })}
                  />
                )}
              </div>
            </details>
          )}

          <p className="text-xs text-muted">
            El salario de sus últimos días se paga en su quincena, no aquí. No calcula el impuesto sobre la renta. Los
            ajustes se guardan solo en este equipo.
          </p>
        </div>
      )}
    </Modal>
  )
}

function Lines({ lines, minus }: { lines: LiquidacionLine[]; minus?: boolean }) {
  return (
    <ul className="divide-y divide-line border-b border-line">
      {lines.map((l) => (
        <li key={l.key} className="flex items-start justify-between gap-3 px-3 py-2.5">
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-fg">{l.label}</span>
            <span className="block text-xs text-muted">{l.detail}</span>
          </span>
          <span className={`font-mono tabular-nums text-sm shrink-0 ${minus ? "text-danger" : "text-fg"}`}>
            {minus && "−"}${fmt(l.amount)}
          </span>
        </li>
      ))}
    </ul>
  )
}

function Switch({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string
  hint: string
  checked: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div>
        <p className="text-sm font-semibold text-fg">{label}</p>
        <p className="text-xs text-muted mt-0.5">{hint}</p>
      </div>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </div>
  )
}
