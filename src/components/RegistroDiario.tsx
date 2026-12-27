import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react"
import type { DayType, Employee, Loan, PayPeriod, TimeEntry } from "../types"
import { getPeriodDates } from "../store"
import { loanDeductionFor } from "../utils/loans"
import { daySplit } from "../utils/laborLaw"
import type { PayrollRules } from "../utils/calculations"
import {
  DAY_TYPE_META,
  DAY_TYPES,
  calcPeriodSummary,
  calcWorkedHours,
  fixedDayRate,
  fmt,
  employeesInPeriod,
  fmtHours,
  hoursTowardGoal,
  initials,
  MISSING_TIME_LABEL,
  missingTime,
  recordsHours,
  requiredHoursFor,
  usesSchedule,
} from "../utils/calculations"
import type { MissingTime } from "../utils/calculations"
import {
  flipMeridiem,
  format12h,
  meridiemOf,
  parseTimeText,
} from "../utils/timeText"
import type { Meridiem } from "../utils/timeText"
import { applyEmployeeOrder } from "../utils/employeeOrder"
import OrdenColaboradores from "./OrdenColaboradores"
import {
  datesBetween,
  dayName,
  dayNameLong,
  dayNum,
  formatDate,
  isWeekend,
  todayISO,
} from "../utils/dates"
import { employeeAsOf, employeeOn } from "../utils/salary"
import { scheduleForDate, usualHours } from "../utils/schedule"
import { employedIn, worksOn } from "../utils/employment"
import { holidayFor, holidayName, restedHoliday, unmarkedHolidays } from "../utils/holidays"
import Icon from "./Icon"
import { AttachmentList, AttachmentPicker } from "./Adjuntos"
import { removeAttachment } from "../cloud/attachments"
import LlenadoRapido, { applyFill, resolveFillTargets } from "./LlenadoRapido"
import type { FillOptions } from "./LlenadoRapido"
import {
  NumberInput,
  Button,
  Card,
  EmptyState,
  Field,
  IconButton,
  Segmented,
  Toggle,
  inputClass,
  inputNumClass,
} from "./ui"
import type { Tone } from "./ui"

/**
 * Un día no necesita un álbum: con el certificado y alguna foto extra basta,
 * y el tope evita que un registro engorde sin control.
 */
const MAX_ATTACHMENTS_PER_ENTRY = 3

interface RowTotals {
  days: number
  hours: number
  overtime: number
  pay: number
  /** Horas que debe cumplir en la quincena (salario fijo con control); 0 = sin meta. */
  goal: number
  /** Horas que cuentan para esa meta: trabajadas más vacaciones, feriado e incapacidad. */
  towardGoal: number
}

/** Horas que le faltan para la meta; 0 si la cumplió o no tiene. */
function shortfall(t: RowTotals): number {
  return t.goal > 0 ? Math.max(0, t.goal - t.towardGoal) : 0
}

/** Pagar extras solo aplica por hora: un salario fijo con horas no las cobra. */
function paysOvertime(emp: Employee): boolean {
  return emp.paymentType === "hourly"
}

interface Props {
  employees: Employee[]
  entries: TimeEntry[]
  period: PayPeriod
  rules: PayrollRules
  loans: Loan[]
  readOnly: boolean
  /**
   * Oculta todo monto de dinero. Para el rango Asistencia de la nube, que
   * registra horas sin saber cuánto cobra cada quien (y además recibe los
   * colaboradores sin tarifas, así que los montos serían ceros de todos modos).
   */
  hidePay?: boolean
  onChange: (entries: TimeEntry[]) => void
  /**
   * Guarda la lista de colaboradores con otro orden. Sin ella no se ofrece
   * ordenar (p. ej. a quien entra con permisos limitados).
   */
  onReorder?: (employees: Employee[]) => void
  onNotify: (text: string, tone?: Tone) => void
}

/** Llega a las vistas internas sin pasarlo de mano en mano. */
const HidePay = createContext(false)

/* Clases estáticas: Tailwind no puede generar una clase construida en tiempo de ejecución. */
/* El día trabajado es lo normal y queda discreto; los demás usan los tokens
   `day-*`, más saturados, para que resalten en claro y en oscuro. */
const CELL_BG: Record<DayType, string> = {
  trabajo: "bg-brand-soft",
  feriado: "bg-day-feriado",
  vacaciones: "bg-day-vacaciones",
  incapacidad: "bg-day-incapacidad",
  ausencia: "bg-day-ausencia",
  descanso: "bg-day-descanso",
}

const CELL_FG: Record<DayType, string> = {
  trabajo: "text-brand",
  feriado: "text-day-feriado-fg",
  vacaciones: "text-day-vacaciones-fg",
  incapacidad: "text-day-incapacidad-fg",
  ausencia: "text-day-ausencia-fg",
  descanso: "text-day-descanso-fg",
}

/** Franja superior en la celda de la cuadrícula. */
const CELL_EDGE_TOP: Record<DayType, string> = {
  trabajo: "",
  feriado: "shadow-[inset_0_3px_0_var(--day-feriado-edge)]",
  vacaciones: "shadow-[inset_0_3px_0_var(--day-vacaciones-edge)]",
  incapacidad: "shadow-[inset_0_3px_0_var(--day-incapacidad-edge)]",
  ausencia: "shadow-[inset_0_3px_0_var(--day-ausencia-edge)]",
  descanso: "shadow-[inset_0_3px_0_var(--day-descanso-edge)]",
}

/** Franja lateral en las filas de las vistas por día y por colaborador. */
const CELL_EDGE_LEFT: Record<DayType, string> = {
  trabajo: "",
  feriado: "shadow-[inset_4px_0_0_var(--day-feriado-edge)]",
  vacaciones: "shadow-[inset_4px_0_0_var(--day-vacaciones-edge)]",
  incapacidad: "shadow-[inset_4px_0_0_var(--day-incapacidad-edge)]",
  ausencia: "shadow-[inset_4px_0_0_var(--day-ausencia-edge)]",
  descanso: "shadow-[inset_4px_0_0_var(--day-descanso-edge)]",
}

const CELL_BORDER: Record<DayType, string> = {
  trabajo: "border-brand",
  feriado: "border-day-feriado-edge",
  vacaciones: "border-day-vacaciones-edge",
  incapacidad: "border-day-incapacidad-edge",
  ausencia: "border-day-ausencia-edge",
  descanso: "border-day-descanso-edge",
}

/** El selector de tipo de día trae fondo y borde propios: se imponen con `!`. */
const SELECT_MARK: Record<DayType, string> = {
  trabajo: "",
  feriado: "bg-day-feriado! text-day-feriado-fg! border-day-feriado-edge!",
  vacaciones:
    "bg-day-vacaciones! text-day-vacaciones-fg! border-day-vacaciones-edge!",
  incapacidad:
    "bg-day-incapacidad! text-day-incapacidad-fg! border-day-incapacidad-edge!",
  ausencia: "bg-day-ausencia! text-day-ausencia-fg! border-day-ausencia-edge!",
  descanso: "bg-day-descanso! text-day-descanso-fg! border-day-descanso-edge!",
}

/** Etiqueta del tipo de día con el mismo contraste que la celda. */
function DayTag({ type, short = false }: { type: DayType; short?: boolean }) {
  return (
    <span
      className={`inline-block px-1.5 py-0.5 rounded-md border text-[0.625rem] font-bold leading-none ${CELL_BG[type]} ${CELL_FG[type]} ${CELL_BORDER[type]}`}
    >
      {short ? DAY_TYPE_META[type].short : DAY_TYPE_META[type].label}
    </span>
  )
}

/**
 * Campo de hora que se puede dejar vacío a propósito, con un botón para
 * borrarlo; vacío se pinta en rojo para que se note que el día queda
 * pendiente.
 */
