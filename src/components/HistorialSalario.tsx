import { useMemo, useState } from "react"
import type { ClosedPeriod, Employee, PayChange, PaymentType } from "../types"
import { periodLabel } from "../store"
import { fmt } from "../utils/calculations"
import { formatDate, todayISO } from "../utils/dates"
import { isValidChangeDate } from "../utils/modality"
import { findPayMismatches } from "../utils/payReview"
import {
  PAY_UNIT,
  addPayChange,
  payAmount,
  payAt,
  payChangeAt,
  removePayChange,
  samePay,
  syncCurrentPay,
  withAmount,
} from "../utils/salary"
import type { NewPayChange, Pay } from "../utils/salary"
import Icon from "./Icon"
import { Badge, Button, Field, IconButton, NumberInput, Segmented, inputClass, inputNumClass } from "./ui"

type Draft = Omit<Employee, "id">

export const PAYMENT_OPTIONS = [
  { value: "hourly" as PaymentType, label: "Por hora" },
  { value: "daily" as PaymentType, label: "Por día" },
  { value: "fixed" as PaymentType, label: "Salario fijo" },
]

export function describePay(p: Pay): string {
  return `$${fmt(payAmount(p))} ${PAY_UNIT[p.paymentType]}`
}

/** «Aumento de $50.00 (16.7 %)» respecto del salario anterior. */
function describeStep(before: Pay | null, after: Pay): { text: string; up: boolean | null } {
  if (!before) return { text: "Salario inicial", up: null }
  if (before.paymentType !== after.paymentType) return { text: "Cambio de método de pago", up: null }
  const diff = payAmount(after) - payAmount(before)
  if (diff === 0) return { text: "Sin cambio", up: null }
  const share = payAmount(before) > 0 ? ` (${((Math.abs(diff) / payAmount(before)) * 100).toFixed(1)} %)` : ""
  return { text: `${diff > 0 ? "Aumento" : "Reducción"} de $${fmt(Math.abs(diff))}${share}`, up: diff > 0 }
}

/** Aplica un cambio sobre el borrador y deja a la vista el salario vigente hoy. */
function applyTo(form: Draft, fn: (e: Employee) => Employee): Draft {
  const { id: _id, ...rest } = syncCurrentPay(fn({ ...form, id: "" }), todayISO())
  return rest
}

/**
 * Aumentos y reducciones dentro de la ficha. Como el historial de modalidad,
 * trabaja sobre el borrador: nada se guarda hasta «Guardar cambios».
 */
