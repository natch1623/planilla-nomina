import { useMemo, useState } from "react"
import type {
  ClosedPeriod,
  Employee,
  EmployeeCategory,
  PayPeriod,
  PaymentType,
  TimeEntry,
  WeeklySchedule,
} from "../types"
import { defaultWeeklySchedule, periodForDate } from "../store"
import { fmtHours, initials, scheduleHoursPerPeriod } from "../utils/calculations"
import { formatDate, todayISO } from "../utils/dates"
import {
  MODALITY_LABEL,
  findModalityMismatches,
  syncCurrentModality,
} from "../utils/modality"
import type { ModalityMismatch } from "../utils/modality"
import { ModalityHistoryPanel, ModalityReviewCard } from "./ModalidadLaboral"
import HistorialSalario, { describePay } from "./HistorialSalario"
import { payAmount, samePay, syncCurrentPay } from "../utils/salary"
import { employmentIn, syncEmployment } from "../utils/employment"
import CambioTarifa from "./CambioTarifa"
import SalidaColaborador from "./SalidaColaborador"
import SaldoVacaciones from "./SaldoVacaciones"
import { firstRecordedDay, fmtVacation, vacationStatus } from "../utils/vacations"
import { positionOptions } from "../utils/positions"
import {
  describeSchedule,
  weeklyHours,
  workingDaysCount,
} from "../utils/schedule"
import HorarioSemanal from "./HorarioSemanal"
import Icon from "./Icon"
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  NumberInput,
  IconButton,
  Modal,
  SectionTitle,
  Segmented,
  Toggle,
  inputClass,
  inputNumClass,
} from "./ui"
import type { Tone } from "./ui"

interface Props {
  employees: Employee[]
  /**
   * Cuántos registros —marcaciones, préstamos y líneas de quincenas cerradas—
   * dependen de cada colaborador. Se usa para impedir que eliminarlo borre
   * planillas ya pagadas.
   */
  history: Map<string, number>
  entries: TimeEntry[]
  /** Quincenas cerradas, para señalar las que no cuadran con el historial de modalidad. */
  closedPeriods: ClosedPeriod[]
  /** Lleva a una quincena para revisarla o reabrirla. */
  onOpenPeriod: (period: PayPeriod) => void
  /** Reabre y vuelve a cerrar una quincena con el historial de modalidad. */
  onRecalculate: (period: PayPeriod) => void
  onChange: (employees: Employee[]) => void
  /** Abre la liquidación de quien se va; sin él no se ofrece. */
  onSettle?: (employee: Employee) => void
  onNotify: (text: string, tone?: Tone) => void
}

type Draft = Omit<Employee, "id">
type FormTab = "datos" | "horario"

/** La ficha muestra la modalidad y el salario vigentes hoy. */
function syncCurrent(employee: Employee): Employee {
  const today = todayISO()
  return syncEmployment(syncCurrentPay(syncCurrentModality(employee, today), today), today)
}

const emptyEmployee = (): Draft => ({
  name: "",
  idNumber: "",
  phone: "",
  email: "",
  position: "",
  startDate: "",
  endDate: "",
  category: "empleado",
  paymentType: "hourly",
  hourlyRate: 0,
  dailyRate: 0,
  fixedSalary: 0,
  trackHours: false,
  requiredHours: 0,
  schedule: defaultWeeklySchedule(),
  socialSecurityRate: 9.75,
  educationRate: 1.25,
  active: true,
  modalityHistory: [],
  payHistory: [],
})

interface GroupDef {
  category: EmployeeCategory
  label: string
  tone: Tone
  avatar: string
}

const GROUPS: GroupDef[] = [
  {
    category: "profesional",
    label: "Servicio profesional",
    tone: "violet",
    avatar: "bg-violet",
  },
  {
    category: "empleado",
    label: "Empleados regulares",
    tone: "ok",
    avatar: "bg-ok",
  },
]