function TimeInput({
  value,
  onChange,
  what,
  autoFocus,
  compact = false,
  disabled = false,
  ariaLabel,
}: {
  value: string
  onChange: (v: string) => void
  what: "entrada" | "salida"
  autoFocus?: boolean
  compact?: boolean
  disabled?: boolean
  ariaLabel?: string
}) {
  // Campo de texto y no el nativo: el nativo sigue el idioma del navegador,
  // no deja escribir "21" para las 9 de la noche y esconde la mañana/tarde.
  // Aquí se escribe como se quiera ("21", "2130", "9:30", "9pm") y se ve en
  // 12 h con su marca AM/PM, que al tocarla pasa a la otra mitad del día.
  const [draft, setDraft] = useState<string | null>(null)
  const [keep, setKeep] = useState<Meridiem | "">("")
  // Lo que había al empezar a escribir: "25" pasa primero por "2", y sin esto
  // quedaba guardado 02:00 aunque la hora escrita no exista.
  const before = useRef(value)
  const meridiem = meridiemOf(value)
  const invalid = draft !== null && parseTimeText(draft, keep) === null
  return (
    <span className="flex items-center gap-1 min-w-0">
      <span className={`relative min-w-0 ${compact ? "" : "flex-1"}`}>
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="hh:mm"
          value={draft ?? format12h(value)}
          disabled={disabled}
          onFocus={(e) => {
            before.current = value
            setKeep(meridiem)
            setDraft(format12h(value))
            e.currentTarget.select()
          }}
          onChange={(e) => {
            setDraft(e.target.value)
            const parsed = parseTimeText(e.target.value, keep)
            if (parsed !== null && parsed !== value) onChange(parsed)
          }}
          onBlur={() => {
            if (invalid) onChange(before.current)
            setDraft(null)
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && draft !== null) {
              // El primer Escape suelta lo escrito; el siguiente cierra el editor.
              e.currentTarget.blur()
              e.stopPropagation()
            }
          }}
          autoFocus={autoFocus}
          title="Escribe la hora como quieras: 21, 2130, 9:30 o 9pm"
          aria-label={
            ariaLabel && meridiem ? `${ariaLabel} (${meridiem})` : ariaLabel
          }
          aria-invalid={!value || invalid || undefined}
          className={`${inputNumClass} ${
            compact ? "w-[5.5rem] py-1 text-xs pr-9" : "py-1.5 min-w-0 pr-12"
          } ${
            invalid
              ? "border-amber! focus:ring-amber-soft!"
              : value
                ? ""
                : "border-danger! bg-danger-soft! text-danger!"
          }`}
        />
        {meridiem && (
          <button
            type="button"
            disabled={disabled}
            // Sin robarle el foco al campo, para seguir escribiendo después.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const flipped = flipMeridiem(value)
              setKeep(meridiemOf(flipped))
              if (draft !== null) setDraft(format12h(flipped))
              onChange(flipped)
            }}
            title={
              disabled
                ? meridiem === "AM"
                  ? "Antes del mediodía"
                  : "Después del mediodía"
                : `Cambiar a ${meridiem === "AM" ? "PM" : "AM"}`
            }
            aria-label={`${meridiem}. Cambiar ${what} a ${
              meridiem === "AM" ? "PM" : "AM"
            }`}
            className={`absolute top-1/2 -translate-y-1/2 rounded-md font-bold tracking-wide disabled:cursor-default ${
              compact
                ? "right-1.5 px-1 py-px text-[0.5625rem]"
                : "right-2 px-1.5 py-0.5 text-[0.6875rem]"
            } ${
              meridiem === "AM"
                ? "bg-amber-soft text-amber enabled:hover:ring-1 enabled:hover:ring-amber"
                : "bg-violet-soft text-violet enabled:hover:ring-1 enabled:hover:ring-violet"
            }`}
          >
            {meridiem}
          </button>
        )}
      </span>
      {!disabled && value && (
        <button
          type="button"
          onClick={() => onChange("")}
          title={`Dejar sin hora de ${what}`}
          aria-label={`Dejar sin hora de ${what}`}
          className="p-0.5 rounded text-subtle hover:text-danger shrink-0"
        >
          <Icon name="x" className="w-3.5 h-3.5" />
        </button>
      )}
    </span>
  )
}

/** Etiqueta corta y llamativa para un día al que le falta una hora. */
const MISSING_SHORT: Record<MissingTime, string> = {
  entrada: "Sin entrada",
  salida: "Sin salida",
  ambas: "Sin horas",
}

/** Texto de la nota de un día, o null si no tiene. */
function noteOf(entry: TimeEntry | null): string | null {
  const note = entry?.notes.trim()
  return note ? note : null
}

/**
 * Esquina doblada en la celda, como un comentario de hoja de cálculo: avisa
 * que el día tiene nota sin competir con las horas ni con las alertas.
 */
function NoteCorner({ note }: { note: string }) {
  return (
    <span
      aria-hidden
      title={note}
      className="absolute top-0 right-0 w-0 h-0 border-t-[8px] border-l-[8px] border-t-amber border-l-transparent"
    />
  )
}

/** Icono pequeño de nota para las vistas en lista. */
function NoteIcon({ note }: { note: string }) {
  return (
    <span title={`Nota: ${note}`} className="inline-flex text-amber shrink-0">
      <Icon name="document" className="w-3.5 h-3.5" />
      <span className="sr-only">Tiene nota: {note}</span>
    </span>
  )
}

/** Hueco de la hora que falta en la celda de la cuadrícula. */
function MissingSlot() {
  return (
    <span className="inline-grid place-items-center w-4 h-4 rounded-full bg-danger text-white font-sans font-black text-[0.625rem] leading-none align-middle">
      !
    </span>
  )
}

function MissingBadge({ missing }: { missing: MissingTime }) {
  return (
    <span
      title={MISSING_TIME_LABEL[missing]}
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-danger text-white text-[0.625rem] font-extrabold uppercase leading-none whitespace-nowrap"
    >
      <Icon name="alert" className="w-3 h-3" strokeWidth={2.5} />
      {MISSING_SHORT[missing]}
    </span>
  )
}

const NO_HOURS = { entryTime: "", exitTime: "", lunchBreak: false }

/**
 * Cambia el tipo de un día. Al pasar a trabajado uno que no tenía horas
 * (feriado, vacaciones…) se proponen las habituales: a quien no se le piden
 * horas, ese día le saldría sin pagar y sin aviso.
 */
function withDayType(entry: TimeEntry, dayType: DayType, employee: Employee, template?: TimeEntry | null): TimeEntry {
  const empty = !entry.entryTime && !entry.exitTime
  return dayType === "trabajo" && entry.dayType !== "trabajo" && empty
    ? { ...entry, ...usualHours(employee, entry.date, template), dayType }
    : { ...entry, dayType }
}

/**
 * Valores iniciales al abrir una celda vacía.
 *
 * Prioridad: el horario habitual del colaborador para ese día de la semana →
 * el último día que registró → el estándar. Con el horario definido, registrar
 * un día normal se reduce a un clic y confirmar.
 */
function blankEntry(
  employee: Employee,
  date: string,
  template?: TimeEntry | null,
): TimeEntry {
  // En un feriado lo normal es no trabajar: se anota sin horas.
  const holiday = !!holidayFor(employee, date)
  const hours = usualHours(employee, date, template)
  return {
    id: "",
    employeeId: employee.id,
    date,
    dayType: holiday ? "feriado" : "trabajo",
    ...hours,
    ...(holiday ? NO_HOURS : {}),
    // Sin recargo por omisión: una hora extra se paga igual que una regular
    // salvo que se elija otro multiplicador a mano.
    overtimeRate: template?.overtimeRate ?? 1,
    notes: "",
    attachments: [],
  }
}

