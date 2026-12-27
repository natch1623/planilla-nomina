import { useMemo, useState } from "react"
import type { AppData, EmployeeSummary } from "../types"
import { periodLabel } from "../store"
import { calcTotals, fmt } from "../utils/calculations"
import { closePayroll } from "../utils/payrollClosure"
import { periodStatus } from "../utils/periodStatus"
import type { PeriodIssue } from "../utils/periodStatus"
import { todayISO } from "../utils/dates"
import Icon from "./Icon"
import { Badge, Button, Card, ConfirmDialog } from "./ui"
import type { Tone } from "./ui"

type Go = (tab: "registro" | "empleados") => void

/** Hasta cuatro nombres y cuántos más hay: la lista completa está a un toque. */
function shortList(items: string[]): string {
  const rest = items.length - 4
  return items.slice(0, 4).join(", ") + (rest > 0 ? ` y ${rest} más` : "")
}

export function CerrarQuincenaDialog({
  data,
  liveSummaries,
  onChange,
  onNotify,
  onClose,
}: {
  data: AppData
  liveSummaries: EmployeeSummary[]
  onChange: (data: AppData) => void
  onNotify: (text: string, tone?: Tone) => void
  onClose: () => void
}) {
  const total = calcTotals(liveSummaries).totalPay
  const { issues } = periodStatus(data, todayISO())
  const partial = liveSummaries.filter((s) => s.employment)
  return (
    <ConfirmDialog
      title={`Cerrar la ${periodLabel(data.currentPeriod)}`}
      message={
        <>
          Se guardará el cálculo actual de{" "}
          <strong className="text-fg">{liveSummaries.length} colaboradores</strong> por un
          total de <strong className="text-fg">${fmt(total)}</strong>. El registro pasará a
          solo lectura y los montos dejarán de cambiar. Puedes reabrirla después.
          {partial.length > 0 && (
            <span className="block mt-3 text-xs">
              <strong className="text-fg">Salario proporcional</strong> por ingreso o salida:{" "}
              {shortList(
                partial.map((s) => `${s.employee.name} (${s.employment?.days} de ${s.employment?.totalDays} días)`),
              )}
              .
            </span>
          )}
          {issues.length > 0 && (
            <span className="block mt-3 rounded-xl bg-amber-soft text-amber p-3 text-xs">
              <strong className="block mb-1">Antes de cerrar, revisa:</strong>
              {issues.map((i) => (
                <span key={i.kind} className="block mt-1">
                  {i.title}: {shortList(i.items)}
                </span>
              ))}
            </span>
          )}
        </>
      }
      confirmLabel={issues.length > 0 ? "Cerrar de todas formas" : "Cerrar quincena"}
      tone="brand"
      onConfirm={() => {
        try {
          onChange(closePayroll(data, liveSummaries))
          onNotify("Quincena cerrada: los montos quedaron congelados")
        } catch (err) {
          onNotify(err instanceof Error ? err.message : "No se pudo cerrar la quincena", "danger")
        }
        onClose()
      }}
      onCancel={onClose}
    />
  )
}

/** Qué falta para pagar esta quincena y cuál es el siguiente paso. */
export default function EstadoQuincena({
  data,
  liveSummaries,
  canClose,
  onGo,
  onChange,
  onNotify,
}: {
  data: AppData
  liveSummaries: EmployeeSummary[]
  canClose: boolean
  onGo: Go
  onChange: (data: AppData) => void
  onNotify: (text: string, tone?: Tone) => void
}) {
  const [closing, setClosing] = useState(false)
  const status = useMemo(() => periodStatus(data, todayISO()), [data])
  if (status.stage === "futura" && status.issues.length === 0) return null

  const count = status.issues.length
  const headline =
    status.stage === "vacia"
      ? "Aún no hay horas en esta quincena"
      : count > 0
        ? `${count} ${count === 1 ? "cosa" : "cosas"} por revisar`
        : status.stage === "lista"
          ? "Todo en orden: lista para cerrar"
          : "Todo en orden hasta hoy"

  return (
    <Card>
      <div className="flex items-center gap-3 flex-wrap">
        <span
          className={`w-10 h-10 rounded-xl grid place-items-center shrink-0 ${
            count > 0 ? "bg-amber-soft text-amber" : "bg-ok-soft text-ok"
          }`}
        >
          <Icon name={count > 0 ? "alert" : "checkCircle"} className="w-5 h-5" />
        </span>
        <div className="min-w-[11rem] flex-1">
          <h3 className="text-sm font-bold text-fg">{headline}</h3>
          <p className="text-xs text-muted mt-0.5">{periodLabel(data.currentPeriod)}</p>
        </div>
        <Button size="sm" icon="calendar" onClick={() => onGo("registro")}>
          Anotar horas
        </Button>
        {canClose && status.stage === "lista" && (
          <Button
            size="sm"
            variant={count === 0 ? "primary" : "secondary"}
            icon="lock"
            onClick={() => setClosing(true)}
          >
            Cerrar quincena
          </Button>
        )}
      </div>

      {count > 0 && (
        <ul className="mt-3 border-t border-line divide-y divide-line">
          {status.issues.map((issue) => (
            <IssueRow key={issue.kind} issue={issue} onGo={onGo} />
          ))}
        </ul>
      )}

      {closing && (
        <CerrarQuincenaDialog
          data={data}
          liveSummaries={liveSummaries}
          onChange={onChange}
          onNotify={onNotify}
          onClose={() => setClosing(false)}
        />
      )}
    </Card>
  )
}

function IssueRow({ issue, onGo }: { issue: PeriodIssue; onGo: Go }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onGo(issue.tab)}
        className="w-full flex items-center gap-3 py-2.5 text-left rounded-lg hover:bg-raised"
      >
        <Badge tone="amber">{issue.items.length}</Badge>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-semibold text-fg">{issue.title}</span>
          <span className="block text-xs text-muted break-words">{shortList(issue.items)}</span>
        </span>
        <Icon name="chevronRight" className="w-4 h-4 text-muted shrink-0" />
      </button>
    </li>
  )
}
