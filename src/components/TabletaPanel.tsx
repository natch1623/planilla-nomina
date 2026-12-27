import { useState } from "react"
import type { AppData } from "../types"
import { EXIT, pinHash } from "../utils/tableta"
import type { Tableta } from "../utils/tableta"
import { NO_TRIES } from "../utils/pinGuard"
import { Button, Card, CardHeader, Field, Modal, inputNumClass } from "./ui"
import type { Tone } from "./ui"

/** Poner los PIN y dejar este equipo como reloj de marcar. */
export default function TabletaPanel({
  data,
  state,
  onChange,
  blocked,
  warning,
  onNotify,
}: {
  data: AppData
  state: Tableta
  /** Falso si no se pudo guardar en este equipo. */
  onChange: (next: Tableta) => boolean
  /** Por qué no se puede empezar todavía. */
  blocked: string | null
  warning: string | null
  onNotify: (text: string, tone?: Tone) => void
}) {
  const [open, setOpen] = useState(false)
  const [asking, setAsking] = useState<{ owner: string; name: string } | null>(null)
  const people = data.employees.filter((e) => e.active).sort((a, b) => a.name.localeCompare(b.name, "es"))
  const ready = people.filter((e) => state.pins[e.id]).length

  function save(next: Tableta, text?: string) {
    if (!onChange(next)) onNotify("No se pudo guardar en este equipo", "danger")
    else if (text) onNotify(text)
  }

  async function setPin(owner: string, pin: string) {
    const hash = await pinHash(owner, pin)
    const tries = { ...state.tries, [owner]: NO_TRIES }
    save(owner === EXIT ? { ...state, tries, exitPin: hash } : { ...state, tries, pins: { ...state.pins, [owner]: hash } }, "PIN guardado")
    setAsking(null)
  }

  return (
    <Card>
      <CardHeader
        title="Marcar entrada y salida en este equipo"
        subtitle="Deja una tableta a la vista: cada persona toca su nombre, escribe su PIN y la hora queda en el registro diario."
        action={
          <Button size="sm" onClick={() => setOpen((v) => !v)}>
            {open ? "Ocultar" : "Preparar"}
          </Button>
        }
      />
      {open && (
        <div className="space-y-4">
          {warning && <p className="rounded-xl bg-amber-soft text-amber p-3 text-xs">{warning}</p>}
          <ul className="divide-y divide-line border border-line rounded-xl">
            {people.map((e) => (
              <li key={e.id} className="flex items-center gap-2 px-3 py-2">
                <span className="flex-1 min-w-0 text-sm font-semibold text-fg break-words">{e.name}</span>
                {state.pins[e.id] && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      const { [e.id]: _, ...pins } = state.pins
                      save({ ...state, pins }, `${e.name} ya no puede marcar aquí`)
                    }}
                  >
                    Quitar
                  </Button>
                )}
                <Button size="sm" onClick={() => setAsking({ owner: e.id, name: e.name })}>
                  {state.pins[e.id] ? "Cambiar PIN" : "Poner PIN"}
                </Button>
              </li>
            ))}
            {people.length === 0 && <li className="px-3 py-3 text-sm text-muted">Primero agrega a tus colaboradores.</li>}
          </ul>
          <div className="flex items-center gap-2">
            <p className="flex-1 text-xs text-muted">
              <strong className="text-fg">PIN de salida.</strong> Es el del encargado y hace falta para quitar la pantalla. Anótalo: no hay
              otra forma de salir.
            </p>
            <Button size="sm" onClick={() => setAsking({ owner: EXIT, name: "Salida (encargado)" })}>
              {state.exitPin ? "Cambiar" : "Poner PIN"}
            </Button>
          </div>
          <Button
            variant="primary"
            icon="clock"
            className="w-full"
            disabled={ready === 0 || !state.exitPin || blocked !== null}
            onClick={() => save({ ...state, on: true, pending: [] })}
          >
            Empezar a marcar
          </Button>
          <p className="text-xs text-muted">
            {blocked ??
              (ready === 0 || !state.exitPin
                ? "Falta al menos un colaborador con PIN y el PIN de salida."
                : "Los PIN se guardan solo en este equipo. La hora es la de este equipo: revisa que esté correcta.")}
          </p>
        </div>
      )}
      {asking && <AskPin key={asking.owner} name={asking.name} onSave={(pin) => setPin(asking.owner, pin)} onClose={() => setAsking(null)} />}
    </Card>
  )
}

function AskPin({ name, onSave, onClose }: { name: string; onSave: (pin: string) => void; onClose: () => void }) {
  const [pin, setPin] = useState("")
  const [again, setAgain] = useState("")
  const ok = /^\d{4}$/.test(pin) && pin === again
  const field = (label: string, value: string, set: (v: string) => void, focus = false) => (
    <Field label={label}>
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        autoFocus={focus}
        value={value}
        onChange={(e) => set(e.target.value.replace(/\D/g, "").slice(0, 4))}
        placeholder="••••"
        className={inputNumClass}
      />
    </Field>
  )
  return (
    <Modal title="Poner PIN" subtitle={name} onClose={onClose} width="max-w-sm">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (ok) onSave(pin)
        }}
      >
        {field("PIN de 4 dígitos", pin, setPin, true)}
        {field("Repite el PIN", again, setAgain)}
        {again.length === 4 && pin !== again && <p className="text-xs font-semibold text-danger">Los PIN no coinciden.</p>}
        <Button type="submit" variant="primary" className="w-full" disabled={!ok}>
          Guardar PIN
        </Button>
      </form>
    </Modal>
  )
}
