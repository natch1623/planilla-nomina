import { useState } from "react"
import type { Employee, EmployeeCategory, ModalityChange, PayPeriod } from "../types"
import { getPeriodDates, periodLabel } from "../store"
import { fmt } from "../utils/calculations"
import { formatDate, todayISO } from "../utils/dates"
import {
  MODALITY_LABEL,
  MODALITY_SHORT,
  addModalityChange,
  changeAt,
  defaultModality,
  isRedundantChange,
  isValidChangeDate,
  modalityAt,
  removeModalityChange,
} from "../utils/modality"
import type { Modality, ModalityMismatch, ModalitySegment, NewModalityChange } from "../utils/modality"
import Icon from "./Icon"
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  Field,
  IconButton,
  Segmented,
  inputClass,
  inputNumClass,
} from "./ui"

type Draft = Omit<Employee, "id">

const CATEGORY_OPTIONS = [
  { value: "profesional" as EmployeeCategory, label: "Serv. profesionales" },
  { value: "empleado" as EmployeeCategory, label: "Contrato laboral" },
]

function describeRates(m: Modality): string {
  if (m.category === "profesional") {
    return m.socialSecurityRate + m.educationRate > 0
      ? `−${(m.socialSecurityRate + m.educationRate).toFixed(2)}%`
      : "sin descuentos"
  }
  return `SS ${m.socialSecurityRate}% · SE ${m.educationRate}%`
}

/** `1–8 ene` para un tramo de quincena. */
function segmentRange(s: ModalitySegment): string {
  const [, , d1] = s.start.split("-")
  const end = formatDate(s.end).replace(/ \d{4}$/, "")
  return `${parseInt(d1, 10)}–${end}`
}

function describeSegments(segments: ModalitySegment[]): string {
  if (segments.length === 1) return MODALITY_LABEL[segments[0].category]
  return segments.map((s) => `${MODALITY_SHORT[s.category]} ${segmentRange(s)}`).join(" · ")
}

/** Deja la ficha con la modalidad vigente hoy, como hace el guardado. */
function syncDraft(draft: Draft): Draft {
  if (!(draft.modalityHistory ?? []).length) return draft
  return { ...draft, ...modalityAt({ ...draft, id: "" }, todayISO()) }
}

/* ------------------------------------------------------ Panel de la ficha */

type Editing = { mode: "new" } | { mode: "edit"; change: ModalityChange } | null

/**
 * Historial de modalidad dentro de la ficha. Trabaja sobre el borrador del
 * formulario: nada se guarda hasta «Guardar cambios», así que se puede ver
 * qué quincenas cerradas quedarían por revisar antes de confirmar.
 */
