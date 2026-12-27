import { useState } from "react"
import type { Employee } from "../types"
import { getPeriodDates, periodForDate } from "../store"
import { fmt } from "../utils/calculations"
import { formatDate, todayISO } from "../utils/dates"
import { PAY_UNIT, addPayChange, payAmount } from "../utils/salary"
import type { Pay } from "../utils/salary"
import { Button, Field, Modal, inputNumClass } from "./ui"

const describe = (pay: Pay) => `$${fmt(payAmount(pay))} ${PAY_UNIT[pay.paymentType]}`

/**
 * Pregunta desde cuándo rige un salario cambiado a mano en la ficha. Sin fecha,
 * las quincenas viejas que siguen abiertas se recalcularían con el nuevo.
 */
export default function CambioTarifa({
  before,
  after,
  onSave,
  onCancel,
}: {
  before: Employee
  after: Employee
  onSave: (employee: Employee) => void
  onCancel: () => void
}) {
  const [from, setFrom] = useState(() => getPeriodDates(periodForDate(todayISO())).start)
  const [error, setError] = useState("")

  function save() {
    try {
      onSave(addPayChange(after, { ...after, from, note: "", previous: before }))
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar el cambio.")
    }
  }

  return (
    <Modal
      title="¿Desde cuándo cambia el salario?"
      subtitle={after.name}
      onClose={onCancel}
      width="max-w-md"
      footer={
        <>
          <Button className="flex-1" onClick={onCancel}>Volver</Button>
          <Button variant="primary" className="flex-1" disabled={!from} onClick={save}>
            Guardar con esta fecha
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm text-muted leading-relaxed">
        <p>
          Pasa de <strong className="text-fg">{describe(before)}</strong> a{" "}
          <strong className="text-fg">{describe(after)}</strong>.
        </p>
        <Field label="Gana el nuevo salario desde el">
          <input
            type="date"
            value={from}
            onChange={(e) => { setFrom(e.target.value); setError("") }}
            className={inputNumClass}
          />
        </Field>
        {error && <p className="text-danger font-semibold">{error}</p>}
        {from && <p>Los días anteriores al {formatDate(from)} se siguen pagando a {describe(before)}.</p>}
        <div className="border-t border-line pt-3">
          <p className="mb-2">¿El salario anterior estaba mal escrito? Entonces corrige también las quincenas abiertas de antes. Las cerradas no cambian.</p>
          <Button size="sm" onClick={() => onSave(after)}>Era un error, corregir todo</Button>
        </div>
      </div>
    </Modal>
  )
}