export default function RegistroDiario({
  employees,
  entries,
  period,
  rules,
  loans,
  readOnly,
  hidePay = false,
  onChange,
  onReorder,
  onNotify,
}: Props) {
  const [ordering, setOrdering] = useState(false)
  const { start, end } = getPeriodDates(period)
  const { year, month, half } = period
  const dates = useMemo(() => datesBetween(start, end), [start, end])
  const periodEntries = useMemo(
    () => entries.filter((e) => e.date >= start && e.date <= end),
    [entries, start, end],
  )
  // Los desactivados siguen apareciendo en las quincenas donde tienen horas,
  // para que su registro no se pierda de vista ni de la planilla.
  const activeEmployees = useMemo(
    // Con el salario y la modalidad de esta quincena, no los de hoy.
    () => employeesInPeriod(employees, periodEntries, { year, month, half }).map((e) => employeeAsOf(e, { year, month, half })),
    [employees, periodEntries, year, month, half],
  )
  // El llenado rápido solo crea días nuevos: no tiene sentido para quien ya
  // no trabaja aquí.
  const fillableEmployees = useMemo(
    () => activeEmployees.filter((e) => employedIn(e, { year, month, half })),
    [activeEmployees, year, month, half],
  )

  const [view, setView] = useState<"grid" | "day" | "employee">(() =>
    typeof window !== "undefined" &&
    window.matchMedia("(max-width: 767px)").matches
      ? "day"
      : "grid",
  )
  const [target, setTarget] = useState<{
    employeeId: string
    date: string
    rect: DOMRect | null
  } | null>(null)
  const [fillFor, setFillFor] = useState<string[] | null>(null)
  const [selectedDate, setSelectedDate] = useState(() => {
    const today = todayISO()
    return today >= start && today <= end ? today : start
  })
  const [selectedEmployeeId, setSelectedEmployeeId] = useState("")

  useEffect(() => {
    // Al cambiar de quincena el día seleccionado debe caer dentro del nuevo rango.
    setSelectedDate((d) => (d >= start && d <= end ? d : start))
  }, [start, end])

  useEffect(() => {
    // El colaborador elegido puede desactivarse o borrarse desde otra pestaña;
    // sin este ajuste la vista se quedaría mirando a alguien que ya no está.
    setSelectedEmployeeId((id) =>
      activeEmployees.some((e) => e.id === id)
        ? id
        : (activeEmployees[0]?.id ?? ""),
    )
  }, [activeEmployees])

  const entryMap = useMemo(() => {
    const m = new Map<string, TimeEntry>()
    for (const e of entries) m.set(`${e.employeeId}|${e.date}`, e)
    return m
  }, [entries])

  const getEntry = (employeeId: string, date: string) =>
    entryMap.get(`${employeeId}|${date}`) ?? null

  function previousEntry(employeeId: string, date: string): TimeEntry | null {
    const i = dates.indexOf(date)
    for (let k = i - 1; k >= 0; k--) {
      const prev = getEntry(employeeId, dates[k])
      if (prev && usesSchedule(prev.dayType)) return prev
    }
    return null
  }

  function saveEntry(draft: TimeEntry) {
    const existing = getEntry(draft.employeeId, draft.date)
    const full: TimeEntry = {
      ...draft,
      id: existing?.id ?? crypto.randomUUID(),
    }
    onChange(
      existing
        ? entries.map((e) => (e.id === full.id ? full : e))
        : [...entries, full],
    )
    setTarget(null)
  }

  function deleteEntry(employeeId: string, date: string) {
    const existing = getEntry(employeeId, date)
    if (existing) onChange(entries.filter((e) => e.id !== existing.id))
    setTarget(null)
  }

  /**
   * Crea el registro de un día con los valores que ya se pueden deducir
   * —horario habitual, o el último día trabajado— sin abrir el editor.
   *
   * Es lo que hace útil la vista por colaborador: recorrer la quincena de un
   * tirón sin un diálogo por día. Lo fino (almuerzo, recargo, nota) sigue
   * estando en el editor completo.
   */
  function createEntry(employeeId: string, date: string) {
    const emp = activeEmployees.find((e) => e.id === employeeId)
    if (!emp) return
    saveEntry(blankEntry(emp, date, previousEntry(employeeId, date)))
  }

  function handleFill(opts: FillOptions) {
    const targets = resolveFillTargets(fillableEmployees, dates, opts)
    const result = applyFill(entries, targets, opts)
    onChange(result.entries)
    setFillFor(null)
    const parts = [
      result.created ? `${result.created} creados` : "",
      result.updated ? `${result.updated} actualizados` : "",
      result.skipped ? `${result.skipped} respetados` : "",
    ].filter(Boolean)
    onNotify(parts.join(" · ") || "Sin cambios")
  }

  const holidays = dates.filter(holidayName)
  const unmarked = useMemo(
    () => unmarkedHolidays(activeEmployees, periodEntries, dates),
    [activeEmployees, periodEntries, dates],
  )

  function markHolidays() {
    onChange([
      ...entries,
      ...unmarked.map(({ employee, date }) => ({ ...blankEntry(employee, date), id: crypto.randomUUID() })),
    ])
    onNotify(`Feriado anotado a ${unmarked.length === 1 ? "1 persona" : `${unmarked.length} personas`}`)
  }

  function clearRow(employeeId: string) {
    onChange(
      entries.filter(
        (e) =>
          !(e.employeeId === employeeId && e.date >= start && e.date <= end),
      ),
    )
    onNotify("Fila vaciada", "amber")
  }

  // El pago se calcula con la misma función que usa la planilla real, así el
  // total que se ve aquí mientras se registra nunca puede divergir del que
  // sale en el Dashboard para el mismo período.
  const totalsFor = useMemo(() => {
    const map = new Map<string, RowTotals>()
    for (const emp of activeEmployees) {
      const summary = calcPeriodSummary(
        emp,
        periodEntries,
        period,
        rules,
        loanDeductionFor(emp.id, period, loans),
      )
      map.set(emp.id, {
        days: summary.daysWorked,
        hours: summary.regularHours + summary.overtimeHours,
        overtime: summary.overtimeHours,
        pay: summary.totalPay,
        goal: requiredHoursFor(emp),
        towardGoal: hoursTowardGoal(summary),
      })
    }
    return map
  }, [activeEmployees, periodEntries, rules, period, loans])

  // Días a los que les falta la entrada o la salida. No suman horas, así que
  // si se olvidan la quincena se paga de menos: se listan arriba de todo.
  const pending = useMemo(() => {
    const byId = new Map(activeEmployees.map((e) => [e.id, e]))
    const list: { employee: Employee; date: string; missing: MissingTime }[] = []
    for (const entry of periodEntries) {
      const emp = byId.get(entry.employeeId)
      if (!emp || !recordsHours(emp)) continue
      const missing = missingTime(entry)
      if (missing) list.push({ employee: emp, date: entry.date, missing })
    }
    return list.sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.employee.name.localeCompare(b.employee.name),
    )
  }, [activeEmployees, periodEntries])

  if (activeEmployees.length === 0) {
    return (
      <EmptyState
        icon="users"
        title="No hay colaboradores activos"
        message="Agrega colaboradores en la pestaña Colaboradores para empezar a registrar horas."
      />
    )
  }

  return (
    <HidePay.Provider value={hidePay}>
    <div className="space-y-4">
      {/* Encabezado */}
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-fg">
            Registro quincenal
          </h2>
          <p className="text-sm text-muted mt-1">
            {formatDate(start)} — {formatDate(end)} ·{" "}
            {readOnly
              ? "Quincena cerrada (solo lectura)"
              : "Clic en cualquier celda, o flechas y Enter con el teclado"}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {onReorder && fillableEmployees.length > 1 && (
            <Button icon="sort" onClick={() => setOrdering(true)}>
              Ordenar
            </Button>
          )}
          <Segmented
            value={view}
            onChange={setView}
            size="sm"
            options={[
              {
                value: "grid",
                label: <Icon name="grid" className="w-4 h-4" />,
                title: "Vista cuadrícula",
              },
              {
                value: "day",
                label: <Icon name="list" className="w-4 h-4" />,
                title: "Vista por día",
              },
              {
                value: "employee",
                label: <Icon name="users" className="w-4 h-4" />,
                title: "Vista por colaborador",
              },
            ]}
          />
          {!readOnly && (
            <Button
              variant="primary"
              icon="bolt"
              onClick={() => setFillFor(fillableEmployees.map((e) => e.id))}
            >
              Llenado rápido
            </Button>
          )}
        </div>
      </div>

      <Legend />

      {holidays.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-day-feriado-edge bg-day-feriado px-4 py-2.5 text-xs text-day-feriado-fg">
          <span className="min-w-0 flex-1">
            <strong>{holidays.length === 1 ? "Feriado" : "Feriados"}:</strong>{" "}
            {holidays.map((d) => `${dayName(d)} ${dayNum(d)}, ${holidayName(d)}`).join(" · ")}
          </span>
          {!readOnly && unmarked.length > 0 && (
            <Button size="sm" onClick={markHolidays}>
              Marcar no trabajado ({unmarked.length})
            </Button>
          )}
        </div>
      )}

      {pending.length > 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border-2 border-danger bg-danger-soft px-4 py-3"
        >
          <span className="flex items-center gap-2 text-sm font-bold text-danger">
            <Icon name="alert" className="w-5 h-5 shrink-0" strokeWidth={2.4} />
            {pending.length === 1
              ? "1 día sin hora de entrada o salida"
              : `${pending.length} días sin hora de entrada o salida`}
            <span className="font-normal text-xs">
              · no suman horas hasta completarlos
            </span>
          </span>
          <span className="flex flex-wrap gap-1.5">
            {pending.slice(0, 8).map((p) => (
              <button
                key={`${p.employee.id}|${p.date}`}
                disabled={readOnly}
                onClick={() =>
                  setTarget({
                    employeeId: p.employee.id,
                    date: p.date,
                    rect: null,
                  })
                }
                title={MISSING_TIME_LABEL[p.missing]}
                className="px-2 py-1 rounded-lg bg-surface border border-danger text-[0.6875rem] font-semibold text-fg hover:bg-danger hover:text-white disabled:hover:bg-surface disabled:hover:text-fg"
              >
                {p.employee.name.split(" ")[0]} · {dayName(p.date)}{" "}
                {dayNum(p.date)} ·{" "}
                <span className="font-bold">
                  {MISSING_SHORT[p.missing].toLowerCase()}
                </span>
              </button>
            ))}
            {pending.length > 8 && (
              <span className="px-2 py-1 text-[0.6875rem] font-semibold text-danger">
                y {pending.length - 8} más
              </span>
            )}
          </span>
        </div>
      )}

      {view === "grid" ? (
        <GridView
          employees={activeEmployees}
          dates={dates}
          getEntry={getEntry}
          totalsFor={totalsFor}
          rules={rules}
          readOnly={readOnly}
          onOpen={(employeeId, date, rect) =>
            setTarget({ employeeId, date, rect })
          }
          onFillRow={(id) => setFillFor([id])}
          onClearRow={clearRow}
        />
      ) : view === "day" ? (
        <DayView
          employees={activeEmployees}
          dates={dates}
          selectedDate={selectedDate}
          onSelectDate={setSelectedDate}
          getEntry={getEntry}
          rules={rules}
          readOnly={readOnly}
          onOpen={(employeeId, date) =>
            setTarget({ employeeId, date, rect: null })
          }
        />
      ) : (
        <EmployeeView
          employees={activeEmployees}
          selectedId={selectedEmployeeId}
          onSelect={setSelectedEmployeeId}
          dates={dates}
          getEntry={getEntry}
          totals={totalsFor.get(selectedEmployeeId)}
          rules={rules}
          readOnly={readOnly}
          onOpen={(employeeId, date) =>
            setTarget({ employeeId, date, rect: null })
          }
          onCreate={createEntry}
          onUpdate={saveEntry}
          onDelete={deleteEntry}
          onFill={(id) => setFillFor([id])}
          onClear={clearRow}
        />
      )}

      {target && !readOnly && (
        <EntryEditor
          key={`${target.employeeId}|${target.date}`}
          employee={employeeOn(activeEmployees.find((e) => e.id === target.employeeId)!, target.date)}
          date={target.date}
          existing={getEntry(target.employeeId, target.date)}
          previous={previousEntry(target.employeeId, target.date)}
          anchorRect={target.rect}
          rules={rules}
          onSave={saveEntry}
          onNotify={onNotify}
          onDelete={() => deleteEntry(target.employeeId, target.date)}
          onClose={() => setTarget(null)}
        />
      )}

      {ordering && onReorder && (
        <OrdenColaboradores
          employees={fillableEmployees}
          onClose={() => setOrdering(false)}
          onSave={(ids) => {
            onReorder(applyEmployeeOrder(employees, ids))
            setOrdering(false)
            onNotify("Orden de colaboradores guardado")
          }}
        />
      )}

      {fillFor && !readOnly && (
        <LlenadoRapido
          employees={fillableEmployees}
          dates={dates}
          entries={entries.filter((e) => e.date >= start && e.date <= end)}
          preselected={fillFor}
          onApply={handleFill}
          legalOvertime={rules.overtimeMode === "legal"}
          onClose={() => setFillFor(null)}
        />
      )}
    </div>
    </HidePay.Provider>
  )
}

