import { useEffect, useRef, useState } from "react"
import type { AppData, Employee } from "../types"
import { EXIT, checkTabletaPin, clock, markState, tabletaPeople } from "../utils/tableta"
import type { Mark, MarkOption, MarkState, Tableta as TabletaState } from "../utils/tableta"
import { initials } from "../utils/calculations"
import { dayNameLong, formatDate } from "../utils/dates"
import { format12h, meridiemOf } from "../utils/timeText"
import Icon from "./Icon"

/** "8:02 a. m.": en un reloj a la vista no puede quedar la duda. */
const clockText = (time: string) =>
  time ? `${format12h(time).replace(/^0/, "")} ${meridiemOf(time)?.toUpperCase() === "PM" ? "p. m." : "a. m."}` : ""

/** Sin tocar nada, vuelve a la lista: nadie deja su pantalla abierta al siguiente. */
const IDLE_MS = 25_000
const DONE_MS = 5_000

type Step =
  | { at: "lista" }
  | { at: "pin"; owner: string; name: string }
  | { at: "marcar"; employee: Employee }
  | { at: "listo"; title: string; detail: string }

/** Pantalla completa para que cada persona marque con su PIN. */
export default function Tableta({
  data,
  companyName,
  state,
  notice,
  onTries,
  onMark,
  onExit,
}: {
  data: AppData
  companyName: string
  state: TabletaState
  /** Aviso sobre la nube, si las marcas no están subiendo. */
  notice: string | null
  onTries: (owner: string, tries: TabletaState["tries"][string]) => void
  /** Devuelve falso si no se pudo anotar. */
  onMark: (mark: Mark) => boolean
  onExit: () => void
}) {
  const [now, setNow] = useState(() => new Date())
  const [step, setStep] = useState<Step>({ at: "lista" })
  const [touched, setTouched] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (step.at === "lista") return
    const timer = setTimeout(() => setStep({ at: "lista" }), step.at === "listo" ? DONE_MS : IDLE_MS)
    return () => clearTimeout(timer)
  }, [step, touched])

  const { date, time } = clock(now)
  const people = tabletaPeople(data, state, date)
  const back = () => setStep({ at: "lista" })

  function mark(employee: Employee, option: MarkOption) {
    // La hora es la del toque, no la de cuando se escribió el PIN.
    const at = clock(new Date())
    const ok = onMark({ employeeId: employee.id, kind: option.kind, date: option.date, time: at.time })
    const first = employee.name.trim().split(/\s+/)[0]
    setStep(
      ok
        ? {
            at: "listo",
            title: `Listo, ${first}`,
            detail: option.kind === "dia" ? "Tu día quedó anotado." : `${option.kind === "entrada" ? "Entrada" : "Salida"} a las ${clockText(at.time)}`,
          }
        : { at: "listo", title: "No se anotó", detail: "Habla con tu encargado." },
    )
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Marcar entrada y salida"
      onPointerDown={() => setTouched((n) => n + 1)}
      onKeyDown={() => setTouched((n) => n + 1)}
      className="min-h-dvh bg-app text-fg flex flex-col select-none"
    >
      <header className="px-6 pt-8 pb-5 text-center">
        <p className="text-sm font-semibold text-muted">{companyName}</p>
        <p className="mt-1 text-6xl font-bold tabular-nums">{clockText(time)}</p>
        <p className="mt-1 text-base text-muted">
          {dayNameLong(date)}, {formatDate(date)}
        </p>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-5 pb-6">
        {step.at === "lista" && (
          <>
            <h1 className="mb-4 text-center text-xl font-bold">Toca tu nombre</h1>
            {people.length === 0 && (
              <p className="text-center text-muted">Nadie tiene PIN todavía. Sal y ponlo en Configuración.</p>
            )}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {people.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => setStep({ at: "pin", owner: e.id, name: e.name })}
                  className="flex items-center gap-3 min-h-18 p-4 text-left rounded-2xl bg-surface border border-line hover:border-brand active:bg-raised"
                >
                  <span className="w-11 h-11 shrink-0 grid place-items-center rounded-full bg-brand-soft text-brand font-bold">
                    {initials(e.name)}
                  </span>
                  <span className="min-w-0 text-lg font-semibold break-words">{e.name}</span>
                </button>
              ))}
            </div>
          </>
        )}

        {step.at === "pin" && (
          <PinPad
            key={step.owner}
            title={step.owner === EXIT ? "PIN del encargado" : step.name}
            onBack={back}
            onSubmit={async (pin) => {
              const result = await checkTabletaPin(state, step.owner, pin, Date.now())
              onTries(step.owner, result.tries)
              if (!result.ok) return result.message
              if (step.owner === EXIT) onExit()
              else {
                const employee = data.employees.find((e) => e.id === step.owner)
                setStep(employee ? { at: "marcar", employee } : { at: "lista" })
              }
              return null
            }}
          />
        )}

        {step.at === "marcar" && (
          <Choose
            employee={step.employee}
            state={markState(data, step.employee, date, time)}
            time={time}
            onPick={(option) => mark(step.employee, option)}
            onBack={back}
          />
        )}

        {step.at === "listo" && (
          <button type="button" onClick={back} className="w-full py-14 text-center" aria-live="polite">
            <span className="block text-4xl font-bold">{step.title}</span>
            <span className="block mt-3 text-2xl text-muted">{step.detail}</span>
            <span className="block mt-8 text-base text-brand font-semibold">Volver</span>
          </button>
        )}
      </main>

      <footer className="px-5 py-4 flex items-center gap-3 text-sm text-muted">
        <span className="flex-1">{notice}</span>
        {step.at === "lista" && (
          <button
            type="button"
            onClick={() => setStep({ at: "pin", owner: EXIT, name: "" })}
            className="px-4 py-3 rounded-xl hover:bg-raised font-semibold"
          >
            Salir
          </button>
        )}
      </footer>
    </div>
  )
}