export default function Empleados({
  employees,
  history,
  entries,
  closedPeriods,
  onOpenPeriod,
  onRecalculate,
  onChange,
  onSettle,
  onNotify,
}: Props) {
  const [editing, setEditing] = useState<Employee | null>(null)
  const [form, setForm] = useState<Draft>(emptyEmployee())
  const [showForm, setShowForm] = useState(false)
  const [tab, setTab] = useState<FormTab>("datos")
  const [query, setQuery] = useState("")
  const [pendingDelete, setPendingDelete] = useState<Employee | null>(null)
  const [showHidden, setShowHidden] = useState(false)
  const [payChange, setPayChange] = useState<Employee | null>(null)
  const [leaving, setLeaving] = useState<Employee | null>(null)

  // En la tarjeta solo si se puede calcular: quien falta por configurar se ve en su ficha.
  const vacations = useMemo(() => {
    const first = firstRecordedDay(entries)
    const today = todayISO()
    return new Map(
      employees.flatMap((e) => {
        const s = vacationStatus(e, entries, today, first)
        return s.kind === "ok" ? [[e.id, s.value.balance] as const] : []
      }),
    )
  }, [employees, entries])

  const positionSuggestions = useMemo(
    () => positionOptions(employees),
    [employees],
  )

  const mismatches = useMemo(
    () => findModalityMismatches(employees, closedPeriods),
    [employees, closedPeriods],
  )

  // Lo que el borrador dejaría por revisar, antes de guardarlo.
  const draftMismatches = useMemo(
    () =>
      editing && showForm
        ? findModalityMismatches([{ ...form, id: editing.id }], closedPeriods)
        : [],
    [editing, showForm, form, closedPeriods],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return employees
    return employees.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.position.toLowerCase().includes(q) ||
        e.idNumber.toLowerCase().includes(q),
    )
  }, [employees, query])

  function openNew() {
    setEditing(null)
    setForm(emptyEmployee())
    setTab("datos")
    setShowForm(true)
  }

  function openEdit(emp: Employee, startTab: FormTab = "datos") {
    setEditing(emp)
    const { id: _id, ...rest } = emp
    setForm(rest)
    setTab(startTab)
    setShowForm(true)
  }

  function setCategory(category: EmployeeCategory) {
    setForm((f) => ({
      ...f,
      category,
      socialSecurityRate: category === "profesional" ? 0 : 9.75,
      educationRate: category === "profesional" ? 0 : 1.25,
    }))
  }

  function setSchedule(schedule: WeeklySchedule) {
    setForm((f) => ({ ...f, schedule }))
  }

  const nameOk = form.name.trim().length > 0
  const rateOk =
    form.paymentType === "daily"
      ? form.dailyRate > 0
      : form.paymentType === "fixed"
        ? form.fixedSalary > 0
        : form.hourlyRate > 0
  const datesOk = !form.endDate || !form.startDate || form.endDate >= form.startDate
  const canSave = nameOk && rateOk && datesOk

  function handleSave() {
    if (!canSave) {
      // Los campos obligatorios viven en la primera pestaña: llevar al usuario
      // allí evita un botón deshabilitado sin explicación visible.
      setTab("datos")
      return
    }
    if (editing) {
      // El id siempre el original: el borrador no debe poder cambiarlo.
      const updated = { ...editing, ...form, id: editing.id }
      if (needsPayDate(editing, updated)) setPayChange(updated)
      else saveEdited(updated)
      return
    } else {
      onChange([
        ...employees,
        syncCurrent({ ...form, id: crypto.randomUUID() }),
      ])
      onNotify("Colaborador agregado")
    }
    setShowForm(false)
  }

  /** Un salario nuevo sin fecha recalcularía también lo ya trabajado. */
  function needsPayDate(before: Employee, after: Employee): boolean {
    return (
      !after.payHistory?.length && !before.payHistory?.length &&
      payAmount(before) > 0 && !samePay(before, after) &&
      ((history.get(before.id) ?? 0) > 0 || before.paymentType === "fixed")
    )
  }

  function saveEdited(updated: Employee) {
    onChange(employees.map((e) => (e.id === updated.id ? syncCurrent({ ...e, ...updated }) : e)))
    onNotify("Colaborador actualizado")
    setPayChange(null)
    setShowForm(false)
  }

  function toggleActive(emp: Employee) {
    if (emp.active) {
      setLeaving(emp)
      return
    }
    // Volver a activarlo anula la salida: con ella seguiría inactivo.
    onChange(employees.map((e) => (e.id === emp.id ? { ...e, active: true, endDate: "" } : e)))
    onNotify(
      emp.endDate
        ? `${emp.name} activado y sin fecha de salida. Si es un reingreso, actualiza su fecha de ingreso`
        : `${emp.name} activado`,
    )
  }

  function registerExit(endDate: string) {
    if (!leaving) return
    const updated = syncCurrent({ ...leaving, endDate })
    onChange(employees.map((e) => (e.id === leaving.id ? updated : e)))
    onNotify(
      updated.active
        ? `${leaving.name} sale el ${formatDate(endDate)}`
        : `Salida de ${leaving.name} registrada · pasa a Ocultos`,
      "amber",
    )
    setLeaving(null)
  }

  function hideLeaving() {
    if (!leaving) return
    onChange(employees.map((e) => (e.id === leaving.id ? { ...e, active: false, endDate: "" } : e)))
    onNotify(`${leaving.name} desactivado · pasa a Ocultos`, "amber")
    setLeaving(null)
  }

  /**
   * `normalizeData` descarta los registros huérfanos al cargar, así que borrar
   * a alguien con historial no lo saca de la lista: destruye sus marcaciones y
   * sus préstamos de forma permanente en el siguiente guardado. Solo se permite
   * eliminar a quien todavía no tiene nada que perder.
   */
  const pendingHistory = pendingDelete
    ? (history.get(pendingDelete.id) ?? 0)
    : 0

  function confirmDelete() {
    if (!pendingDelete || pendingHistory > 0) return
    onChange(employees.filter((e) => e.id !== pendingDelete.id))
    onNotify(`${pendingDelete.name} eliminado`, "danger")
    setPendingDelete(null)
  }

  function deactivatePending() {
    if (!pendingDelete) return
    if (pendingDelete.active) setLeaving(pendingDelete)
    setPendingDelete(null)
  }

  const activeCount = employees.filter((e) => e.active).length
  // Los desactivados salen de las listas principales a una sección plegada:
  // no estorban a diario, pero siguen a mano para reactivarlos o consultarlos.
  const visible = filtered.filter((e) => e.active)
  const hidden = filtered.filter((e) => !e.active)
  const hiddenOpen = showHidden || (query.trim() !== "" && hidden.length > 0)

  return (
    <div className="space-y-6">
      <SectionTitle
        title="Colaboradores"
        subtitle={`${employees.length} registrados · ${activeCount} activos`}
        action={
          <Button variant="primary" icon="plus" onClick={openNew}>
            Nuevo colaborador
          </Button>
        }
      />

      <ModalityReviewCard
        mismatches={mismatches}
        onOpenPeriod={onOpenPeriod}
        onRecalculate={onRecalculate}
      />

      {employees.length > 3 && (
        <div className="relative max-w-sm">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-subtle">
            <Icon name="search" />
          </span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar por nombre, cargo o cédula"
            aria-label="Buscar colaboradores"
            className={`${inputClass} pl-9`}
          />
        </div>
      )}

      {employees.length === 0 ? (
        <EmptyState
          icon="users"
          title="Todavía no hay colaboradores"
          message="Agrega a tu equipo para poder registrar horas y calcular la planilla."
          action={
            <Button variant="primary" icon="plus" onClick={openNew}>
              Agregar el primero
            </Button>
          }
        />
      ) : (
        GROUPS.map(({ category, label, tone, avatar }) => {
          const list = visible.filter((e) => e.category === category)
          return (
            <section key={category}>
              <div className="flex items-center gap-2 mb-3">
                <h3
                  className={`text-xs font-bold uppercase tracking-widest ${
                    tone === "violet" ? "text-violet" : "text-ok"
                  }`}
                >
                  {label}
                </h3>
                <Badge tone={tone}>{list.length}</Badge>
              </div>

              {list.length === 0 ? (
                <p className="border border-dashed border-line rounded-2xl p-5 text-center text-sm text-muted">
                  {query
                    ? "Ningún resultado en esta categoría"
                    : "No hay colaboradores en esta categoría"}
                </p>
              ) : (
                <div className="grid gap-2.5 md:grid-cols-2">
                  {list.map((emp) => (
                    <EmployeeCard
                      key={emp.id}
                      employee={emp}
                      vacation={vacations.get(emp.id)}
                      avatar={avatar}
                      onEdit={openEdit}
                      onToggleActive={toggleActive}
                      onDelete={setPendingDelete}
                      onSettle={onSettle}
                    />
                  ))}
                </div>
              )}
            </section>
          )
        })
      )}

      {hidden.length > 0 && (
        <section className="pt-2 border-t border-line">
          <button
            type="button"
            onClick={() => setShowHidden((v) => !v)}
            aria-expanded={hiddenOpen}
            className="flex items-center gap-2 mt-3 mb-3 text-xs font-bold uppercase tracking-widest text-muted hover:text-fg"
          >
            <Icon
              name="chevronRight"
              className={`w-4 h-4 transition-transform ${hiddenOpen ? "rotate-90" : ""}`}
            />
            <Icon name="eyeOff" className="w-4 h-4" />
            Ocultos
            <Badge tone="muted">{hidden.length}</Badge>
          </button>
          {hiddenOpen && (
            <>
              <p className="text-xs text-muted mb-3">
                Colaboradores desactivados. No aparecen en las quincenas nuevas,
                pero sí en las que tienen horas registradas, así que su
                historial se conserva.
              </p>
              <div className="grid gap-2.5 md:grid-cols-2">
                {hidden.map((emp) => (
                  <EmployeeCard
                    key={emp.id}
                    employee={emp}
                    vacation={vacations.get(emp.id)}
                    avatar={
                      GROUPS.find((g) => g.category === emp.category)?.avatar ??
                      "bg-ok"
                    }
                    onEdit={openEdit}
                    onToggleActive={toggleActive}
                    onDelete={setPendingDelete}
                    onSettle={onSettle}
                  />
                ))}
              </div>
            </>
          )}
        </section>
      )}

      {payChange && editing && (
        <CambioTarifa
          before={editing}
          after={payChange}
          onSave={saveEdited}
          onCancel={() => setPayChange(null)}
        />
      )}

      {showForm && !payChange && (
        <Modal
          title={editing ? "Editar colaborador" : "Nuevo colaborador"}
          subtitle={
            editing
              ? editing.name
              : "Define sus datos y su horario habitual de trabajo"
          }
          onClose={() => setShowForm(false)}
          width="max-w-2xl"
          footer={
            <>
              <Button className="flex-1" onClick={() => setShowForm(false)}>
                Cancelar
              </Button>
              <Button
                variant="primary"
                className="flex-1"
                disabled={!canSave}
                onClick={handleSave}
              >
                {editing ? "Guardar cambios" : "Agregar colaborador"}
              </Button>
            </>
          }
        >
          <div className="space-y-5">
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { value: "datos" as FormTab, label: "Datos y pago" },
                {
                  value: "horario" as FormTab,
                  label: `Horario · ${fmtHours(weeklyHours(form.schedule))}`,
                },
              ]}
            />

            {tab === "datos" ? (
              <DatosTab
                form={form}
                setForm={setForm}
                setCategory={setCategory}
                positionSuggestions={positionSuggestions}
                editingId={editing?.id ?? null}
                entries={entries}
                closedPeriods={closedPeriods}
                mismatches={draftMismatches}
              />
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-muted">
                  Este horario se usa para prellenar el registro diario y para
                  el llenado rápido. Siempre puedes ajustar un día concreto
                  desde el registro.
                </p>
                <HorarioSemanal
                  schedule={form.schedule}
                  onChange={setSchedule}
                />
              </div>
            )}

            {!datesOk && (
              <p className="flex items-center gap-2 text-[0.6875rem] text-amber">
                <Icon name="alert" className="w-3.5 h-3.5 shrink-0" />
                La salida no puede ser anterior al ingreso.
              </p>
            )}
            {!(nameOk && rateOk) && (
              <p className="flex items-center gap-2 text-[0.6875rem] text-amber">
                <Icon name="alert" className="w-3.5 h-3.5 shrink-0" />
                Falta{" "}
                {!nameOk
                  ? "el nombre"
                  : form.paymentType === "daily"
                    ? "el salario por día"
                    : form.paymentType === "fixed"
                      ? "el salario quincenal"
                      : "el salario por hora"}{" "}
                en la pestaña «Datos y pago».
              </p>
            )}
          </div>
        </Modal>
      )}

      {leaving && (
        <SalidaColaborador
          employee={leaving}
          entries={entries}
          closedPeriods={closedPeriods}
          onSave={registerExit}
          onHide={hideLeaving}
          onSettle={onSettle}
          onClose={() => setLeaving(null)}
        />
      )}

      {pendingDelete &&
        (pendingHistory > 0 ? (
          <ConfirmDialog
            title="Este colaborador tiene historial"
            tone="brand"
            message={
              <>
                <strong className="text-fg">{pendingDelete.name}</strong> tiene{" "}
                <strong className="text-fg">{pendingHistory}</strong>{" "}
                {pendingHistory === 1 ? "registro" : "registros"} entre
                marcaciones, préstamos y quincenas cerradas. Eliminarlo los
                borraría de forma permanente, incluidas planillas ya pagadas.
                <br />
                <br />
                {pendingDelete.active
                  ? "Registrar su salida lo saca de las quincenas siguientes, pero conserva todo su historial."
                  : "Ya está oculto: no aparece en las quincenas nuevas y su historial se conserva."}
              </>
            }
            confirmLabel={pendingDelete.active ? "Registrar salida" : "Entendido"}
            onConfirm={deactivatePending}
            onCancel={() => setPendingDelete(null)}
          />
        ) : (
          <ConfirmDialog
            title="Eliminar colaborador"
            message={
              <>
                Se eliminará a{" "}
                <strong className="text-fg">{pendingDelete.name}</strong>.
                Todavía no tiene registros asociados, así que no se pierde
                historial.
              </>
            }
            confirmLabel="Eliminar"
            onConfirm={confirmDelete}
            onCancel={() => setPendingDelete(null)}
          />
        ))}
    </div>
  )
}

