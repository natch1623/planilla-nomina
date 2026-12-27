import { useState } from "react"
import type { Employee, TimeEntry } from "../types"
import { formatDate, todayISO } from "../utils/dates"
import { isValidChangeDate } from "../utils/modality"
import { MAX_ACCUMULATED, fmtVacation, vacationStatus } from "../utils/vacations"
import { Button, Field, NumberInput, inputNumClass } from "./ui"

type Base = Employee["vacationBase"]

/** Sección de la ficha: cuántos días le quedan y de dónde sale la cuenta. */
export default function SaldoVacaciones({
  employee,
  entries,
  onChange,
}: {
  employee: Employee
  entries: TimeEntry[]
  onChange: (base: Base) => void
}) {
  const today = todayISO()
  const [draft, setDraft] = useState<{ date: string; days: number } | null>(null)
  const status = vacationStatus(employee, entries, today)
  if (status.kind === "no-aplica") return null
  const v = status.kind === "ok" ? status.value : null
  const base = employee.vacationBase
  const valid =
    !!draft && isValidChangeDate(draft.date) && draft.date <= today && draft.date >= (employee.startDate || "")

  return (
    <div className="border border-line rounded-2xl p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-fg">Vacaciones</p>
          <p className="text-xs text-muted mt-0.5">
            {status.kind === "sin-ingreso"
              ? "Pon su fecha de ingreso para calcular el saldo."
              : status.kind === "sin-saldo"
                ? "Entró antes de los primeros registros de la aplicación. Indica cuántos días tenía pendientes en una fecha y desde ahí se lleva la cuenta."
                : "30 días por cada once meses trabajados."}
          </p>
        </div>
        {v && (
          <span className={`font-mono font-bold shrink-0 ${v.balance < 0 ? "text-danger" : "text-fg"}`}>
            {fmtVacation(v.balance)}
          </span>
        )}
      </div>

      {v && (
        <p className="text-xs text-muted leading-relaxed">
          {base && v.initial !== 0 && `${fmtVacation(v.initial)} al ${formatDate(base.date)} + `}
          {fmtVacation(v.accrued)} ganados desde el {formatDate(v.from)} − {fmtVacation(v.taken)} tomados
          {v.between > 0 && ` (${v.between} libres en medio de las vacaciones)`}.
          {v.scheduled > 0 && ` Además tiene ${fmtVacation(v.scheduled)} anotados más adelante.`}
        </p>
      )}
      {v && v.balance < 0 && (
        <p className="text-xs text-danger">Ha tomado más días de los que lleva ganados.</p>
      )}
      {v && v.balance > MAX_ACCUMULATED && (
        <p className="text-xs text-amber">
          Pasa de dos períodos ({MAX_ACCUMULATED} días), el máximo que la ley permite acumular.
        </p>
      )}

      {draft ? (
        <div className="space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Días pendientes">
              <NumberInput
                showZero
                max={365}
                value={draft.days}
                onChange={(days) => setDraft({ ...draft, days })}
                className={inputNumClass}
              />
            </Field>
            <Field label="Al terminar el día">
              <input
                type="date"
                value={draft.date}
                min={employee.startDate || undefined}
                max={today}
                onChange={(e) => setDraft({ ...draft, date: e.target.value })}
                className={inputNumClass}
              />
            </Field>
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={!valid}
              onClick={() => {
                onChange(draft)
                setDraft(null)
              }}
            >
              Usar este saldo
            </Button>
            <Button size="sm" onClick={() => setDraft(null)}>
              Cancelar
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <Button size="sm" onClick={() => setDraft(base ?? { date: today, days: 0 })}>
            {base ? "Corregir saldo inicial" : "Poner saldo inicial"}
          </Button>
          {base && (
            <Button size="sm" variant="ghost" onClick={() => onChange(undefined)}>
              Quitar
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
