import { useMemo, useState } from "react"
import type { AppData, EmployeeSummary } from "../types"
import type { ProfileMeta } from "../store"
import {
  exportJSON,
  getPeriodDates,
  importJSON,
  mergeAppData,
  periodKey,
  periodLabel,
  profileLabel,
} from "../store"
import { calcTotals, fmt } from "../utils/calculations"
import { assertPayrollIntegrity, reopenPayroll } from "../utils/payrollClosure"
import { formatDate } from "../utils/dates"
import { CerrarQuincenaDialog } from "./EstadoQuincena"
import TraerDatos from "./TraerDatos"
import { storageUse } from "../persistence"
import Icon from "./Icon"
import ComprobanteConfig from "./ComprobanteConfig"
import HorasExtraConfig from "./HorasExtraConfig"
import { AjustesPatronales } from "./CostoPatronal"
import {
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  Field,
  NumberInput,
  IconButton,
  Modal,
  SectionTitle,
  Toggle,
  inputClass,
  inputNumClass,
} from "./ui"
import type { Tone } from "./ui"

interface Props {
  data: AppData
  /** El cálculo en vivo, no la foto congelada: es lo que se guardaría al cerrar. */
  liveSummaries: EmployeeSummary[]
  profiles: ProfileMeta[]
  activeProfileId: string
  onSwitchProfile: (id: string) => void
  onDeleteProfile: (id: string) => void
  onChange: (data: AppData) => void
  onNotify: (text: string, tone?: Tone) => void
  /** Tarjeta de la nube; ausente cuando el build no trae credenciales. */
  cloudPanel?: React.ReactNode
  /** Tarjeta de colores, letra y pantalla inicial. */
  appearance?: React.ReactNode
  /** Agrega lo de otra empresa y, si se pide, borra la de origen. */
  onBring: (merged: AppData, removeId: string | null) => boolean
  section: ConfigSection
  onSection: (section: ConfigSection) => void
}

export type ConfigSection = "empresa" | "pagos" | "comprobantes" | "respaldo"

const CONFIG_SECTIONS: { value: ConfigSection; label: string }[] = [
  { value: "empresa", label: "Empresa" },
  { value: "pagos", label: "Pagos" },
  { value: "comprobantes", label: "Comprobantes" },
  { value: "respaldo", label: "Respaldo" },
]

type Pending = "clear" | "close" | "reopen" | "import" | null