/* --------------------------------------------------------------- Tarjeta */

interface EmployeeCardProps {
  employee: Employee
  /** Días de vacaciones que le quedan; sin él no se muestra. */
  vacation?: number
  avatar: string
  onEdit: (emp: Employee, tab?: FormTab) => void
  onToggleActive: (emp: Employee) => void
  onDelete: (emp: Employee) => void
  onSettle?: (emp: Employee) => void
}

function EmployeeCard({
  employee,
  vacation,
  avatar,
  onEdit,
  onToggleActive,
  onDelete,
  onSettle,
}: EmployeeCardProps) {
  const hours = weeklyHours(employee.schedule)
  const days = workingDaysCount(employee.schedule)

  return (
    <Card
      padded={false}
      className={`min-w-0 p-3.5 ${employee.active ? "" : "opacity-55"}`}
    >
      <div className="flex items-center gap-3">
        <span
          className={`w-10 h-10 rounded-full shrink-0 grid place-items-center text-white font-bold text-sm ${avatar}`}
        >
          {initials(employee.name)}
        </span>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-fg truncate">
              {employee.name}
            </span>
            {!employee.active && <Badge tone="muted">Inactivo</Badge>}
            {employee.active && employee.endDate && <Badge tone="amber">Por salir</Badge>}
          </div>
          <div className="text-xs text-muted truncate">
            {employee.position || "Sin cargo"}
            {employee.idNumber && (
              <span className="font-mono"> · {employee.idNumber}</span>
            )}
          </div>
        </div>

        <div className="flex items-center shrink-0">
          <IconButton
            icon={employee.active ? "eye" : "eyeOff"}
            label={
              employee.active
                ? `Registrar salida u ocultar a ${employee.name}`
                : `Activar a ${employee.name}`
            }
            onClick={() => onToggleActive(employee)}
          />
          <IconButton
            icon="edit"
            tone="brand"
            label={`Editar a ${employee.name}`}
            onClick={() => onEdit(employee)}
          />
          <IconButton
            icon="trash"
            tone="danger"
            label={`Eliminar a ${employee.name}`}
            onClick={() => onDelete(employee)}
          />
        </div>
      </div>

      {/* Pago y horario: los dos datos que se consultan a diario */}
      <div className="flex items-center gap-2 flex-wrap mt-3 pt-3 border-t border-line text-xs">
        <span className="font-mono font-bold text-fg">
          {employee.paymentType === "daily"
            ? `$${employee.dailyRate.toFixed(2)}/día`
            : employee.paymentType === "fixed"
              ? `$${employee.fixedSalary.toFixed(2)}/quincena`
              : `$${employee.hourlyRate.toFixed(2)}/h`}
        </span>
        {employee.paymentType === "fixed" && employee.trackHours && (
          <span
            className="text-muted"
            title="Se registran sus horas para controlar la jornada; el pago es fijo"
          >
            {employee.requiredHours
              ? `meta ${fmtHours(employee.requiredHours)}/quincena`
              : "con registro de horas"}
          </span>
        )}
        {employee.category === "empleado" && (
          <span className="font-mono text-danger">
            −{(employee.socialSecurityRate + employee.educationRate).toFixed(2)}
            %
          </span>
        )}
        {employee.startDate && (
          <span className="text-subtle">
            desde {formatDate(employee.startDate)}
          </span>
        )}
        {employee.endDate && (
          <span className="text-subtle">hasta {formatDate(employee.endDate)}</span>
        )}
        {vacation !== undefined && (
          <span className={vacation < 0 ? "text-danger" : "text-muted"}>Vacaciones: {fmtVacation(vacation)}</span>
        )}
        {onSettle && employee.endDate && employee.category === "empleado" && (
          <button
            type="button"
            onClick={() => onSettle(employee)}
            className="font-semibold text-brand hover:underline"
          >
            Liquidación
          </button>
        )}

        <button
          type="button"
          onClick={() => onEdit(employee, "horario")}
          title={`Editar el horario de ${employee.name}`}
          className="ml-auto flex items-center gap-1.5 px-2 py-1 rounded-lg text-muted hover:text-brand hover:bg-brand-soft max-w-full"
        >
          <Icon name="clock" className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">
            {describeSchedule(employee.schedule)}
          </span>
          <span className="font-mono font-semibold shrink-0">
            · {fmtHours(hours)}/{days}d
          </span>
        </button>
      </div>
    </Card>
  )
}