/* --------------------------------------------------------------- Leyenda */

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.6875rem] text-muted">
      {DAY_TYPES.map((t) => (
        <span key={t} className="flex items-center gap-1.5">
          <span
            className={`w-3.5 h-3.5 rounded-sm border-2 ${CELL_BG[t]} ${CELL_BORDER[t]}`}
          />
          {DAY_TYPE_META[t].label}
        </span>
      ))}
      <span className="flex items-center gap-1.5">
        <span className="w-3 h-3 rounded-sm bg-weekend border border-line" />
        Día libre según su horario
      </span>
      <span className="flex items-center gap-1.5">
        <span className="text-amber font-bold">+extra</span>
        supera la jornada
      </span>
      <span className="flex items-center gap-1.5">
        <span className="relative w-3.5 h-3.5 rounded-sm bg-raised border border-line overflow-hidden">
          <span className="absolute top-0 right-0 w-0 h-0 border-t-[6px] border-l-[6px] border-t-amber border-l-transparent" />
        </span>
        Tiene nota
      </span>
    </div>
  )
}

/* ------------------------------------------------------------- Cuadrícula */

interface GridProps {
  employees: Employee[]
  dates: string[]
  getEntry: (employeeId: string, date: string) => TimeEntry | null
  totalsFor: Map<string, RowTotals>
  rules: PayrollRules
  readOnly: boolean
  onOpen: (employeeId: string, date: string, rect: DOMRect) => void
  onFillRow: (employeeId: string) => void
  onClearRow: (employeeId: string) => void
}