export default function HistorialSalario({
  form,
  setForm,
  employeeId,
  closedPeriods,
}: {
  form: Draft
  setForm: React.Dispatch<React.SetStateAction<Draft>>
  employeeId: string
  closedPeriods: ClosedPeriod[]
}) {
  const [editing, setEditing] = useState<PayChange | "new" | null>(null)
  const history = form.payHistory ?? []
  const today = todayISO()
  const inForce = payChangeAt({ ...form, id: "" }, today)
  const mismatches = useMemo(
    () => findPayMismatches({ ...form, id: employeeId }, closedPeriods),
    [form, employeeId, closedPeriods],
  )
  const owed = mismatches.reduce((sum, m) => sum + m.difference, 0)

  return (
    <div className="border border-line rounded-2xl p-4 space-y-3">
      <div className="flex items-start gap-3 flex-wrap">
        <div className="flex-1 min-w-[12rem]">
          <p className="text-xs font-bold text-fg uppercase tracking-wide">Historial de salario</p>
          <p className="text-[0.6875rem] text-muted mt-0.5">
            {history.length === 0
              ? "Sin aumentos ni reducciones: el salario de arriba se usa en todas las quincenas abiertas."
              : "Cada día se paga con el salario en vigor ese día."}
          </p>
        </div>
        {!editing && (
          <Button size="sm" icon="plus" onClick={() => setEditing("new")}>
            Registrar aumento o reducción
          </Button>
        )}
      </div>

      {history.length > 0 && (
        <ol className="space-y-1.5">
          {history
            .map((change, i) => ({ change, step: describeStep(history[i - 1] ?? null, change) }))
            .reverse()
            .map(({ change, step }) => (
              <li key={change.id} className="flex items-center gap-3 bg-raised rounded-xl px-3 py-2">
                <Icon
                  name={step.up === null ? "wallet" : step.up ? "trendUp" : "trendDown"}
                  className={`w-4 h-4 shrink-0 ${
                    step.up === null ? "text-muted" : step.up ? "text-ok" : "text-danger"
                  }`}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-x-2 gap-y-1 flex-wrap text-sm">
                    <span className="font-semibold text-fg">{describePay(change)}</span>
                    <span className="text-xs text-muted">
                      {change.from ? `desde el ${formatDate(change.from)}` : "desde el inicio"}
                    </span>
                    {inForce?.id === change.id && <Badge tone="brand">Vigente</Badge>}
                    {change.from > today && <Badge tone="amber">Programado</Badge>}
                  </div>
                  <div className="text-[0.6875rem] text-muted break-words">
                    {step.text}
                    {change.note && <> · {change.note}</>}
                  </div>
                </div>
                <IconButton
                  icon="edit"
                  tone="brand"
                  label={change.from ? `Editar el salario del ${formatDate(change.from)}` : "Editar el salario inicial"}
                  onClick={() => setEditing(change)}
                />
                {change.from && (
                  <IconButton
                    icon="trash"
                    tone="danger"
                    label={`Quitar el salario del ${formatDate(change.from)}`}
                    onClick={() => {
                      setEditing(null)
                      setForm((f) => applyTo(f, (e) => removePayChange(e, change.id)))
                    }}
                  />
                )}
              </li>
            ))}
        </ol>
      )}

      {editing && (
        <PayChangeForm
          key={editing === "new" ? "new" : editing.id}
          form={form}
          editing={editing === "new" ? null : editing}
          onCancel={() => setEditing(null)}
          onSave={(next) => {
            setForm(next)
            setEditing(null)
          }}
        />
      )}

      {mismatches.length > 0 && (
        <div className="bg-amber-soft rounded-xl p-3 space-y-1.5">
          <p className="flex items-center gap-2 text-xs font-bold text-amber">
            <Icon name="alert" className="w-3.5 h-3.5 shrink-0" />
            {mismatches.length === 1
              ? "1 quincena cerrada se pagó con otro salario"
              : `${mismatches.length} quincenas cerradas se pagaron con otro salario`}
          </p>
          <ul className="text-[0.6875rem] text-fg space-y-0.5">
            {mismatches.map((m) => (
              <li key={m.periodKey}>
                {periodLabel(m.period)}: ganó ${fmt(m.paid)}; con este historial serían ${fmt(m.expected)}.
              </li>
            ))}
          </ul>
          <p className="text-[0.6875rem] text-muted">
            En total, {owed >= 0 ? "se le pagó de menos" : "se le pagó de más"} ${fmt(Math.abs(owed))} antes de
            descuentos. Los cierres no cambian solos: puedes reabrirlos en Configuración → Pagos o arreglar la diferencia
            en una quincena abierta con un ajuste manual.
          </p>
        </div>
      )}
    </div>
  )
}