/**
 * Salario fijo con control de horas: cobra lo mismo cada quincena, pero se le
 * anotan entrada y salida para ver si cumple la jornada que le corresponde.
 */
function FixedHoursControl({
  form,
  setForm,
}: {
  form: Draft
  setForm: React.Dispatch<React.SetStateAction<Draft>>
}) {
  const suggested = scheduleHoursPerPeriod({ ...form, id: "" })
  const on = !!form.trackHours
  return (
    <div className="border border-line rounded-2xl p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-fg">Registrar sus horas</p>
          <p className="text-[0.6875rem] text-muted mt-0.5">
            Se anotan entrada y salida en el registro, como a quien cobra por
            hora, para controlar que cumpla su jornada. El pago sigue siendo el
            salario fijo.
          </p>
        </div>
        <Toggle
          checked={on}
          onChange={(v) =>
            setForm((f) => ({
              ...f,
              trackHours: v,
              // Al activarlo por primera vez se propone lo que da su horario.
              requiredHours: v && !f.requiredHours ? suggested : f.requiredHours,
            }))
          }
          label="Registrar sus horas"
        />
      </div>
      {on && (
        <Field
          label="Horas que debe cumplir por quincena"
          hint={
            <>
              Su horario semanal da unas {fmtHours(suggested)} por quincena.{" "}
              {suggested > 0 && form.requiredHours !== suggested && (
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, requiredHours: suggested }))}
                  className="font-semibold text-brand hover:underline"
                >
                  Usar {fmtHours(suggested)}
                </button>
              )}
            </>
          }
        >
          <NumberInput
            value={form.requiredHours ?? null}
            onChange={(n) =>
              setForm((f) => ({
                ...f,
                requiredHours: n,
              }))
            }
            placeholder="Ej. 88"
            className={`${inputNumClass} max-w-40`}
          />
        </Field>
      )}
    </div>
  )
}