export function ModalityHistoryPanel({
  form,
  setForm,
  mismatches,
}: {
  form: Draft
  setForm: React.Dispatch<React.SetStateAction<Draft>>
  mismatches: ModalityMismatch[]
}) {
  const [editing, setEditing] = useState<Editing>(null)
  const history = form.modalityHistory ?? []
  const today = todayISO()
  const inForce = changeAt({ ...form, id: "" }, today)

  return (
    <div className="border border-line rounded-2xl p-4 space-y-3">
      <div className="flex items-start gap-3">
        <div className="flex-1">
          <p className="text-xs font-bold text-fg uppercase tracking-wide">
            Historial de modalidad
          </p>
          <p className="text-[11px] text-muted mt-0.5">
            {history.length === 0
              ? "Sin cambios registrados: la modalidad de arriba se usa en todas las quincenas abiertas."
              : "Cada día se paga con la modalidad en vigor ese día. Si el cambio cae a mitad de quincena, los seguros se reparten por días."}
          </p>
        </div>
        {!editing && (
          <Button size="sm" icon="plus" onClick={() => setEditing({ mode: "new" })}>
            Registrar cambio
          </Button>
        )}
      </div>

      {history.length > 0 && (
        <ol className="space-y-1.5">
          {[...history].reverse().map((change) => (
            <li
              key={change.id}
              className="flex items-center gap-3 bg-raised rounded-xl px-3 py-2"
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  change.category === "profesional" ? "bg-violet" : "bg-ok"
                }`}
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap text-sm">
                  <span className="font-semibold text-fg">
                    {MODALITY_LABEL[change.category]}
                  </span>
                  <span className="text-xs text-muted">
                    {change.from ? `desde el ${formatDate(change.from)}` : "desde el inicio"}
                  </span>
                  {inForce?.id === change.id && <Badge tone="brand">Vigente</Badge>}
                  {change.from > today && <Badge tone="amber">Programado</Badge>}
                </div>
                <div className="text-[11px] text-muted truncate">
                  <span className="font-mono">{describeRates(change)}</span>
                  {change.note && <> · {change.note}</>}
                </div>
              </div>
              <IconButton
                icon="edit"
                tone="brand"
                label={
                  change.from
                    ? `Editar el cambio del ${formatDate(change.from)}`
                    : "Editar la modalidad inicial"
                }
                onClick={() => setEditing({ mode: "edit", change })}
              />
              <IconButton
                icon="trash"
                tone="danger"
                label={
                  change.from
                    ? `Quitar el cambio del ${formatDate(change.from)}`
                    : "Quitar la modalidad inicial"
                }
                onClick={() =>
                  setForm((f) => {
                    const { id: _id, ...rest } = removeModalityChange({ ...f, id: "" }, change.id)
                    return syncDraft(rest)
                  })
                }
              />
            </li>
          ))}
        </ol>
      )}

      {editing && (
        <ModalityChangeForm
          key={editing.mode === "edit" ? editing.change.id : "new"}
          form={form}
          editing={editing.mode === "edit" ? editing.change : null}
          onCancel={() => setEditing(null)}
          onSave={(change, replaceId) => {
            setForm((f) => {
              const { id: _id, ...rest } = addModalityChange({ ...f, id: "" }, change, undefined, replaceId)
              return syncDraft(rest)
            })
            setEditing(null)
          }}
        />
      )}

      {mismatches.length > 0 && (
        <div className="bg-amber-soft rounded-xl p-3 space-y-1.5">
          <p className="flex items-center gap-2 text-xs font-bold text-amber">
            <Icon name="alert" className="w-3.5 h-3.5 shrink-0" />
            {mismatches.length === 1
              ? "1 quincena cerrada no coincide con este historial"
              : `${mismatches.length} quincenas cerradas no coinciden con este historial`}
          </p>
          <ul className="text-[11px] text-fg space-y-0.5">
            {mismatches.map((m) => (
              <li key={m.periodKey}>
                {periodLabel(m.period)}: se descontaron ${fmt(m.registeredDeduction)} de
                seguros; corresponden ${fmt(m.expectedDeduction)} ({describeSegments(m.expected)}).
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-muted">
            Después de guardar, recalcúlalas en Colaboradores → «Quincenas cerradas
            por revisar». Las quincenas abiertas ya se calculan con este historial.
          </p>
        </div>
      )}
    </div>
  )
}

function ModalityChangeForm({
  form,
  editing,
  onSave,
  onCancel,
}: {
  form: Draft
  editing: ModalityChange | null
  onSave: (change: NewModalityChange, replaceId?: string) => void
  onCancel: () => void
}) {
  const asEmployee = { ...form, id: "" }
  const firstChange = (form.modalityHistory ?? []).length === 0
  const isInitial = editing?.from === ""
  const current = modalityAt(asEmployee, todayISO())
  const initialCategory: EmployeeCategory = editing
    ? editing.category
    : current.category === "profesional"
      ? "empleado"
      : "profesional"
  const [next, setNext] = useState<Modality>(editing ?? defaultModality(initialCategory))
  const [from, setFrom] = useState(editing?.from || todayISO())
  const [note, setNote] = useState(editing?.note ?? "")
  // Sin historial, la modalidad anterior se confirma aquí: la ficha pudo
  // haberse cambiado ya a mano y no ser la que de verdad regía antes.
  const [previous, setPrevious] = useState<Modality>(
    form.category === initialCategory ? defaultModality(current.category) : current,
  )

  const effectiveFrom = isInitial ? "" : from
  const change: NewModalityChange = {
    ...next,
    from: effectiveFrom,
    note,
    ...(firstChange ? { previous } : {}),
  }
  const dateOk = isInitial || isValidChangeDate(from)
  const redundant = dateOk && !isInitial && isRedundantChange(asEmployee, change, editing?.id)
  const samePrevious =
    firstChange &&
    previous.category === next.category &&
    previous.socialSecurityRate === next.socialSecurityRate &&
    previous.educationRate === next.educationRate
  const canSave = dateOk && !redundant && !samePrevious
  const midPeriod = !isInitial && dateOk && !/-(01|16)$/.test(from)

  function pickCategory(category: EmployeeCategory) {
    setNext(defaultModality(category))
  }

  function pickPrevious(category: EmployeeCategory) {
    setPrevious(category === form.category ? { ...form, category } : defaultModality(category))
  }

  return (
    <div className="bg-raised rounded-xl p-3 space-y-3">
      <p className="text-xs font-bold text-fg">
        {editing
          ? isInitial
            ? "Editar la modalidad desde el inicio"
            : `Editar el cambio del ${formatDate(editing.from)}`
          : "Nuevo cambio de modalidad"}
      </p>
      <Field label={isInitial ? "Modalidad" : "Nueva modalidad"}>
        <Segmented size="sm" value={next.category} onChange={pickCategory} options={CATEGORY_OPTIONS} />
      </Field>

      {!isInitial && (
        <Field
          label="Entra en vigor el"
          hint={
            midPeriod
              ? "Cae a mitad de quincena: en esa quincena los seguros se aplican solo a los días desde esta fecha."
              : "Puede ser cualquier día, también una fecha pasada: las quincenas abiertas se recalculan solas."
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

      {next.category === "empleado" && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Seguro social (%)">
            <input
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={next.socialSecurityRate}
              onChange={(e) => setNext((n) => ({ ...n, socialSecurityRate: parseFloat(e.target.value) || 0 }))}
              className={inputNumClass}
            />
          </Field>
          <Field label="Seguro educativo (%)">
            <input
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={next.educationRate}
              onChange={(e) => setNext((n) => ({ ...n, educationRate: parseFloat(e.target.value) || 0 }))}
              className={inputNumClass}
            />
          </Field>
        </div>
      )}

      {firstChange && (
        <Field
          label="Antes de esa fecha era"
          hint="Se guarda como la modalidad «desde el inicio», para que los días anteriores se sigan pagando así."
        >
          <Segmented size="sm" value={previous.category} onChange={pickPrevious} options={CATEGORY_OPTIONS} />
        </Field>
      )}

      <Field label="Nota (opcional)">
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Ej. Firmó contrato laboral"
          className={inputClass}
        />
      </Field>

      {(redundant || samePrevious || !dateOk) && (
        <p className="flex items-center gap-2 text-[11px] text-amber">
          <Icon name="alert" className="w-3.5 h-3.5 shrink-0" />
          {!dateOk
            ? "Elige la fecha en que entra en vigor."
            : samePrevious
              ? "La modalidad anterior y la nueva son iguales: no habría ningún cambio."
              : "Esa ya es la modalidad en vigor en esa fecha."}
        </p>
      )}

      <div className="flex gap-2 justify-end">
        <Button size="sm" onClick={onCancel}>
          Cancelar
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={!canSave}
          onClick={() => onSave(change, editing?.id)}
        >
          {editing ? "Aplicar" : "Agregar al historial"}
        </Button>
      </div>
    </div>
  )
}

/* ------------------------------------------------- Revisión de la lista */

/**
 * Quincenas cerradas cuyo descuento no corresponde al historial de
 * modalidad. Cada una se puede recalcular: se reabre y se vuelve a cerrar en
 * un paso, y el cierre anterior queda guardado en el historial de cierres.
 */
export function ModalityReviewCard({
  mismatches,
  onOpenPeriod,
  onRecalculate,
}: {
  mismatches: ModalityMismatch[]
  onOpenPeriod: (period: PayPeriod) => void
  onRecalculate: (period: PayPeriod) => void
}) {
  const [pending, setPending] = useState<ModalityMismatch | null>(null)
  if (mismatches.length === 0) return null
  const samePeriod = pending ? mismatches.filter((m) => m.periodKey === pending.periodKey) : []
  return (
    <Card>
      <CardHeader
        title="Quincenas cerradas por revisar"
        subtitle="Los seguros con que se cerraron no corresponden a la modalidad del historial para ese período."
      />
      <div className="overflow-x-auto -mx-1">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="px-2 py-2 font-semibold">Quincena</th>
              <th className="px-2 py-2 font-semibold">Colaborador</th>
              <th className="px-2 py-2 font-semibold">Se cerró como</th>
              <th className="px-2 py-2 font-semibold">Correspondía</th>
              <th className="px-2 py-2 font-semibold text-right">Desc. registrado</th>
              <th className="px-2 py-2 font-semibold text-right">Desc. correcto</th>
              <th className="px-2 py-2 font-semibold text-right">Diferencia</th>
              <th className="px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {mismatches.map((m) => (
              <tr key={`${m.periodKey}:${m.employeeId}`} className="border-t border-line">
                <td className="px-2 py-2 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => onOpenPeriod(m.period)}
                    className="text-fg hover:text-brand underline underline-offset-2 decoration-line"
                    title="Ver esta quincena en Configuración"
                  >
                    {periodLabel(m.period, true)}
                  </button>
                </td>
                <td className="px-2 py-2 text-fg">{m.employeeName}</td>
                <td className="px-2 py-2 text-muted">{MODALITY_LABEL[m.registered]}</td>
                <td className="px-2 py-2 font-semibold text-fg">{describeSegments(m.expected)}</td>
                <td className="px-2 py-2 text-right font-mono tabular-nums">${fmt(m.registeredDeduction)}</td>
                <td className="px-2 py-2 text-right font-mono tabular-nums">
                  {m.expected.length > 1 ? "≈ " : ""}${fmt(m.expectedDeduction)}
                </td>
                <td
                  className={`px-2 py-2 text-right font-mono tabular-nums font-semibold ${
                    m.difference > 0 ? "text-danger" : "text-ok"
                  }`}
                  title={
                    m.difference > 0
                      ? "Se descontó de menos: el neto pagado fue mayor de lo que correspondía"
                      : "Se descontó de más: el neto pagado fue menor de lo que correspondía"
                  }
                >
                  {m.difference > 0 ? "+" : "−"}${fmt(Math.abs(m.difference))}
                </td>
                <td className="px-2 py-2 text-right">
                  <Button size="sm" variant="primary" onClick={() => setPending(m)}>
                    Recalcular
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-muted mt-3">
        Diferencia = descuento correcto − registrado. En rojo, se descontó de menos;
        en verde, de más. «≈»: la quincena tiene dos modalidades y el monto exacto
        se calcula al recalcular.
      </p>

      {pending && (
        <ConfirmDialog
          title={`Recalcular ${periodLabel(pending.period)}`}
          tone="brand"
          message={
            <>
              Se reabre la quincena del{" "}
              {formatDate(getPeriodDates(pending.period).start)} al{" "}
              {formatDate(getPeriodDates(pending.period).end)} y se vuelve a cerrar
              con la modalidad del historial
              {samePeriod.length > 1
                ? ` (${samePeriod.map((m) => m.employeeName).join(", ")})`
                : ` de ${pending.employeeName}`}
              . Tarifas, horas y ajustes quedan como estaban al cerrarla.
              <br />
              <br />
              El cierre anterior no se borra: queda guardado en el historial de
              cierres. Si ya se pagó, la diferencia de seguros hay que cuadrarla
              aparte.
            </>
          }
          confirmLabel="Recalcular"
          onConfirm={() => {
            onRecalculate(pending.period)
            setPending(null)
          }}
          onCancel={() => setPending(null)}
        />
      )}
    </Card>
  )
}