export default function Configuracion({
  data,
  liveSummaries,
  profiles,
  activeProfileId,
  onSwitchProfile,
  onDeleteProfile,
  onChange,
  onNotify,
  cloudPanel,
  appearance,
  onBring,
  section,
  onSection,
}: Props) {
  const [pending, setPending] = useState<Pending>(null)
  const [importedData, setImportedData] = useState<AppData | null>(null)
  const [pendingProfile, setPendingProfile] = useState<ProfileMeta | null>(null)
  const [bringing, setBringing] = useState(false)

  const { currentPeriod } = data
  const { start, end } = getPeriodDates(currentPeriod)
  const key = periodKey(currentPeriod)
  const closed = data.closedPeriods.find((c) => c.key === key) ?? null

  const periodEntries = useMemo(
    () => data.timeEntries.filter((e) => e.date >= start && e.date <= end),
    [data.timeEntries, start, end],
  )
  const liveTotals = useMemo(() => calcTotals(liveSummaries), [liveSummaries])

  const set = <K extends keyof AppData>(k: K, v: AppData[K]) =>
    onChange({ ...data, [k]: v })

  function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    importJSON(file)
      .then((d) => {
        setImportedData(d)
        setPending("import")
      })
      .catch((err: Error) => onNotify(err.message, "danger"))
  }

  function clearPeriod() {
    // El botón anterior borraba del día 1 al 31 del mes: al limpiar la segunda
    // quincena se llevaba también la primera, ya pagada.
    onChange({
      ...data,
      timeEntries: data.timeEntries.filter(
        (e) => e.date < start || e.date > end,
      ),
      manualAdjustments: data.manualAdjustments.filter(
        (a) => a.periodKey !== key,
      ),
    })
    onNotify(
      `${periodEntries.length} registros eliminados de la quincena`,
      "danger",
    )
    setPending(null)
  }

  function reopenPeriod() {
    onChange(reopenPayroll(data))
    onNotify("Quincena reabierta; el cierre anterior se conserva en el historial", "amber")
    setPending(null)
  }

  return (
    <div className="space-y-5 max-w-3xl">
      <SectionTitle
        title="Configuración"
        subtitle="Elige qué quieres ajustar"
      />

      <div className="flex bg-sunken rounded-xl p-0.5 gap-0.5" role="group" aria-label="Partes de Configuración">
        {CONFIG_SECTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => onSection(o.value)}
            aria-pressed={section === o.value}
            className={`flex-auto rounded-[10px] px-2 py-2.5 text-xs sm:text-sm font-semibold transition-colors ${
              section === o.value ? "bg-surface text-fg shadow-card" : "text-muted hover:text-fg"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>

      {section === "empresa" && (
        <>
      {/* Empresa y apariencia */}
      <Card>
        <CardHeader
          title="Empresa"
          subtitle="El nombre aparece en los PDF y en el menú de empresas"
        />
        <div>
          <Field label="Nombre de la empresa">
            <input
              value={data.companyName}
              onChange={(e) => set("companyName", e.target.value)}
              placeholder="Ej. ACME, S.A."
              className={inputClass}
            />
          </Field>
        </div>
      </Card>
      {cloudPanel}
      {/* Perfiles */}
      {profiles.length > 1 && (
        <Card>
          <CardHeader
            title="Empresas"
            subtitle="Cada una con sus colaboradores, planillas y contabilidad por separado"
          />
          <div className="border border-line rounded-2xl divide-y divide-line">
            {profiles.map((p) => {
              const active = p.id === activeProfileId
              return (
                <div
                  key={p.id}
                  className="flex items-center gap-3 px-4 py-3 first:rounded-t-2xl last:rounded-b-2xl"
                >
                  <Icon
                    name="building"
                    className={`w-4 h-4 shrink-0 ${active ? "text-brand" : "text-subtle"}`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-fg truncate">
                      {profileLabel(p)}
                    </div>
                    {active && (
                      <div className="text-[0.6875rem] text-brand font-semibold">
                        En uso
                      </div>
                    )}
                  </div>
                  {!active && (
                    <Button onClick={() => onSwitchProfile(p.id)}>Abrir</Button>
                  )}
                  <IconButton
                    icon="trash"
                    label={`Eliminar ${profileLabel(p)}`}
                    tone="danger"
                    onClick={() => setPendingProfile(p)}
                  />
                </div>
              )
            })}
          </div>
          <p className="text-[0.6875rem] text-subtle mt-3">
            Para crear otra empresa usa el selector de arriba a la izquierda.
          </p>
        </Card>
      )}
      <Card>
        <CardHeader title="Secciones de la app" />
        <div className="border border-line rounded-2xl divide-y divide-line">
          <SettingRow
            title="Contabilidad"
            desc={
              data.accountingEnabled
                ? "Apágalo para dejar la aplicación solo en nómina: colaboradores, registro diario y planilla. Tus movimientos no se borran."
                : `Apagado. Los ${data.transactions.length} movimientos registrados siguen guardados y vuelven a aparecer al encenderlo.`
            }
            checked={data.accountingEnabled}
            onChange={(v) => set("accountingEnabled", v)}
          />
        </div>
      </Card>
      {appearance}
        </>
      )}

      {section === "pagos" && (
        <>
      {/* Cierre de quincena */}
      <Card>
        <CardHeader
          title="Cierre de quincena"
          subtitle={`${periodLabel(currentPeriod)}: del ${formatDate(start)} al ${formatDate(end)}`}
        />
        {closed ? (
          <div className="flex items-start gap-3 bg-amber-soft rounded-2xl p-4">
            <span className="text-amber mt-0.5">
              <Icon name="lock" className="w-5 h-5" />
            </span>
            <div className="flex-1">
              <p className="text-sm font-bold text-fg">Quincena cerrada</p>
              <p className="text-xs text-muted mt-0.5">
                Cerrada el {new Date(closed.closedAt).toLocaleString("es-PA")}{" "}
                con {closed.summaries.length} colaboradores y un total de $
                {fmt(calcTotals(closed.summaries).totalPay)}. Editar tarifas o
                registros ya no cambia estos montos.
              </p>
              <Button
                className="mt-3"
                icon="unlock"
                onClick={() => setPending("reopen")}
              >
                Reabrir quincena
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-3 bg-raised rounded-2xl p-4">
            <span className="text-brand mt-0.5">
              <Icon name="checkCircle" className="w-5 h-5" />
            </span>
            <div className="flex-1">
              <p className="text-sm font-bold text-fg">Quincena abierta</p>
              <p className="text-xs text-muted mt-0.5">
                Al cerrarla se guarda una copia del cálculo actual (
                {liveSummaries.length} colaboradores, total $
                {fmt(liveTotals.totalPay)}) y el registro pasa a solo lectura. Así un
                cambio de tarifa no altera lo que ya pagaste.
              </p>
              <Button
                variant="primary"
                className="mt-3"
                icon="lock"
                disabled={liveSummaries.length === 0}
                onClick={() => setPending("close")}
              >
                Cerrar quincena
              </Button>
            </div>
          </div>
        )}
      </Card>
      {/* Reglas de cálculo */}
      <Card>
        <CardHeader
          title="Reglas de cálculo"
          subtitle="Se aplican a todas las quincenas abiertas; las cerradas conservan sus montos"
        />
        <div className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-4">
            <Field
              label="Horas extra después de"
              hint="Horas de trabajo en un día"
            >
              <NumberInput
                required
                showZero
                min={1}
                max={24}
                value={data.overtimeThreshold}
                onChange={(n) =>
                  set("overtimeThreshold", n)
                }
                className={inputNumClass}
              />
            </Field>
            <Field
              label="Horas de un día completo"
              hint="Las que se pagan en vacaciones o feriado sin trabajar"
            >
              <NumberInput
                required
                showZero
                min={1}
                max={24}
                value={data.standardDayHours}
                onChange={(n) =>
                  set("standardDayHours", n)
                }
                className={inputNumClass}
              />
            </Field>
            <Field
              label="Pago por feriado trabajado"
              hint={data.overtimeMode === "legal" ? "Solo servicios profesionales; a los empleados, ×2.5 por ley" : "Por cuánto se multiplica la hora: 1.5 es 50% más"}
            >
              <NumberInput
                required
                showZero
                min={1}
                max={4}
                value={data.holidayRate}
                onChange={(n) =>
                  set("holidayRate", n)
                }
                className={inputNumClass}
              />
            </Field>
          </div>

          <div className="border border-line rounded-2xl divide-y divide-line">
            <SettingRow
              title="Pagar días de vacaciones"
              desc={`Suma ${data.standardDayHours} h a la tarifa normal por cada día marcado como vacaciones`}
              checked={data.payVacations}
              onChange={(v) => set("payVacations", v)}
            />
            <SettingRow
              title="Pagar feriados no trabajados"
              desc="Si nadie trabajó, se paga igual como un día completo"
              checked={data.payHolidays}
              onChange={(v) => set("payHolidays", v)}
            />
            <SettingRow
              title="La empresa paga la incapacidad"
              desc="En Panamá la incapacidad suele cubrirla la CSS, no la empresa"
              checked={data.paySickLeave}
              onChange={(v) => set("paySickLeave", v)}
            />
          </div>
        </div>
      </Card>
      <HorasExtraConfig data={data} onChange={(v) => set("overtimeMode", v)} />

      <AjustesPatronales value={data.employerCosts} onChange={(v) => set("employerCosts", v)} />
        </>
      )}

      {section === "comprobantes" && (
        <>
      <ComprobanteConfig
        key={activeProfileId}
        data={data}
        onChange={(v) => set("payslip", v)}
        onNotify={onNotify}
      />
        </>
      )}

      {section === "respaldo" && (
        <>
      {/* Datos */}
      <Card>
        <CardHeader
          title="Respaldo y datos"
          subtitle="Una copia en un archivo por si pierdes o cambias de equipo"
        />
        <div className="space-y-2.5">
          <DataRow
            title="Descargar una copia"
            desc="Descarga colaboradores, registros y configuración"
            action={
              <Button
                icon="download"
                onClick={() => {
                  exportJSON(data)
                  onNotify("Respaldo descargado")
                }}
              >
                Descargar
              </Button>
            }
          />
          <DataRow
            title="Cargar una copia"
            desc="Junta el archivo con lo que ya tienes o reemplaza todo"
            action={
              <label className="inline-flex items-center gap-2 px-3.5 py-2 bg-brand text-brand-fg rounded-xl text-sm font-semibold hover:bg-brand-hover cursor-pointer">
                <Icon name="upload" />
                Cargar
                <input
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={handleImport}
                />
              </label>
            }
          />
          {profiles.length > 1 && (
            <DataRow
              title="Traer datos de otra empresa"
              desc="Junta aquí los colaboradores y quincenas de otra empresa de este equipo"
              action={
                <Button icon="copy" onClick={() => setBringing(true)}>
                  Traer
                </Button>
              }
            />
          )}
          <DataRow
            title="Vaciar la quincena actual"
            desc={`Elimina los ${periodEntries.length} registros entre ${formatDate(start)} y ${formatDate(end)}`}
            danger
            action={
              <Button
                variant="danger"
                icon="trash"
                disabled={periodEntries.length === 0 || !!closed}
                onClick={() => setPending("clear")}
              >
                Vaciar
              </Button>
            }
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-5">
          <Stat label="Colaboradores" value={data.employees.length} />
          <Stat
            label="Activos"
            value={data.employees.filter((e) => e.active).length}
          />
          <Stat label="Registros totales" value={data.timeEntries.length} />
          <Stat label="Quincenas cerradas" value={data.closedPeriods.length} />
        </div>

        <StorageMeter />

        <p className="mt-4 flex items-center gap-2 text-xs text-ok">
          <Icon name="checkCircle" className="w-3.5 h-3.5" />
          Autoguardado activo en este navegador
        </p>
      </Card>
        </>
      )}

      {pendingProfile && (
        <ConfirmDialog
          title="Eliminar empresa"
          message={
            <>
              Se borrarán todos los datos de{" "}
              <strong className="text-fg">
                {profileLabel(pendingProfile)}
              </strong>
              : colaboradores, registros, planillas cerradas, préstamos y
              contabilidad. Las demás empresas no se tocan.
              <br />
              <br />
              Esto no se puede deshacer. Si quieres conservar una copia, ábrela
              primero y descarga su copia en Respaldo.
            </>
          }
          confirmLabel="Eliminar empresa"
          onConfirm={() => {
            onDeleteProfile(pendingProfile.id)
            setPendingProfile(null)
          }}
          onCancel={() => setPendingProfile(null)}
        />
      )}

      {pending === "clear" && (
        <ConfirmDialog
          title="Vaciar la quincena actual"
          message={
            <>
              Se eliminarán{" "}
              <strong className="text-fg">
                {periodEntries.length} registros
              </strong>{" "}
              entre {formatDate(start)} y {formatDate(end)}. Las demás quincenas
              no se tocan. Si te arrepientes, usa Deshacer antes de cerrar la
              aplicación.
            </>
          }
          confirmLabel="Vaciar quincena"
          onConfirm={clearPeriod}
          onCancel={() => setPending(null)}
        />
      )}

      {pending === "close" && (
        <CerrarQuincenaDialog
          data={data}
          liveSummaries={liveSummaries}
          onChange={onChange}
          onNotify={onNotify}
          onClose={() => setPending(null)}
        />
      )}

      {pending === "reopen" && (
        <ConfirmDialog
          title="Reabrir la quincena"
          message="El cierre anterior se conservará en el historial. Los cambios posteriores se calcularán con los datos actuales y el próximo cierre tendrá una nueva revisión."
          confirmLabel="Reabrir"
          onConfirm={reopenPeriod}
          onCancel={() => setPending(null)}
        />
      )}

      {pending === "import" && importedData && (
        <Modal
          title="Importar respaldo"
          onClose={() => {
            setImportedData(null)
            setPending(null)
          }}
          width="max-w-sm"
          footer={
            <>
              <Button
                onClick={() => {
                  setImportedData(null)
                  setPending(null)
                }}
                className="flex-1"
              >
                Cancelar
              </Button>
              <Button
                variant="danger"
                className="flex-1"
                onClick={() => {
                  try { assertPayrollIntegrity(data, importedData) }
                  catch (err) {
                    onNotify(`${err instanceof Error ? err.message : "El respaldo no conserva el historial."} Usa Fusionar o impórtalo en una empresa nueva.`, "amber")
                    return
                  }
                  onChange(importedData)
                  onNotify("Datos reemplazados")
                  setImportedData(null)
                  setPending(null)
                }}
              >
                Reemplazar todo
              </Button>
              <Button
                variant="primary"
                className="flex-1"
                onClick={() => {
                  const { data: merged, preview } = mergeAppData(
                    data,
                    importedData,
                  )
                  onChange(merged)
                  onNotify(
                    `Fusionado: ${preview.newEmployees} colaboradores nuevos, ${preview.newEntries} registros nuevos` +
                      (preview.updatedEntries > 0
                        ? `, ${preview.updatedEntries} registros actualizados`
                        : ""),
                  )
                  setImportedData(null)
                  setPending(null)
                }}
              >
                Fusionar
              </Button>
            </>
          }
        >
          <div className="text-sm text-muted leading-relaxed space-y-3">
            <p>
              El archivo contiene{" "}
              <strong className="text-fg">
                {importedData.employees.length} colaboradores
              </strong>{" "}
              y{" "}
              <strong className="text-fg">
                {importedData.timeEntries.length} registros
              </strong>
              . Los datos actuales tienen {data.employees.length}{" "}
              colaboradores y {data.timeEntries.length} registros.
            </p>
            <p>
              <strong className="text-fg">Fusionar</strong> agrega lo nuevo del
              archivo sin borrar lo que no choca con él (por ejemplo, el
              registro de otro colaborador). Solo se sobrescribe lo que
              coincide en colaborador y fecha, o el mismo elemento por id.
            </p>
            <p>
              <strong className="text-fg">Reemplazar todo</strong> descarta
              los datos actuales y deja solo lo que trae el archivo. Exporta
              un respaldo antes si no estás seguro.
            </p>
          </div>
        </Modal>
      )}

      {bringing && (
        <TraerDatos
          data={data}
          sources={profiles.filter((p) => p.id !== activeProfileId)}
          onBring={onBring}
          onNotify={onNotify}
          onClose={() => setBringing(false)}
        />
      )}
    </div>
  )
}

/* --------------------------------------------------------------------- */

function SettingRow({
  title,
  desc,
  checked,
  onChange,
}: {
  title: string
  desc: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-4 p-3.5">
      <div className="min-w-0">
        <div className="text-sm font-semibold text-fg">{title}</div>
        <div className="text-xs text-muted mt-0.5">{desc}</div>
      </div>
      <Toggle checked={checked} onChange={onChange} label={title} />
    </div>
  )
}

function DataRow({
  title,
  desc,
  action,
  danger,
}: {
  title: string
  desc: string
  action: React.ReactNode
  danger?: boolean
}) {
  return (
    <div
      className={`flex items-center justify-between gap-4 p-3.5 rounded-2xl ${
        danger ? "bg-danger-soft" : "bg-raised"
      }`}
    >
      <div className="min-w-0">
        <div
          className={`text-sm font-semibold ${
            danger ? "text-danger" : "text-fg"
          }`}
        >
          {title}
        </div>
        <div
          className={`text-xs mt-0.5 ${
            danger ? "text-danger opacity-80" : "text-muted"
          }`}
        >
          {desc}
        </div>
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  )
}

/** Cuánto del espacio del navegador está ocupado, antes de que se llene. */
function StorageMeter() {
  const used = storageUse()
  if (used === null) return null
  const percent = Math.min(100, Math.round(used * 100))
  const tight = percent >= 70
  return (
    <div className="mt-4">
      <div className="flex justify-between text-xs text-muted mb-1">
        <span>Espacio usado en este equipo</span>
        <span className="num font-bold text-fg">{percent}%</span>
      </div>
      <div className="h-2 rounded-full bg-sunken overflow-hidden">
        <div
          className={`h-full rounded-full ${tight ? "bg-amber" : "bg-brand"}`}
          style={{ width: `${Math.max(1, percent)}%` }}
        />
      </div>
      {tight && (
        <p className="text-xs text-amber font-semibold mt-1.5">
          Se está llenando. Descarga un respaldo y elimina de este equipo las empresas que ya no uses.
        </p>
      )}
    </div>
  )
}

interface StatProps {
  label: string
  value: number
}

function Stat({ label, value }: StatProps) {
  return (
    <div className="bg-raised rounded-2xl p-3 text-center">
      <div className="num text-2xl font-extrabold text-fg">{value}</div>
      <div className="text-[0.6875rem] text-muted mt-0.5">{label}</div>
    </div>
  )
}