/* ------------------------------------------------------------ Pestaña 1 */

interface DatosTabProps {
  form: Draft
  setForm: React.Dispatch<React.SetStateAction<Draft>>
  setCategory: (c: EmployeeCategory) => void
  positionSuggestions: string[]
  editingId: string | null
  entries: TimeEntry[]
  closedPeriods: ClosedPeriod[]
  mismatches: ModalityMismatch[]
}

/** Aviso de pago proporcional cuando un salario fijo entra a mitad de quincena. */
function firstPeriodHint(form: Draft): string | undefined {
  if (form.paymentType !== "fixed" || !form.startDate) return undefined
  const { days, totalDays } = employmentIn(form, periodForDate(form.startDate))
  return days > 0 && days < totalDays
    ? `En su primera quincena cobra ${days} de ${totalDays} días del salario fijo.`
    : undefined
}

function DatosTab({
  form,
  setForm,
  setCategory,
  positionSuggestions,
  editingId,
  entries,
  closedPeriods,
  mismatches,
}: DatosTabProps) {
  const isEditing = editingId !== null
  // Con historial, la modalidad se cambia con fecha desde el panel de abajo:
  // editarla aquí reescribiría también las quincenas anteriores.
  const hasHistory = (form.modalityHistory ?? []).length > 0
  const hasPayHistory = (form.payHistory ?? []).length > 0
  return (
    <div className="space-y-4">
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Nombre completo" className="sm:col-span-2">
          <input
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            placeholder="Ej. María González"
            autoFocus
            className={inputClass}
          />
        </Field>

        <Field label="Cédula o pasaporte">
          <input
            value={form.idNumber}
            onChange={(e) =>
              setForm((f) => ({ ...f, idNumber: e.target.value }))
            }
            placeholder="8-123-4567"
            className={inputNumClass}
          />
        </Field>

        <Field label="Fecha de ingreso" hint={firstPeriodHint(form)}>
          <input
            type="date"
            value={form.startDate}
            onChange={(e) =>
              setForm((f) => ({ ...f, startDate: e.target.value }))
            }
            className={inputNumClass}
          />
        </Field>

        <Field label="Celular (opcional)">
          <input
            type="tel"
            value={form.phone ?? ""}
            onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
            placeholder="6000-0000"
            className={inputNumClass}
          />
        </Field>

        <Field label="Correo (opcional)">
          <input
            type="email"
            value={form.email ?? ""}
            onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
            placeholder="nombre@correo.com"
            className={inputClass}
          />
        </Field>

        {form.endDate && (
          <Field label="Último día de trabajo" className="sm:col-span-2">
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={form.endDate}
                onChange={(e) => {
                  const endDate = e.target.value
                  if (endDate) setForm((f) => ({ ...f, endDate }))
                }}
                className={inputNumClass}
              />
              <Button size="sm" onClick={() => setForm((f) => ({ ...f, endDate: "", active: true }))}>
                Quitar salida
              </Button>
            </div>
          </Field>
        )}

        <Field
          label="Cargo"
          className="sm:col-span-2"
          hint="Elige uno de la lista o escribe uno nuevo; queda disponible para el próximo colaborador."
        >
          <input
            value={form.position}
            onChange={(e) =>
              setForm((f) => ({ ...f, position: e.target.value }))
            }
            list="cargo-sugerencias"
            placeholder="Ej. Chofer, Ayudante, Administrativo…"
            className={inputClass}
          />
          <datalist id="cargo-sugerencias">
            {positionSuggestions.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </Field>

        <Field
          label={hasHistory ? "Modalidad vigente hoy" : "Categoría"}
          hint={
            hasHistory
              ? "Se cambia con «Registrar cambio» en el historial de abajo."
              : isEditing
                ? "Cambiarla aquí afecta a todas las quincenas abiertas. Si cambió a partir de una fecha, usa «Registrar cambio» abajo."
                : undefined
          }
        >
          {hasHistory ? (
            <div className="flex items-center gap-2 px-3 py-2 bg-sunken rounded-xl text-sm font-semibold text-fg">
              <span
                className={`w-2 h-2 rounded-full ${
                  form.category === "profesional" ? "bg-violet" : "bg-ok"
                }`}
              />
              {MODALITY_LABEL[form.category]}
            </div>
          ) : (
            <Segmented
              value={form.category}
              onChange={setCategory}
              options={[
                {
                  value: "profesional" as EmployeeCategory,
                  label: "Serv. profesional",
                },
                {
                  value: "empleado" as EmployeeCategory,
                  label: "Empleado regular",
                },
              ]}
            />
          )}
        </Field>

        {hasPayHistory ? (
          <Field label="Salario vigente hoy" hint="Se cambia en el historial de salario de abajo.">
            <div className="px-3 py-2 bg-sunken rounded-xl text-sm font-semibold text-fg">
              {describePay(form)}
            </div>
          </Field>
        ) : (
          <>
            <Field label="Método de pago">
              <Segmented
                value={form.paymentType}
                onChange={(paymentType: PaymentType) =>
                  setForm((f) => ({ ...f, paymentType }))
                }
                options={[
                  { value: "hourly" as PaymentType, label: "Por hora" },
                  { value: "daily" as PaymentType, label: "Por día" },
                  { value: "fixed" as PaymentType, label: "Salario fijo" },
                ]}
              />
            </Field>

            {form.paymentType === "daily" ? (
              <Field
                label="Salario por día (USD)"
                hint="Se paga esta cantidad completa por cada día trabajado, sin importar las horas."
              >
                <NumberInput
                  value={form.dailyRate}
                  onChange={(n) =>
                    setForm((f) => ({
                      ...f,
                      dailyRate: n,
                    }))
                  }
                  placeholder="0.00"
                  className={inputNumClass}
                />
              </Field>
            ) : form.paymentType === "fixed" ? (
              <Field
                label="Salario quincenal fijo (USD)"
                hint={
                  form.category === "empleado"
                    ? "Se paga completo cada quincena; los descuentos de ley salen de este monto. Solo una ausencia lo recorta."
                    : "Se paga completo cada quincena, sin importar los días u horas registrados. Solo una ausencia lo recorta."
                }
              >
                <NumberInput
                  value={form.fixedSalary}
                  onChange={(n) =>
                    setForm((f) => ({
                      ...f,
                      fixedSalary: n,
                    }))
                  }
                  placeholder="0.00"
                  className={inputNumClass}
                />
              </Field>
            ) : (
              <Field label="Salario por hora (USD)">
                <NumberInput
                  value={form.hourlyRate}
                  onChange={(n) =>
                    setForm((f) => ({
                      ...f,
                      hourlyRate: n,
                    }))
                  }
                  placeholder="0.00"
                  className={inputNumClass}
                />
              </Field>
            )}
            {isEditing && (
              <p className="sm:col-span-2 text-[0.6875rem] text-muted">
                Si cambias el salario, al guardar te preguntamos desde qué fecha.
              </p>
            )}
          </>
        )}
      </div>

      {form.paymentType === "fixed" && (
        <FixedHoursControl form={form} setForm={setForm} />
      )}

      {hasHistory ? null : form.category === "empleado" ? (
        <div className="bg-amber-soft border border-line rounded-2xl p-4 space-y-3">
          <p className="text-xs font-bold text-amber uppercase tracking-wide">
            Descuentos sobre el salario base
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Seguro social (%)">
              <NumberInput
                showZero
                max={100}
                value={form.socialSecurityRate}
                onChange={(n) =>
                  setForm((f) => ({
                    ...f,
                    socialSecurityRate: n,
                  }))
                }
                className={inputNumClass}
              />
            </Field>
            <Field label="Seguro educativo (%)">
              <NumberInput
                showZero
                max={100}
                value={form.educationRate}
                onChange={(n) =>
                  setForm((f) => ({
                    ...f,
                    educationRate: n,
                  }))
                }
                className={inputNumClass}
              />
            </Field>
          </div>
          <p className="text-[0.6875rem] text-amber">
            Los descuentos se aplican al salario base y a los días pagados, no a
            los recargos de horas extra ni de feriado.
          </p>
        </div>
      ) : (
        <p className="bg-violet-soft border border-line rounded-2xl p-3 text-xs text-violet">
          <strong>Sin descuentos</strong> de seguro social ni educativo para
          servicios profesionales.
        </p>
      )}

      {editingId && (
        <SaldoVacaciones
          employee={{ ...form, id: editingId }}
          entries={entries}
          onChange={(vacationBase) => setForm((f) => ({ ...f, vacationBase }))}
        />
      )}

      {editingId && (
        <HistorialSalario
          form={form}
          setForm={setForm}
          employeeId={editingId}
          closedPeriods={closedPeriods}
        />
      )}

      {isEditing && (
        <ModalityHistoryPanel
          form={form}
          setForm={setForm}
          mismatches={mismatches}
        />
      )}
    </div>
  )
}