function Choose({
  employee,
  state,
  time,
  onPick,
  onBack,
}: {
  employee: Employee
  state: MarkState
  time: string
  onPick: (option: MarkOption) => void
  onBack: () => void
}) {
  const label = (o: MarkOption) =>
    o.kind === "dia" ? "Marcar mi día" : o.kind === "entrada" ? `Marcar entrada · ${clockText(time)}` : `Marcar salida · ${clockText(time)}`
  const main = state.options[0]
  return (
    <div className="max-w-md mx-auto text-center">
      <h1 className="text-2xl font-bold">{employee.name}</h1>
      {state.message !== undefined && <p className="mt-4 text-lg text-muted">{state.message}</p>}
      {main?.kind === "salida" && (
        <p className="mt-3 text-lg text-muted">
          Entraste {main.overnight ? "ayer " : ""}a las {clockText(main.since ?? "")} Marca la salida solo al terminar tu jornada, no al
          almuerzo.
        </p>
      )}
      <div className="mt-6 space-y-3">
        {state.options.map((o, i) => (
          <button
            key={`${o.kind}-${o.date}`}
            type="button"
            onClick={() => onPick(o)}
            className={`w-full py-5 rounded-2xl text-xl font-bold ${
              i === 0 ? "bg-brand text-brand-fg hover:bg-brand-hover" : "bg-surface border border-line hover:bg-raised"
            }`}
          >
            {label(o)}
          </button>
        ))}
        <button type="button" onClick={onBack} className="w-full py-4 rounded-2xl text-lg font-semibold text-muted hover:bg-raised">
          Volver
        </button>
      </div>
    </div>
  )
}

function PinPad({
  title,
  onSubmit,
  onBack,
}: {
  title: string
  /** `null` si el PIN sirvió; si no, qué decir. */
  onSubmit: (pin: string) => Promise<string | null>
  onBack: () => void
}) {
  const [pin, setPin] = useState("")
  const [error, setError] = useState("")
  const busy = useRef(false)

  async function press(digit: string) {
    if (busy.current) return
    const next = pin + digit
    setError("")
    setPin(next)
    if (next.length < 4) return
    busy.current = true
    const problem = await onSubmit(next)
    busy.current = false
    if (problem) {
      setError(problem)
      setPin("")
    }
  }

  const erase = () => setPin((p) => p.slice(0, -1))
  // También con teclado, para quien use una computadora en vez de tableta.
  const keys = useRef((_: KeyboardEvent) => {})
  keys.current = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (/^\d$/.test(e.key)) void press(e.key)
    else if (e.key === "Backspace") erase()
    else if (e.key === "Escape") onBack()
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const key = "h-18 rounded-2xl bg-surface border border-line text-2xl font-bold hover:bg-raised active:bg-brand-soft"
  return (
    <div className="max-w-xs mx-auto text-center">
      <h1 className="text-2xl font-bold break-words">{title}</h1>
      <p className="mt-1 text-muted">Escribe {title === "PIN del encargado" ? "el PIN de salida" : "tu PIN"}</p>
      <div className="my-5 flex justify-center gap-4" role="img" aria-label={`${pin.length} de 4 dígitos`}>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={`w-4 h-4 rounded-full border-2 border-brand ${i < pin.length ? "bg-brand" : ""}`} />
        ))}
      </div>
      <p className="min-h-6 mb-3 font-semibold text-danger" role="alert">
        {error}
      </p>
      <div className="grid grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button key={d} type="button" className={key} onClick={() => void press(d)}>
            {d}
          </button>
        ))}
        <button type="button" className={`${key} text-base`} onClick={onBack}>
          Volver
        </button>
        <button type="button" className={key} onClick={() => void press("0")}>
          0
        </button>
        <button type="button" className={`${key} grid place-items-center`} onClick={erase} aria-label="Borrar un dígito">
          <Icon name="chevronLeft" className="w-6 h-6" />
        </button>
      </div>
    </div>
  )
}