function GridView({
  employees,
  dates,
  getEntry,
  totalsFor,
  rules,
  readOnly,
  onOpen,
  onFillRow,
  onClearRow,
}: GridProps) {
  const hidePay = useContext(HidePay)
  const bodyRef = useRef<HTMLTableSectionElement>(null)
  const today = todayISO()

  function focusCell(r: number, c: number) {
    const el = bodyRef.current?.querySelector<HTMLButtonElement>(
      `[data-cell="${r}-${c}"]`,
    )
    el?.focus()
    el?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }

  /* La cuadrícula es una hoja de cálculo: se navega con flechas, no con 60 tabulaciones. */
  function onKeyDown(e: React.KeyboardEvent) {
    const cell = (e.target as HTMLElement).dataset.cell
    if (!cell) return
    const [r, c] = cell.split("-").map(Number)
    let nr = r
    let nc = c
    switch (e.key) {
      case "ArrowRight":
        nc += 1
        break
      case "ArrowLeft":
        nc -= 1
        break
      case "ArrowDown":
        nr += 1
        break
      case "ArrowUp":
        nr -= 1
        break
      case "Home":
        nc = 0
        break
      case "End":
        nc = dates.length - 1
        break
      case "PageUp":
        nr = 0
        break
      case "PageDown":
        nr = employees.length - 1
        break
      default:
        return
    }
    e.preventDefault()
    focusCell(
      Math.max(0, Math.min(employees.length - 1, nr)),
      Math.max(0, Math.min(dates.length - 1, nc)),
    )
  }

  return (
    // overflow-clip (no hidden) para que la tarjeta no sea un contenedor de
    // scroll: así el encabezado de la tabla puede pegarse a la ventana.
    <Card padded={false} className="overflow-clip">
      {/* En pantallas anchas la quincena completa cabe y el encabezado se pega
          debajo de la barra superior al bajar. En pantallas angostas la tabla
          se desplaza dentro de su propio marco y el encabezado se pega arriba
          de ese marco. */}
      <div className="overflow-auto max-h-[calc(100dvh-var(--app-header-h,0px)-1rem)] xl:overflow-visible xl:max-h-none">
        <table className="border-collapse w-full table-fixed min-w-[1180px]">
          <caption className="sr-only-focusable">
            Registro de horas por colaborador y día de la quincena
          </caption>
          <colgroup>
            <col className="w-[176px]" />
            {dates.map((d) => (
              <col key={d} />
            ))}
            <col className="w-[96px]" />
          </colgroup>
          <thead className="sticky top-0 xl:top-[var(--app-header-h,0px)] z-30 shadow-[0_1px_0_var(--color-line)]">
            <tr className="bg-nav">
              <th
                scope="col"
                className="sticky left-0 z-20 bg-nav px-3 py-2 text-left border-r border-nav-line"
              >
                <span className="text-[0.625rem] font-bold text-nav-muted uppercase tracking-widest">
                  Colaborador
                </span>
              </th>
              {dates.map((d) => (
                <th
                  key={d}
                  scope="col"
                  title={holidayName(d) ?? undefined}
                  className={`px-0 py-1.5 text-center border-r border-nav-line ${
                    isWeekend(d) ? "bg-nav-raised" : ""
                  }`}
                >
                  <div
                    className={`text-xs font-bold font-mono ${
                      d === today ? "text-brand" : "text-nav-fg"
                    }`}
                  >
                    {dayNum(d)}
                    {holidayName(d) && <span className="text-violet" aria-label={`, feriado: ${holidayName(d)}`}>•</span>}
                  </div>
                  <div className="text-[0.625rem] font-medium text-nav-muted">
                    {dayName(d)}
                  </div>
                </th>
              ))}
              <th
                scope="col"
                className="sticky right-0 z-20 bg-nav-raised px-2 py-2 text-center border-l border-nav-line"
              >
                <span className="text-[0.625rem] font-bold text-nav-muted uppercase tracking-widest">
                  Total
                </span>
              </th>
            </tr>
            <tr className="bg-raised border-b border-line">
              <th className="sticky left-0 z-20 bg-raised px-4 py-1 border-r border-line" />
              {dates.map((d) => (
                <th
                  key={d}
                  className={`px-0 py-1 border-r border-line ${
                    isWeekend(d) ? "bg-weekend" : ""
                  }`}
                >
                  <div className="grid grid-cols-2 text-[0.5625rem] font-bold uppercase">
                    <span className="text-center border-r border-line text-ok">
                      Entr.
                    </span>
                    <span className="text-center text-danger">Sal.</span>
                  </div>
                </th>
              ))}
              <th className="sticky right-0 z-20 bg-raised border-l border-line" />
            </tr>
          </thead>

          <tbody ref={bodyRef} onKeyDown={onKeyDown}>
            {employees.map((emp, ri) => {
              const totals = totalsFor.get(emp.id) ?? {
                days: 0,
                hours: 0,
                overtime: 0,
                pay: 0,
                goal: 0,
                towardGoal: 0,
              }
              // Por día y salario fijo comparten vista de cuadrícula: las horas
              // no son lo que determina el pago, así que no hay nada que
              // mostrar en esa columna más que el tipo de día. Salvo un
              // salario fijo al que se le controla la jornada.
              const hidesHours = !recordsHours(emp)
              const missingHours = shortfall(totals)
              const rowBg = ri % 2 === 1 ? "bg-raised" : "bg-surface"
              const pendingCount = hidesHours
                ? 0
                : dates.filter((d) => {
                    const e = getEntry(emp.id, d)
                    return !!e && !!missingTime(e)
                  }).length
              return (
                <tr key={emp.id} className="border-b border-line group/row">
                  <th
                    scope="row"
                    className={`sticky left-0 z-10 px-2.5 py-2 text-left border-r border-line ${rowBg}`}
                  >
                    <div className="flex items-center gap-2 relative">
                      <span
                        className={`w-6 h-6 rounded-full shrink-0 grid place-items-center text-white text-[0.5625rem] font-bold ${
                          emp.category === "profesional" ? "bg-violet" : "bg-ok"
                        }`}
                      >
                        {initials(emp.name)}
                      </span>
                      <span
                        className="text-[0.8125rem] font-semibold text-fg leading-tight line-clamp-2 break-words min-w-0"
                        title={emp.name}
                      >
                        {emp.name}
                        {!emp.active && (
                          <span className="block text-[0.625rem] font-medium text-subtle">
                            {emp.endDate ? `Salió el ${dayNum(emp.endDate)}/${emp.endDate.slice(5, 7)}` : "Inactivo"}
                          </span>
                        )}
                      </span>
                      {!readOnly && (
                        // Flotan sobre el nombre al pasar el mouse para no
                        // quitarle ancho a la columna.
                        <span className="absolute right-0 top-1/2 -translate-y-1/2 flex rounded-md bg-surface shadow-card opacity-0 pointer-events-none group-hover/row:opacity-100 group-hover/row:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto transition-opacity">
                          {(emp.active || emp.endDate) && (
                            <button
                              onClick={() => onFillRow(emp.id)}
                              title={`Llenar la quincena de ${emp.name}`}
                              aria-label={`Llenar la quincena de ${emp.name}`}
                              className="p-1 rounded text-muted hover:text-brand"
                            >
                              <Icon name="bolt" className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() => onClearRow(emp.id)}
                            title={`Vaciar la quincena de ${emp.name}`}
                            aria-label={`Vaciar la quincena de ${emp.name}`}
                            className="p-1 rounded text-muted hover:text-danger"
                          >
                            <Icon name="trash" className="w-3.5 h-3.5" />
                          </button>
                        </span>
                      )}
                    </div>
                  </th>

                  {dates.map((d, ci) => {
                    const entry = getEntry(emp.id, d)
                    const worked = entry ? calcWorkedHours(entry) : null
                    const isOver =
                      !!worked &&
                      paysOvertime(emp) &&
                      daySplit(entry!, emp, rules).overtime > 0
                    // Un día libre según el horario del colaborador se atenúa
                    // igual que el fin de semana: así un martes libre por
                    // horario especial se distingue de un martes sin registrar.
                    const offDuty = !scheduleForDate(emp, d) || !worksOn(emp, d)
                    const bg = entry
                      ? `${CELL_BG[entry.dayType]} ${CELL_EDGE_TOP[entry.dayType]}`
                      : offDuty
                        ? "bg-weekend"
                        : rowBg
                    // Un feriado trabajado muestra horas como un día normal;
                    // sin la etiqueta solo el fondo lo distinguiría.
                    const tagged =
                      !!entry &&
                      entry.dayType !== "trabajo" &&
                      usesSchedule(entry.dayType) &&
                      !restedHoliday(entry) &&
                      !hidesHours
                    const missing =
                      entry && !hidesHours ? missingTime(entry) : null
                    const note = noteOf(entry)

                    return (
                      <td
                        key={d}
                        className={`p-0 border-r border-line ${
                          missing
                            ? "bg-danger-soft shadow-[inset_0_0_0_2px_var(--color-danger)]"
                            : bg
                        }`}
                      >
                        <button
                          data-cell={`${ri}-${ci}`}
                          disabled={readOnly}
                          onClick={(e) =>
                            onOpen(
                              emp.id,
                              d,
                              e.currentTarget.getBoundingClientRect(),
                            )
                          }
                          aria-label={`${emp.name}, ${dayNameLong(d)} ${dayNum(d)}${
                            entry
                              ? `: ${DAY_TYPE_META[entry.dayType].label}${
                                  missing ? `, ${MISSING_TIME_LABEL[missing].toLowerCase()}` : ""
                                }${note ? `, nota: ${note}` : ""}`
                              : ": sin registro"
                          }`}
                          title={
                            [
                              missing ? MISSING_TIME_LABEL[missing] : "",
                              note ? `Nota: ${note}` : "",
                            ]
                              .filter(Boolean)
                              .join("\n") || undefined
                          }
                          className="relative w-full h-full px-0 py-1.5 block scroll-mt-[calc(var(--app-header-h,0px)+4rem)] scroll-mb-4 scroll-ml-[176px] scroll-mr-[96px] cursor-pointer disabled:cursor-default hover:ring-2 hover:ring-inset hover:ring-brand focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
                        >
                          {note && <NoteCorner note={note} />}
                          {entry && usesSchedule(entry.dayType) && !restedHoliday(entry) && !hidesHours ? (
                            <span className="grid grid-cols-2">
                              <span className="text-center text-[0.625rem] font-mono font-semibold tracking-tighter text-ok border-r border-line">
                                {entry.entryTime || <MissingSlot />}
                              </span>
                              <span className="text-center text-[0.625rem] font-mono font-semibold tracking-tighter text-danger">
                                {entry.exitTime || <MissingSlot />}
                              </span>
                            </span>
                          ) : entry ? (
                            // Por día o salario fijo (o tipo de día sin
                            // horario): un recuadro con la etiqueta, igual que
                            // ausencia, vacaciones, etc. — no hay horas que
                            // mostrar.
                            // Con 15 días en pantalla la columna es angosta:
                            // la abreviatura cabe, el color y el título dicen
                            // el resto.
                            <span
                              title={DAY_TYPE_META[entry.dayType].label}
                              className={`block text-[0.625rem] font-extrabold uppercase ${CELL_FG[entry.dayType]}`}
                            >
                              {DAY_TYPE_META[entry.dayType].short}
                            </span>
                          ) : (
                            <span className="grid grid-cols-2 text-[0.6875rem] text-subtle">
                              <span className="text-center border-r border-line">
                                —
                              </span>
                              <span className="text-center">—</span>
                            </span>
                          )}
                          {!hidesHours && (
                            <span className="block text-[0.5625rem] font-bold h-3 leading-3 mt-0.5">
                              {missing && (
                                <span className="uppercase text-danger">
                                  {missing === "ambas"
                                    ? "Sin horas"
                                    : `Falta ${missing === "entrada" ? "entr." : "sal."}`}
                                </span>
                              )}
                              {!missing && tagged && entry && (
                                <span
                                  className={`uppercase mr-1 ${CELL_FG[entry.dayType]}`}
                                >
                                  {DAY_TYPE_META[entry.dayType].short}
                                </span>
                              )}
                              {isOver && (
                                <span className="text-amber">+extra</span>
                              )}
                              {worked?.crossesMidnight && (
                                <span className="text-violet ml-1">↷</span>
                              )}
                            </span>
                          )}
                        </button>
                      </td>
                    )
                  })}

                  <td className="sticky right-0 z-10 px-1.5 py-2 text-center border-l border-line bg-sunken">
                    {hidesHours ? (
                      <>
                        <div className="text-xs font-mono font-bold text-fg">
                          {totals.days > 0 ? (
                            `${totals.days} d`
                          ) : (
                            <span className="text-subtle">—</span>
                          )}
                        </div>
                        {!hidePay && (
                          <div className="text-[0.625rem] font-mono font-bold text-ok">
                            {totals.pay > 0 ? `$${fmt(totals.pay)}` : "—"}
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <div className="text-xs font-mono font-bold text-fg">
                          {totals.hours > 0 ? (
                            fmtHours(totals.hours)
                          ) : (
                            <span className="text-subtle">—</span>
                          )}
                          {totals.goal > 0 && (
                            <span className="text-[0.625rem] font-semibold text-muted">
                              {" "}/ {fmtHours(totals.goal)}
                            </span>
                          )}
                        </div>
                        {totals.goal > 0 && (
                          <div
                            className={`text-[0.625rem] font-bold ${
                              missingHours > 0 ? "text-amber" : "text-ok"
                            }`}
                            title={
                              missingHours > 0
                                ? `Le faltan ${fmtHours(missingHours)} para las ${fmtHours(totals.goal)} de la quincena`
                                : "Cumplió las horas de la quincena"
                            }
                          >
                            {missingHours > 0
                              ? `faltan ${fmtHours(missingHours)}`
                              : "✓ cumplidas"}
                          </div>
                        )}
                        <div className="text-[0.625rem] text-muted">
                          {totals.days > 0 ? `${totals.days} d` : "—"}
                          {totals.overtime > 0 && (
                            <span className="text-amber font-bold">
                              {" "}
                              · {fmtHours(totals.overtime)} ex
                            </span>
                          )}
                        </div>
                        {!hidePay && (
                          <div className="text-[0.625rem] font-mono font-bold text-ok">
                            {totals.pay > 0 ? `$${fmt(totals.pay)}` : "—"}
                          </div>
                        )}
                        {pendingCount > 0 && (
                          <div
                            className="mt-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-danger text-white text-[0.5625rem] font-extrabold uppercase leading-none"
                            title={`${pendingCount} ${pendingCount === 1 ? "día" : "días"} sin hora de entrada o salida`}
                          >
                            <Icon name="alert" className="w-2.5 h-2.5" strokeWidth={3} />
                            {pendingCount} pend.
                          </div>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

/* ------------------------------------------------------------ Vista día */

function DayView({
  employees,
  dates,
  selectedDate,
  onSelectDate,
  getEntry,
  rules,
  readOnly,
  onOpen,
}: {
  employees: Employee[]
  dates: string[]
  selectedDate: string
  onSelectDate: (d: string) => void
  getEntry: (employeeId: string, date: string) => TimeEntry | null
  rules: PayrollRules
  readOnly: boolean
  onOpen: (employeeId: string, date: string) => void
}) {
  const today = todayISO()

  return (
    <div className="space-y-3">
      <div
        className="flex gap-1.5 overflow-x-auto pb-1"
        role="tablist"
        aria-label="Días de la quincena"
      >
        {dates.map((d) => {
          const active = d === selectedDate
          return (
            <button
              key={d}
              role="tab"
              aria-selected={active}
              onClick={() => onSelectDate(d)}
              className={`shrink-0 w-12 py-1.5 rounded-xl border text-center ${
                active
                  ? "bg-brand text-brand-fg border-brand"
                  : isWeekend(d)
                    ? "bg-weekend border-line text-muted"
                    : "bg-surface border-line text-muted hover:border-line-strong"
              }`}
            >
              <div
                className={`text-sm font-bold font-mono ${
                  !active && d === today ? "text-brand" : ""
                }`}
              >
                {dayNum(d)}
              </div>
              <div className="text-[0.625rem]">{dayName(d)}</div>
            </button>
          )
        })}
      </div>

      <Card padded={false}>
        <div className="px-4 py-3 border-b border-line">
          <h3 className="text-sm font-bold text-fg">
            {dayNameLong(selectedDate)} {dayNum(selectedDate)}
          </h3>
          <p className="text-xs text-muted">
            {holidayName(selectedDate) && <strong className="text-violet">Feriado: {holidayName(selectedDate)} · </strong>}
            {employees.length} colaboradores activos
          </p>
        </div>
        <ul>
          {employees.map((emp) => {
            const entry = getEntry(emp.id, selectedDate)
            // Por día y salario fijo comparten esta vista: ninguno paga por
            // hora, así que no hay horas que calcular ni mostrar.
            const hidesHours = !recordsHours(emp)
            const worked = entry && !hidesHours ? calcWorkedHours(entry) : null
            const isOver =
              !!worked && paysOvertime(emp) && daySplit(entry!, emp, rules).overtime > 0
            const missing = entry && !hidesHours ? missingTime(entry) : null
            return (
              <li
                key={emp.id}
                className={`border-b border-line last:border-0 ${
                  missing
                    ? "bg-danger-soft shadow-[inset_4px_0_0_var(--color-danger)]"
                    : entry && entry.dayType !== "trabajo"
                    ? `${CELL_BG[entry.dayType]} ${CELL_EDGE_LEFT[entry.dayType]}`
                    : ""
                }`}
              >
                <button
                  disabled={readOnly}
                  onClick={() => onOpen(emp.id, selectedDate)}
                  className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-fg/5 disabled:hover:bg-transparent"
                >
                  <span
                    className={`w-9 h-9 rounded-full shrink-0 grid place-items-center text-white text-xs font-bold ${
                      emp.category === "profesional" ? "bg-violet" : "bg-ok"
                    }`}
                  >
                    {initials(emp.name)}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-fg min-w-0">
                      <span className="truncate">{emp.name}</span>
                      {noteOf(entry) && <NoteIcon note={noteOf(entry)!} />}
                    </span>
                    <span className="block text-xs text-muted font-mono">
                      {entry && usesSchedule(entry.dayType) && !restedHoliday(entry) && !hidesHours
                        ? `${entry.entryTime || "--:--"} → ${entry.exitTime || "--:--"}${
                            entry.lunchBreak
                              ? ` · ${entry.lunchDuration}m almuerzo`
                              : ""
                          }`
                        : entry
                          ? `${DAY_TYPE_META[entry.dayType].label}${restedHoliday(entry) ? " no trabajado" : ""}`
                          : "Sin registro"}
                    </span>
                  </span>
                  <span className="text-right shrink-0">
                    {missing ? (
                      <MissingBadge missing={missing} />
                    ) : entry && hidesHours ? (
                      // Sin horas que mostrar: un recuadro con el tipo de día,
                      // igual que el resto de la app.
                      <DayTag type={entry.dayType} short />
                    ) : worked && worked.total > 0 ? (
                      <>
                        {entry && entry.dayType !== "trabajo" && (
                          <span className="block mb-0.5">
                            <DayTag type={entry.dayType} short />
                          </span>
                        )}
                        <span className="block text-sm font-mono font-bold text-fg">
                          {fmtHours(worked.total)}
                        </span>
                        {isOver && (
                          <span className="block text-[0.625rem] font-bold text-amber">
                            +extra
                          </span>
                        )}
                      </>
                    ) : entry ? (
                      <DayTag type={entry.dayType} short />
                    ) : (
                      <span className="text-subtle text-lg leading-none">
                        +
                      </span>
                    )}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </Card>
    </div>
  )
}

/* -------------------------------------------------- Vista por colaborador */

interface EmployeeViewProps {
  employees: Employee[]
  selectedId: string
  onSelect: (id: string) => void
  dates: string[]
  getEntry: (employeeId: string, date: string) => TimeEntry | null
  totals: RowTotals | undefined
  rules: PayrollRules
  readOnly: boolean
  onOpen: (employeeId: string, date: string) => void
  onCreate: (employeeId: string, date: string) => void
  onUpdate: (entry: TimeEntry) => void
  onDelete: (employeeId: string, date: string) => void
  onFill: (employeeId: string) => void
  onClear: (employeeId: string) => void
}

/**
 * Un colaborador, la quincena completa, editable en la misma fila.
 *
 * La cuadrícula sirve para ver a todo el equipo de un vistazo y la vista por
 * día para pasar lista, pero ninguna sirve para sentarse a cargar el mes de una
 * persona: eso obligaba a abrir un diálogo por cada día. Aquí la entrada y la
 * salida se escriben directo en la fila y se guardan al momento; el editor
 * completo sigue a un clic para el almuerzo, el recargo o una nota.
 */
function EmployeeView({
  employees,
  selectedId,
  onSelect,
  dates,
  getEntry,
  totals,
  rules,
  readOnly,
  onOpen,
  onCreate,
  onUpdate,
  onDelete,
  onFill,
  onClear,
}: EmployeeViewProps) {
  const hidePay = useContext(HidePay)
  const today = todayISO()
  const index = employees.findIndex((e) => e.id === selectedId)
  const employee = employees[index]

  if (!employee) return null

  // Por día y salario fijo no pagan por hora: pedir entrada y salida ahí solo
  // agrega ruido, igual que en la vista por día.
  const hidesHours = !recordsHours(employee)
  const registered = dates.filter((d) => getEntry(employee.id, d)).length
  const goal = totals?.goal ?? 0
  const missingHours = totals ? shortfall(totals) : 0

  return (
    <div className="space-y-3">
      {/* Selector y resumen del colaborador */}
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`w-10 h-10 rounded-full shrink-0 grid place-items-center text-white text-sm font-bold ${
              employee.category === "profesional" ? "bg-violet" : "bg-ok"
            }`}
          >
            {initials(employee.name)}
          </span>

          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <button
              onClick={() => onSelect(employees[index - 1].id)}
              disabled={index <= 0}
              aria-label="Colaborador anterior"
              className="p-1.5 rounded-lg text-muted hover:bg-raised disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <Icon name="chevronLeft" className="w-4 h-4" />
            </button>
            <select
              value={selectedId}
              onChange={(e) => onSelect(e.target.value)}
              aria-label="Colaborador"
              className={`${inputClass} font-semibold min-w-0 flex-1`}
            >
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
            <button
              onClick={() => onSelect(employees[index + 1].id)}
              disabled={index >= employees.length - 1}
              aria-label="Colaborador siguiente"
              className="p-1.5 rounded-lg text-muted hover:bg-raised disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <Icon name="chevronRight" className="w-4 h-4" />
            </button>
          </div>

          {!readOnly && (
            <div className="flex items-center gap-2">
              {(employee.active || employee.endDate) && (
                <Button size="sm" icon="bolt" onClick={() => onFill(employee.id)}>
                  Llenado rápido
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onClear(employee.id)}
                className="text-danger hover:bg-danger-soft"
              >
                Vaciar
              </Button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3">
          {[
            { label: "Días registrados", value: `${registered}/${dates.length}` },
            { label: "Días pagados", value: String(totals?.days ?? 0) },
            {
              label: "Horas",
              value:
                goal > 0
                  ? `${fmtHours(totals?.hours ?? 0)} / ${fmtHours(goal)}`
                  : fmtHours(totals?.hours ?? 0),
            },
            { label: "Neto", value: `$${fmt(totals?.pay ?? 0)}` },
          ]
            .filter((t) => !hidePay || t.label !== "Neto")
            .map((t) => (
            <div key={t.label} className="rounded-xl bg-raised px-3 py-2">
              <div className="text-[0.625rem] font-bold text-muted uppercase tracking-wide">
                {t.label}
              </div>
              <div className="text-sm font-bold text-fg font-mono tabular-nums">
                {t.value}
              </div>
            </div>
          ))}
        </div>

        {goal > 0 && (
          <GoalBar
            goal={goal}
            done={totals?.towardGoal ?? 0}
            missing={missingHours}
            leave={(totals?.towardGoal ?? 0) - (totals?.hours ?? 0)}
          />
        )}
      </Card>

      <Card padded={false}>
        <ul>
          {dates.map((date) => {
            const entry = getEntry(employee.id, date)
            const planned = worksOn(employee, date) ? scheduleForDate(employee, date) : null
            const schedule = entry ? usesSchedule(entry.dayType) : false
            const worked = entry && schedule ? calcWorkedHours(entry) : null
            const isOver =
              !!worked &&
              paysOvertime(employee) &&
              daySplit(entry!, employee, rules).overtime > 0
            const missing = entry && !hidesHours ? missingTime(entry) : null

            const update = (patch: Partial<TimeEntry>) => {
              if (entry) onUpdate({ ...entry, ...patch })
            }

            return (
              <li
                key={date}
                className={`flex items-center gap-3 px-3 py-2 border-b border-line last:border-0 ${
                  missing
                    ? "bg-danger-soft shadow-[inset_4px_0_0_var(--color-danger)]"
                    : entry
                    ? `${CELL_BG[entry.dayType]} ${CELL_EDGE_LEFT[entry.dayType]}`
                    : isWeekend(date)
                      ? "bg-weekend"
                      : ""
                }`}
              >
                {/* Día */}
                <div className="w-12 shrink-0 text-center">
                  <div
                    className={`text-sm font-bold font-mono ${
                      date === today ? "text-brand" : "text-fg"
                    }`}
                  >
                    {dayNum(date)}
                  </div>
                  <div className="text-[0.625rem] text-muted">{dayName(date)}</div>
                </div>

                {/* Registro */}
                {!entry ? (
                  <div className="flex-1 flex items-center gap-2 min-w-0">
                    <span className="text-xs text-subtle truncate">
                      {holidayFor(employee, date)
                        ? `Sin registro · feriado: ${holidayFor(employee, date)}`
                        : planned
                        ? `Sin registro · habitual ${planned.entryTime}–${planned.exitTime}`
                        : "Sin registro · día libre según su horario"}
                    </span>
                    {!readOnly && (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon="plus"
                        className="ml-auto"
                        onClick={() => onCreate(employee.id, date)}
                      >
                        Registrar
                      </Button>
                    )}
                  </div>
                ) : (
                  <div className="flex-1 flex flex-wrap items-center gap-2 min-w-0">
                    <select
                      value={entry.dayType}
                      disabled={readOnly}
                      onChange={(e) => onUpdate(withDayType(entry, e.target.value as DayType, employee))}
                      aria-label={`Tipo de día ${dayNum(date)}`}
                      className={`${inputClass} w-auto py-1 text-xs font-bold ${
                        entry.dayType === "trabajo"
                          ? CELL_FG.trabajo
                          : SELECT_MARK[entry.dayType]
                      }`}
                    >
                      {DAY_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {DAY_TYPE_META[t].label}
                        </option>
                      ))}
                    </select>

                    {schedule && !hidesHours && !restedHoliday(entry) ? (
                      <>
                        <TimeInput
                          compact
                          value={entry.entryTime}
                          disabled={readOnly}
                          onChange={(v) => update({ entryTime: v })}
                          what="entrada"
                          ariaLabel={`Entrada ${dayNum(date)}`}
                        />
                        <span className="text-subtle text-xs">→</span>
                        <TimeInput
                          compact
                          value={entry.exitTime}
                          disabled={readOnly}
                          onChange={(v) => update({ exitTime: v })}
                          what="salida"
                          ariaLabel={`Salida ${dayNum(date)}`}
                        />
                        {entry.lunchBreak && entry.lunchDuration > 0 && (
                          <span className="text-[0.625rem] text-muted">
                            −{entry.lunchDuration}m
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-xs text-muted">
                        {restedHoliday(entry)
                          ? "No trabajado"
                          : hidesHours && schedule
                          ? employee.paymentType === "daily"
                            ? "Tarifa fija del día"
                            : "Incluido en el salario fijo"
                          : "Día completo"}
                      </span>
                    )}
                    {restedHoliday(entry) && !readOnly && (
                      <Button size="sm" variant="ghost" onClick={() => update(usualHours(employee, date))}>
                        Sí trabajó
                      </Button>
                    )}
                  </div>
                )}

                {/* Resultado y acciones */}
                <div className="shrink-0 flex items-center gap-1.5">
                  {noteOf(entry) && <NoteIcon note={noteOf(entry)!} />}
                  {missing ? (
                    <MissingBadge missing={missing} />
                  ) : worked?.invalid ? (
                    <span className="text-[0.625rem] font-bold text-danger">
                      Revisa la hora
                    </span>
                  ) : worked && worked.total > 0 && !hidesHours ? (
                    <span className="text-right">
                      <span className="block text-xs font-mono font-bold text-fg">
                        {fmtHours(worked.total)}
                      </span>
                      {isOver && (
                        <span className="block text-[0.625rem] font-bold text-amber">
                          +extra
                        </span>
                      )}
                    </span>
                  ) : null}
                  {worked?.crossesMidnight && (
                    <span
                      title="Turno nocturno: la salida se cuenta al día siguiente"
                      className="text-violet text-xs font-bold"
                    >
                      ↷
                    </span>
                  )}
                  {entry && !readOnly && (
                    <>
                      <IconButton
                        icon="edit"
                        label={`Editar el día ${dayNum(date)}`}
                        onClick={() => onOpen(employee.id, date)}
                      />
                      <IconButton
                        icon="trash"
                        tone="danger"
                        label={`Borrar el día ${dayNum(date)}`}
                        onClick={() => onDelete(employee.id, date)}
                      />
                    </>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      </Card>
    </div>
  )
}

/** Avance de un salario fijo hacia las horas que debe cumplir en la quincena. */
function GoalBar({
  goal,
  done,
  missing,
  leave,
}: {
  goal: number
  done: number
  missing: number
  leave: number
}) {
  const pctDone = Math.min(100, goal > 0 ? (done / goal) * 100 : 0)
  return (
    <div className="mt-3">
      <div className="flex items-baseline justify-between gap-2 text-xs mb-1">
        <span className="font-semibold text-fg">
          Jornada de la quincena: {fmtHours(done)} de {fmtHours(goal)}
        </span>
        <span className={`font-bold ${missing > 0 ? "text-amber" : "text-ok"}`}>
          {missing > 0 ? `Faltan ${fmtHours(missing)}` : "Cumplida"}
        </span>
      </div>
      <div
        className="h-2 rounded-full bg-raised overflow-hidden"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={goal}
        aria-valuenow={Math.min(done, goal)}
        aria-label="Horas cumplidas de la quincena"
      >
        <div
          className={`h-full rounded-full ${missing > 0 ? "bg-amber" : "bg-ok"}`}
          style={{ width: `${pctDone}%` }}
        />
      </div>
      <p className="text-[0.6875rem] text-muted mt-1">
        Cobra su salario fijo igual; las horas son para controlar que cumpla.
        {leave > 0.001 &&
          ` Incluye ${fmtHours(leave)} de vacaciones, feriado o incapacidad.`}
      </p>
    </div>
  )
}

/* ------------------------------------------------------------- Editor */

interface EntryEditorProps {
  employee: Employee
  date: string
  existing: TimeEntry | null
  previous: TimeEntry | null
  anchorRect: DOMRect | null
  rules: PayrollRules
  onSave: (entry: TimeEntry) => void
  onDelete: () => void
  onClose: () => void
  onNotify: (text: string, tone?: Tone) => void
}

function EntryEditor({
  employee,
  date,
  existing,
  previous,
  anchorRect,
  rules,
  onSave,
  onDelete,
  onClose,
  onNotify,
}: EntryEditorProps) {
  const hidePay = useContext(HidePay)
  const [form, setForm] = useState<TimeEntry>(
    existing ?? blankEntry(employee, date, previous),
  )
  const planned = scheduleForDate(employee, date)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose()
    }
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    document.addEventListener("keydown", onKey)
    document.addEventListener("mousedown", onDown)
    return () => {
      document.removeEventListener("keydown", onKey)
      document.removeEventListener("mousedown", onDown)
    }
  }, [onClose])

  const set = <K extends keyof TimeEntry>(k: K, v: TimeEntry[K]) =>
    setForm((f) => ({ ...f, [k]: v }))

  const rested = restedHoliday(form)
  const schedule = usesSchedule(form.dayType) && !rested
  const worked = calcWorkedHours(form)
  const isDaily = employee.paymentType === "daily"
  const isFixed = employee.paymentType === "fixed"
  const split = daySplit(form, employee, rules)
  // Se puede guardar sin entrada o sin salida: queda como día pendiente.
  // Salario fijo con control de horas: se piden entrada y salida, pero el
  // pago no cambia, así que no hay recargo de extras que elegir.
  const tracksFixed = isFixed && recordsHours(employee)
  const missing = recordsHours(employee) ? missingTime(form) : null
  const canSave = !schedule || !worked.invalid

  const PANEL_W = 300
  // El contenido real varía bastante (colaboradores por día muestran pocos
  // campos, por hora muestran varios más), así que en vez de adivinar una
  // altura fija, el panel se limita a lo que cabe en la pantalla y hace
  // scroll interno. Es clave usar ESTE MISMO número al calcular `top`: si el
  // límite de altura y el clamp de posición no coinciden, el panel puede
  // quedar posicionado más abajo de lo que su propia altura máxima permite
  // mostrar dentro del viewport, y el botón Guardar queda inalcanzable.
  const PANEL_MAX_H = Math.max(200, Math.min(560, window.innerHeight - 16))
  const style: React.CSSProperties = anchorRect
    ? {
        position: "fixed",
        top: Math.max(
          8,
          Math.min(anchorRect.bottom + 6, window.innerHeight - PANEL_MAX_H - 8),
        ),
        left: Math.max(
          8,
          Math.min(anchorRect.left - 60, window.innerWidth - PANEL_W - 8),
        ),
        width: PANEL_W,
        maxHeight: PANEL_MAX_H,
        overflowY: "auto",
        zIndex: 60,
      }
    : {
        position: "fixed",
        left: "50%",
        bottom: 12,
        transform: "translateX(-50%)",
        width: `min(${PANEL_W}px, calc(100vw - 24px))`,
        maxHeight: PANEL_MAX_H,
        overflowY: "auto",
        zIndex: 60,
      }

  return (
    <>
      <div className="fixed inset-0 z-50 bg-black/20" onClick={onClose} />
      <div
        ref={ref}
        style={style}
        role="dialog"
        aria-label={`Registro de ${employee.name}`}
        className="bg-surface border border-line rounded-2xl shadow-modal p-4 animate-in"
      >
        <div className="flex items-start justify-between gap-2 mb-3">
          <div className="min-w-0">
            <div className="text-sm font-bold text-fg truncate">
              {employee.name}
            </div>
            <div className="text-[0.6875rem] text-muted">
              {dayNameLong(date)} {dayNum(date)}
              {holidayName(date) && ` · Feriado: ${holidayName(date)}`}
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Cerrar"
            className="text-subtle hover:text-fg"
          >
            <Icon name="x" />
          </button>
        </div>

        {/* Tipo de día */}
        <div className="flex flex-wrap gap-1 mb-3">
          {DAY_TYPES.map((t) => (
            <button
              key={t}
              onClick={() => setForm((f) => withDayType(f, t, employee, previous))}
              aria-pressed={form.dayType === t}
              className={`px-2 py-1 rounded-lg text-[0.6875rem] font-bold border ${
                form.dayType === t
                  ? "bg-fg text-app border-fg"
                  : "bg-surface text-muted border-line hover:border-line-strong"
              }`}
            >
              {DAY_TYPE_META[t].label}
            </button>
          ))}
        </div>

        {form.dayType === "feriado" && (
          <div className="flex items-center justify-between border border-line rounded-xl p-2.5 mb-3">
            <span className="text-xs font-semibold text-fg">Trabajó ese día</span>
            <Toggle
              checked={!rested}
              onChange={(on) => setForm((f) => ({ ...f, ...(on ? usualHours(employee, date, previous) : NO_HOURS) }))}
              label="Trabajó ese día"
            />
          </div>
        )}

        {schedule && (isDaily || (isFixed && !tracksFixed)) ? (
          // Por día o salario fijo: no hay nada que registrar en horas, así
          // que ni se piden ni se muestran — solo se confirma el tipo de día.
          // entryTime/exitTime quedan con el valor por defecto de blankEntry
          // para que el registro siga siendo válido al guardar.
          <p className="rounded-xl p-2.5 mb-3 text-[0.6875rem] bg-ok-soft text-ok font-semibold">
            {isDaily ? (
              <>
                {DAY_TYPE_META[form.dayType].label} — se paga $
                {employee.dailyRate.toFixed(2)} (tarifa fija por día)
              </>
            ) : (
              <>
                {DAY_TYPE_META[form.dayType].label} — incluido en el salario
                fijo de la quincena
              </>
            )}
            {form.dayType === "feriado" && (
              <span className="block font-normal mt-1">
                Incluye el recargo de feriado sobre{" "}
                {isDaily ? "esa tarifa" : "la tarifa diaria equivalente"}.
              </span>
            )}
          </p>
        ) : schedule ? (
          <>
            {/* Horario habitual: referencia visible y atajo para volver a él. */}
            <div className="flex items-center gap-2 mb-3 text-[0.6875rem]">
              <Icon name="clock" className="w-3.5 h-3.5 shrink-0 text-subtle" />
              {planned ? (
                <>
                  <span className="text-muted font-mono">
                    Habitual {planned.entryTime}–{planned.exitTime}
                  </span>
                  {(form.entryTime !== planned.entryTime ||
                    form.exitTime !== planned.exitTime) && (
                    <button
                      onClick={() =>
                        setForm((f) => ({
                          ...f,
                          entryTime: planned.entryTime,
                          exitTime: planned.exitTime,
                          lunchBreak: planned.lunchBreak,
                          lunchDuration: planned.lunchDuration,
                        }))
                      }
                      className="ml-auto font-semibold text-brand hover:underline"
                    >
                      Restaurar
                    </button>
                  )}
                </>
              ) : (
                <span className="text-muted">
                  {dayNameLong(date)} es día libre según su horario
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 mb-3">
              <Field label="Entrada">
                <TimeInput
                  value={form.entryTime}
                  onChange={(v) => set("entryTime", v)}
                  what="entrada"
                  autoFocus
                />
              </Field>
              <Field label="Salida">
                <TimeInput
                  value={form.exitTime}
                  onChange={(v) => set("exitTime", v)}
                  what="salida"
                />
              </Field>
            </div>

            <div className="border border-line rounded-xl p-2.5 mb-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-fg">Almuerzo</span>
                <div className="flex items-center gap-2">
                  {form.lunchBreak && (
                    <>
                      <NumberInput
                        compact
                        showZero
                        integer
                        max={180}
                        value={form.lunchDuration}
                        onChange={(v) =>
                          set("lunchDuration", v)
                        }
                        className={`${inputClass} w-16 py-1 font-mono`}
                        aria-label="Minutos de almuerzo"
                      />
                      <span className="text-[0.6875rem] text-muted">min</span>
                    </>
                  )}
                  <Toggle
                    checked={form.lunchBreak}
                    onChange={(v) => set("lunchBreak", v)}
                    label="Descontar almuerzo"
                  />
                </div>
              </div>
            </div>

            {!tracksFixed && !split.legal && (
            <Field label="Recargo de horas extra" className="mb-3">
              <div className="flex gap-1.5">
                {[1.0, 1.25, 1.5, 2.0].map((r) => (
                  <button
                    key={r}
                    onClick={() => set("overtimeRate", r)}
                    aria-pressed={form.overtimeRate === r}
                    className={`flex-1 py-1.5 rounded-lg text-[0.6875rem] font-mono font-bold border ${
                      form.overtimeRate === r
                        ? "bg-fg text-app border-fg"
                        : "bg-surface text-muted border-line hover:border-line-strong"
                    }`}
                  >
                    ×{r}
                  </button>
                ))}
              </div>
            </Field>
            )}

            {/* Resultado y avisos */}
            {missing ? (
              <p className="flex gap-2 rounded-xl p-2.5 mb-3 text-[0.6875rem] font-semibold bg-danger-soft text-danger border border-danger">
                <Icon name="alert" className="w-4 h-4 shrink-0" />
                <span>
                  {MISSING_TIME_LABEL[missing]}.
                  <span className="block font-normal mt-0.5">
                    Puedes guardarlo así: el día queda marcado como pendiente y
                    no suma horas hasta que lo completes.
                  </span>
                </span>
              </p>
            ) : worked.invalid ? (
              <p className="rounded-xl p-2.5 mb-3 text-[0.6875rem] font-semibold bg-danger-soft text-danger">
                El almuerzo consume el turno completo: no quedan horas que
                pagar.
              </p>
            ) : worked.total > 0 && tracksFixed ? (
              <div className="rounded-xl p-2.5 mb-3 text-[0.6875rem] font-semibold bg-ok-soft text-ok">
                {fmtHours(worked.total)} trabajadas
                <span className="block font-normal mt-0.5">
                  Suman a su jornada de la quincena; el pago es el salario fijo.
                </span>
                {form.dayType === "feriado" && (
                  <span className="block font-normal mt-1">
                    Incluye el recargo de feriado sobre la tarifa diaria
                    equivalente.
                  </span>
                )}
                {worked.crossesMidnight && (
                  <span className="block font-normal mt-1 text-violet">
                    ↷ Turno nocturno: la salida se cuenta al día siguiente.
                  </span>
                )}
              </div>
            ) : worked.total > 0 ? (
              <div
                className={`rounded-xl p-2.5 mb-3 text-[0.6875rem] font-semibold ${
                  split.overtime > 0
                    ? "bg-amber-soft text-amber"
                    : "bg-ok-soft text-ok"
                }`}
              >
                {fmtHours(worked.total)} pagadas
                {split.overtime > 0 && (
                  <span className="font-normal">
                    {" "}
                    ({fmtHours(split.regular)} reg. + {fmtHours(split.overtime)}{" "}
                    extra ×{Math.round(split.rate * 100) / 100})
                  </span>
                )}
                {split.legal && split.legal.factor !== 1 && (
                  <span className="block font-normal mt-0.5">
                    {form.dayType === "feriado" ? "Feriado" : "Domingo o día libre"}: ×{split.legal.factor} por ley.
                  </span>
                )}
                {split.legal && split.overtime > 3 && (
                  <span className="block font-normal mt-0.5">
                    Pasa del máximo legal de 3 horas extra al día.
                  </span>
                )}
                {worked.crossesMidnight && (
                  <span className="block font-normal mt-1 text-violet">
                    ↷ Turno nocturno: la salida se cuenta al día siguiente.
                  </span>
                )}
              </div>
            ) : null}
          </>
        ) : (
          <p className="rounded-xl p-2.5 mb-3 text-[0.6875rem] bg-raised text-muted">
            {rested &&
              (isFixed
                ? "Feriado no trabajado. Incluido en el salario fijo de la quincena."
                : rules.payHolidays
                  ? `Feriado no trabajado. Se paga ${isDaily ? "la tarifa del día" : "la jornada estándar"}.`
                  : "Feriado no trabajado. No se paga: está apagado en Configuración.")}
            {form.dayType === "descanso" &&
              (hidePay
                ? "Día libre del trabajador. No se registran horas ni cuenta como ausencia."
                : isFixed
                  ? "Día libre del trabajador. No descuenta del salario fijo de la quincena."
                  : "Día libre del trabajador. No suma horas ni pago adicional; no cuenta como ausencia.")}
            {form.dayType === "vacaciones" &&
              (isDaily
                ? hidePay
                  ? "Se paga la tarifa diaria si la configuración lo permite."
                  : `Se paga la tarifa fija de $${employee.dailyRate.toFixed(2)} si la configuración lo permite.`
                : isFixed
                  ? "Incluido en el salario fijo de la quincena."
                  : "Se paga la jornada estándar si la configuración lo permite.")}
            {form.dayType === "incapacidad" &&
              (isFixed
                ? "Incluido en el salario fijo de la quincena."
                : "Por omisión no lo paga el patrono; se ajusta en Configuración.")}
            {form.dayType === "ausencia" &&
              (isFixed
                ? hidePay
                  ? "Se descuenta del salario fijo (día proporcional)."
                  : `Se descuenta $${fixedDayRate(employee).toFixed(2)} del salario fijo (día proporcional).`
                : "Día no laborado y no pagado. Queda registrado para control.")}
          </p>
        )}

        {/* El respaldo se pide donde tiene sentido: el certificado de una
            incapacidad y el justificante de una ausencia. */}
        {(form.dayType === "incapacidad" || form.dayType === "ausencia") && (
          <div className="mb-3">
            <span className="block text-xs font-semibold text-muted mb-1.5">
              {form.dayType === "incapacidad"
                ? "Certificado o foto de la incapacidad"
                : "Justificante (opcional)"}
            </span>
            <AttachmentList
              items={form.attachments}
              onRemove={(a) =>
                set(
                  "attachments",
                  form.attachments.filter((x) => x.id !== a.id),
                )
              }
            />
            <AttachmentPicker
              scope="incapacidades"
              max={MAX_ATTACHMENTS_PER_ENTRY}
              current={form.attachments.length}
              onNotify={onNotify}
              onAdd={(added) => set("attachments", [...form.attachments, ...added])}
            />
          </div>
        )}

        <textarea
          value={form.notes}
          onChange={(e) => set("notes", e.target.value)}
          placeholder="Nota (opcional)"
          rows={2}
          className={`${inputClass} mb-3 resize-none text-xs`}
        />

        <div className="flex gap-2">
          {existing && (
            <Button
              variant="ghost"
              onClick={onDelete}
              size="sm"
              className="text-danger hover:bg-danger-soft"
            >
              Borrar
            </Button>
          )}
          {previous && !existing && (
            <Button
              size="sm"
              icon="copy"
              title="Copiar el horario del último día registrado"
              onClick={() =>
                setForm((f) => ({
                  ...f,
                  entryTime: previous.entryTime,
                  exitTime: previous.exitTime,
                  lunchBreak: previous.lunchBreak,
                  lunchDuration: previous.lunchDuration,
                  overtimeRate: previous.overtimeRate,
                }))
              }
            >
              Copiar anterior
            </Button>
          )}
          <Button
            variant="primary"
            size="sm"
            className="flex-1"
            disabled={!canSave}
            onClick={() => {
              // Los archivos que se quitaron salen del almacenamiento recién
              // al guardar: cerrar sin guardar no debe borrar nada.
              const kept = new Set(form.attachments.map((a) => a.id))
              for (const a of existing?.attachments ?? []) {
                if (!kept.has(a.id)) void removeAttachment(a)
              }
              onSave(form)
            }}
          >
            Guardar
          </Button>
        </div>
      </div>
    </>
  )
}
