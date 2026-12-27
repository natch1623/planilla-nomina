import { useState } from "react"
import type { ClosedPeriod, Employee, TimeEntry } from "../types"
import { periodForDate, periodKey, periodLabel } from "../store"
import { todayISO } from "../utils/dates"
import { employmentIn } from "../utils/employment"
import { isValidChangeDate } from "../utils/modality"
import { payAt } from "../utils/salary"
import { fmtVacation, vacationStatus } from "../utils/vacations"
import { Button, Field, Modal, inputNumClass } from "./ui"

/** Registra el último día de trabajo de alguien, o solo lo oculta. */
export default function SalidaColaborador({
  employee,
  entries,
  closedPeriods,
  onSave,
  onHide,
  onSettle,
  onClose,
}: {
  employee: Employee
  entries: TimeEntry[]
  closedPeriods: ClosedPeriod[]
  onSave: (endDate: string) => void
  onHide: () => void
  /** Abre el cálculo de la liquidación con la fecha elegida; sin él no se ofrece. */
  onSettle?: (employee: Employee) => void
  onClose: () => void
}) {
  const [date, setDate] = useState(todayISO)
  const beforeStart = !!employee.startDate && date < employee.startDate
  const valid = isValidChangeDate(date) && !beforeStart
  const period = valid ? periodForDate(date) : null
  const range = period && employmentIn({ ...employee, endDate: date }, period)
  const vacation = valid ? vacationStatus({ ...employee, endDate: date }, entries, date) : null
  const isFixed = valid && payAt(employee, date).paymentType === "fixed"
  const closed = !!period && closedPeriods.some((c) => c.key === periodKey(period))

  return (
    <Modal
      title="Registrar salida"
      subtitle={employee.name}
      onClose={onClose}
      width="max-w-sm"
      footer={
        <>
          <Button className="flex-1" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" className="flex-1" disabled={!valid} onClick={() => onSave(date)}>
            Registrar salida
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Último día de trabajo">
          <input
            type="date"
            value={date}
            min={employee.startDate || undefined}
            onChange={(e) => setDate(e.target.value)}
            className={inputNumClass}
          />
        </Field>

        {beforeStart && (
          <p className="text-xs text-danger">La salida no puede ser anterior a su fecha de ingreso.</p>
        )}
        {period && range && (
          <p className="text-xs text-muted leading-relaxed">
            {isFixed ? (
              <>
                En la quincena de {periodLabel(period)} cobrará{" "}
                <strong className="text-fg">
                  {range.days} de {range.totalDays} días
                </strong>{" "}
                de su salario fijo.{" "}
              </>
            ) : (
              "Cobrará lo que tenga anotado hasta ese día. "
            )}
            Después ya no aparecerá en las quincenas nuevas. Su historial se conserva. Las vacaciones,
            el décimo y la prima van aparte, en su liquidación.
          </p>
        )}
        {vacation?.kind === "ok" && vacation.value.balance > 0 && (
          <p className="text-xs text-fg">
            Le quedarían <strong>{fmtVacation(vacation.value.balance)}</strong> de vacaciones sin tomar.
          </p>
        )}
        {closed && (
          <p className="rounded-xl bg-amber-soft text-amber p-3 text-xs">
            Esa quincena ya está cerrada y no cambiará. Para pagarle solo esos días, reábrela y vuelve a
            cerrarla.
          </p>
        )}

        {onSettle && valid && vacation?.kind !== "no-aplica" && (
          <Button size="sm" icon="document" onClick={() => onSettle({ ...employee, endDate: date })}>
            Ver su liquidación
          </Button>
        )}

        <button type="button" onClick={onHide} className="block text-xs font-semibold text-brand hover:underline">
          Solo ocultar, sin fecha de salida
        </button>
      </div>
    </Modal>
  )
}
