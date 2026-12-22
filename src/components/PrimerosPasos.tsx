import type { AppData } from "../types"
import Icon from "./Icon"
import { Button, Card } from "./ui"

type Destination = "config" | "empleados" | "registro"

/** Lo que hay que hacer la primera vez. Se marca solo, con los datos reales. */
export function firstSteps(data: AppData) {
  return [
    {
      title: "Ponle nombre a tu empresa",
      desc: "Sale en los comprobantes y reportes",
      action: "Escribir nombre",
      tab: "config" as Destination,
      done: data.companyName.trim() !== "",
    },
    {
      title: "Agrega a tu equipo",
      desc: "Nombre y cuánto gana cada quien; lo demás es opcional",
      action: "Agregar persona",
      tab: "empleados" as Destination,
      done: data.employees.length > 0,
    },
    {
      title: "Anota las horas",
      desc: "Entrada y salida de cada día; el pago se calcula solo",
      action: "Anotar horas",
      tab: "registro" as Destination,
      done: data.timeEntries.length > 0,
    },
  ]
}

export default function PrimerosPasos({
  data,
  onGo,
  onDismiss,
}: {
  data: AppData
  onGo: (tab: Destination) => void
  onDismiss: () => void
}) {
  const steps = firstSteps(data)
  const next = steps.findIndex((s) => !s.done)
  return (
    <Card>
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <h3 className="text-base font-bold text-fg">Empieza en tres pasos</h3>
          <p className="text-xs text-muted mt-0.5">
            Todo se guarda solo. Si te equivocas, usa Deshacer arriba.
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={onDismiss}>
          Ocultar
        </Button>
      </div>
      <ol className="space-y-2">
        {steps.map((s, i) => (
          <li
            key={s.title}
            className={`flex items-center gap-3 rounded-xl p-3 ${i === next ? "bg-brand-soft" : "bg-raised"}`}
          >
            <span
              className={`w-7 h-7 rounded-full grid place-items-center shrink-0 text-xs font-bold ${
                s.done ? "bg-ok-soft text-ok" : i === next ? "bg-brand text-brand-fg" : "bg-sunken text-muted"
              }`}
            >
              {s.done ? <Icon name="check" className="w-4 h-4" /> : i + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-fg">{s.title}</span>
              <span className="block text-xs text-muted">{s.desc}</span>
            </span>
            {!s.done && (
              <Button size="sm" variant={i === next ? "primary" : "secondary"} onClick={() => onGo(s.tab)}>
                {s.action}
              </Button>
            )}
          </li>
        ))}
      </ol>
    </Card>
  )
}