function PayChangeForm({
  form,
  editing,
  onSave,
  onCancel,
}: {
  form: Draft
  editing: PayChange | null
  onSave: (form: Draft) => void
  onCancel: () => void
}) {
  const asEmployee = { ...form, id: "" }
  const firstChange = (form.payHistory ?? []).length === 0
  const isInitial = editing?.from === ""
  const current = payAt(asEmployee, todayISO())
  const [type, setType] = useState<PaymentType>(editing?.paymentType ?? current.paymentType)
  const [amount, setAmount] = useState(editing ? payAmount(editing) : 0)
  const [from, setFrom] = useState(editing?.from || todayISO())
  const [note, setNote] = useState(editing?.note ?? "")
  // El salario anterior se confirma aquí: la ficha pudo haberse cambiado ya a
  // mano al monto nuevo.
  const [previousAmount, setPreviousAmount] = useState(payAmount(current))

  const next = withAmount(type, amount)
  const previous = withAmount(current.paymentType, previousAmount)
  const dateOk = isInitial || isValidChangeDate(from)

  // Lo que regía justo antes, sin contar la entrada que se está editando.
  const others = (form.payHistory ?? []).filter((c) => c.id !== editing?.id)
  const before = isInitial
    ? null
    : firstChange
      ? previous
      : dateOk
        ? payAt({ ...asEmployee, payHistory: others.filter((c) => c.from !== from) }, from)
        : null

  const change: NewPayChange = {
    ...next,
    from: isInitial ? "" : from,
    note,
    ...(firstChange ? { previous } : {}),
  }

  let result: Draft | null = null
  let problem = ""
  if (!dateOk) problem = "Elige la fecha desde la que se paga."
  else if (!(amount > 0)) problem = "Escribe el nuevo salario."
  else if (firstChange && !(previousAmount > 0)) problem = "Escribe cuánto ganaba antes."
  else if (before && samePay(before, next)) problem = "Ese ya es el salario en vigor en esa fecha."
  else {
    try {
      result = applyTo(form, (e) => addPayChange(e, change, undefined, editing?.id))
    } catch (err) {
      problem = err instanceof Error ? err.message : "No se pudo aplicar el cambio."
    }
  }
  const step = before && amount > 0 ? describeStep(before, next) : null
  const midPeriod = !isInitial && dateOk && !/-(01|16)$/.test(from)

  return (
    <div className="bg-raised rounded-xl p-3 space-y-3">
      <p className="text-xs font-bold text-fg">
        {editing
          ? isInitial
            ? "Editar el salario desde el inicio"
            : `Editar el salario del ${formatDate(editing.from)}`
          : "Nuevo aumento o reducción"}
      </p>

      <Field label="Método de pago">
        <Segmented size="sm" value={type} onChange={setType} options={PAYMENT_OPTIONS} />
      </Field>

      <div className="grid sm:grid-cols-2 gap-3">
        {firstChange && (
          <Field label={`Ganaba antes (USD ${PAY_UNIT[current.paymentType]})`}>
            <NumberInput value={previousAmount} onChange={setPreviousAmount} placeholder="0.00" />
          </Field>
        )}
        <Field label={`${isInitial ? "Salario" : "Nuevo salario"} (USD ${PAY_UNIT[type]})`}>
          <NumberInput value={amount} onChange={setAmount} placeholder="0.00" />
        </Field>
      </div>

      {!isInitial && (
        <Field
          label="Se paga desde el"
          hint={
            midPeriod
              ? type === "fixed"
                ? "Cae a mitad de quincena: el salario de esa quincena se reparte por días."
                : "Cae a mitad de quincena: cada día trabajado se paga con el salario de ese día."
              : "Puede ser una fecha futura o pasada. Las quincenas abiertas se recalculan solas."
          }
        >
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className={`${inputNumClass} w-auto min-w-[11rem]`}
          />
        </Field>
      )}

      <Field label="Nota (opcional)">
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Ej. Aumento anual"
          className={inputClass}
        />
      </Field>

      {(problem || step) && (
        <p
          className={`flex items-center gap-2 text-xs ${
            problem ? "text-amber" : step?.up === null ? "text-muted" : step?.up ? "text-ok" : "text-danger"
          }`}
        >
          {problem && <Icon name="alert" className="w-3.5 h-3.5 shrink-0" />}
          {problem || step?.text}
        </p>
      )}

      <div className="flex gap-2 justify-end">
        <Button size="sm" onClick={onCancel}>
          Cancelar
        </Button>
        <Button size="sm" variant="primary" disabled={!result} onClick={() => result && onSave(result)}>
          {editing ? "Aplicar" : "Agregar al historial"}
        </Button>
      </div>
    </div>
  )
}
