import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import type { SetStateAction } from "react"
import type { AppData, Employee, EmployeeSummary, PayPeriod } from "./types"
import type { ProfileIndex } from "./store"
import {
  createProfile,
  createProfileWithData,
  deleteProfile,
  exportJSON,
  getPeriodDates,
  loadIndex,
  loadProfileData,
  MONTHS_ES,
  periodForDate,
  periodKey,
  profileLabel,
  saveIndex,
  saveProfileData,
  shiftPeriod,
  syncProfileName,
  storageFailure,
} from "./store"
import { StorageFailure } from "./persistence"
import StorageRecovery from "./components/StorageRecovery"
import EstadoQuincena, { CerrarQuincenaDialog } from "./components/EstadoQuincena"
import PrimerosPasos, { firstSteps } from "./components/PrimerosPasos"
import { useUndo } from "./useUndo"
import { useToday } from "./useToday"
import { employerCostsFor, employerRates } from "./utils/employerCosts"
import { periodToCloseToday } from "./utils/periodStatus"
import { loadPrefs, savePrefs, ACCENTS } from "./prefs"
import type { Prefs } from "./prefs"
import { canWrite } from "./cloud/client"
import type { ToastAction, Tone } from "./components/ui"
import { calcPeriodSummaries, rulesFrom } from "./utils/calculations"
import { payrollReportData, recalculateClosedPeriod } from "./utils/payrollClosure"
import type { ConfigSection } from "./components/Configuracion"
import { periodLabel } from "./store"
import { overdueBills } from "./utils/fixedExpenses"
import { todayISO } from "./utils/dates"
import { useCloud } from "./cloud/useCloud"
import { useTableta } from "./useTableta"
import { SHOW_DECIMO, SHOW_LIQUIDACION } from "./features"
import TabletaPanel from "./components/TabletaPanel"
import { SECTIONS } from "./cloud/sections"
import type { Section } from "./cloud/sections"
import { CloudBanner, CloudButton, ConflictDialog, MergePrompt } from "./components/Nube"
import NubePanel from "./components/NubePanel"
import Apariencia from "./components/Apariencia"
import Dashboard from "./components/Dashboard"
import Icon from "./components/Icon"
import type { IconName } from "./components/Icon"
import {
  Button,
  Field,
  Modal,
  Segmented,
  ToastStack,
  inputClass,
  useToasts,
} from "./components/ui"

/**
 * El dashboard es la pantalla de entrada y se carga de una. El resto viaja en
 * su propio chunk: la contabilidad arrastra cuatro vistas con gráficas, y no
 * tiene por qué descargarla quien solo viene a revisar la planilla.
 *
 * Los exportadores —SheetJS y jsPDF suman más de medio megabyte— se importan
 * dentro de `runExport`, así que solo bajan cuando alguien exporta de verdad.
 */
const Empleados = lazy(() => import("./components/Empleados"))
const RegistroDiario = lazy(() => import("./components/RegistroDiario"))
const Contabilidad = lazy(() => import("./components/Contabilidad"))
const Costos = lazy(() => import("./components/Costos"))
const Gastos = lazy(() => import("./components/Gastos"))
const Configuracion = lazy(() => import("./components/Configuracion"))
const Decimo = lazy(() => import("./components/Decimo"))
const Liquidacion = lazy(() => import("./components/Liquidacion"))
const Tableta = lazy(() => import("./components/Tableta"))

type Tab =
  | "dashboard"
  | "empleados"
  | "registro"
  | "contabilidad"
  | "costos"
  | "gastos"
  | "config"

interface TabDef {
  id: Tab
  label: string
  short: string
  icon: IconName
}

const TABS: TabDef[] = [
  { id: "dashboard", label: "Inicio", short: "Inicio", icon: "dashboard" },
  { id: "empleados", label: "Colaboradores", short: "Equipo", icon: "users" },
  {
    id: "registro",
    label: "Registro Diario",
    short: "Registro",
    icon: "calendar",
  },
  {
    id: "contabilidad",
    label: "Contabilidad",
    short: "Cuentas",
    icon: "receipt",
  },
  { id: "costos", label: "Caja", short: "Caja", icon: "building" },
  { id: "gastos", label: "Gastos", short: "Gastos", icon: "bolt" },
  { id: "config", label: "Configuración", short: "Ajustes", icon: "settings" },
]

/**
 * Secciones de la nube que esta versión sabe mostrar: las que tienen su
 * pestaña. Cuando exista la de Costos, esa sección se habilita sola.
 */
const SUPPORTED_SECTIONS = (Object.keys(SECTIONS) as Section[]).filter((s) =>
  TABS.some((t) => t.id === SECTIONS[s].tab),
)

export default function App() {
  // Índice y datos se leen juntos una sola vez: el perfil activo decide qué
  // AppData cargar, y llamarlos por separado leería el índice dos veces.
  const [boot] = useState(() => {
    const index = loadIndex()
    return { index, data: loadProfileData(index.activeId) }
  })
  const [index, setIndex] = useState<ProfileIndex>(boot.index)
  const [data, setData] = useState<AppData>(boot.data)
  const [localSaved, setLocalSaved] = useState<AppData>(boot.data)
  const [localError, setLocalError] = useState<StorageFailure | null>(null)
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs)
  const setPrefs = useCallback((next: Prefs) => {
    setPrefsState(next)
    savePrefs(next)
  }, [])
  const [configSection, setConfigSection] = useState<ConfigSection>("empresa")
  const [tab, setTab] = useState<Tab>(
    () => TABS.find((t) => t.id === prefs.startTab)?.id ?? "dashboard",
  )
  const accounting = data.accountingEnabled
  const tabs = useMemo(
    () => (accounting ? TABS : TABS.filter((t) => t.id !== "contabilidad")),
    [accounting],
  )
  // Apagar el módulo estando parado en él dejaría la pestaña sin destino.
  const baseTab: Tab = !accounting && tab === "contabilidad" ? "dashboard" : tab
  const [exportMenu, setExportMenu] = useState(false)
  const [showDecimo, setShowDecimo] = useState(false)
  const [settling, setSettling] = useState<Employee | null>(null)
  const [closingToday, setClosingToday] = useState(false)
  const today = useToday()
  const [profileMenu, setProfileMenu] = useState(false)
  // La altura de la barra superior fija (cambia con sus filas y avisos) se
  // publica como variable CSS para que los encabezados pegajosos de las tablas
  // se queden justo debajo de ella.
  const headerRef = useCallback((el: HTMLElement | null) => {
    if (!el) return
    const root = document.documentElement
    const update = () =>
      root.style.setProperty("--app-header-h", `${el.offsetHeight}px`)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const [creatingProfile, setCreatingProfile] = useState(false)
  const [newProfile, setNewProfile] = useState("")
  const [savedFlash, setSavedFlash] = useState(false)
  const { toasts, push, dismiss } = useToasts()
  const hideFlash = useRef<ReturnType<typeof setTimeout>>(undefined)

  // Sin esto el indicador "Guardado" parpadea al abrir la aplicación,
  // antes de que el usuario haya cambiado nada.
  const firstRender = useRef(true)
  const lastSaved = useRef({ id: boot.index.activeId, data: boot.data })

  const activeId = index.activeId
  const failLocal = useCallback((err: unknown) => {
    setLocalError(err instanceof StorageFailure ? err : new StorageFailure("unavailable", err instanceof Error ? err.message : "No se pudo guardar en este equipo."))
  }, [])
  const persist = useCallback((id: string, value: AppData) => {
    if (!saveProfileData(id, value)) {
      const failure = storageFailure()
      // Lo guardado sigue sano: se descarta solo el cambio que no se podía
      // hacer y se explica, en vez de detener toda la aplicación.
      if (failure?.kind === "rejected" && lastSaved.current.id === id) {
        setData(lastSaved.current.data)
        push(`Ese cambio no se guardó. ${failure.message}`, "danger")
        return false
      }
      failLocal(failure)
      return false
    }
    return true
  }, [failLocal, push])

  const { edit: applyEdit, undo, clear: clearUndo, canUndo, version, editedAt } = useUndo(data, setData, activeId)

  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === null || event.key === `planilla_data_${activeId}` || event.key === "planilla_profiles" || event.key === "planilla_cloud_links")) {
        failLocal(new StorageFailure("changed", "Otra pestaña modificó los datos de este equipo. Descarga tus cambios en memoria antes de recargar.", event.key ?? undefined))
      }
    }
    window.addEventListener("storage", changed)
    return () => window.removeEventListener("storage", changed)
  }, [activeId, failLocal])

  useEffect(() => {
    if (localError) return
    if (lastSaved.current.id === activeId && lastSaved.current.data === data) {
      firstRender.current = false
      setLocalSaved(data)
      return
    }
    // Abrir una empresa nunca reescribe la copia que acabamos de leer.
    if (firstRender.current) {
      firstRender.current = false
      lastSaved.current = { id: activeId, data }
      setLocalSaved(data)
      return
    }

    /**
     * Serializar todo el estado —incluidos los adjuntos en base64— en cada
     * tecla bloqueaba el hilo principal mientras se escribía. Se agrupa en una
     * sola escritura al frenar; el `beforeunload` cubre el caso de cerrar la
     * pestaña dentro de esa ventana.
     */
    const flush = (event?: Event) => {
      const ok = persist(activeId, data)
      if (!ok) {
        if (event?.type === "beforeunload") { event.preventDefault(); (event as BeforeUnloadEvent).returnValue = "" }
        return
      }
      // El nombre del perfil es el de la empresa: si cambió, el selector tiene
      // que reflejarlo sin obligar a recargar.
      let renamed: ProfileIndex | null
      try { renamed = syncProfileName(index, activeId, data.companyName) }
      catch (err) { failLocal(err); return }
      if (renamed) setIndex(renamed)
      setLocalSaved(data)
      lastSaved.current = { id: activeId, data }
      setSavedFlash(true)
      hideFlash.current = setTimeout(() => setSavedFlash(false), 1400)
    }

    const timer = setTimeout(flush, 400)
    window.addEventListener("beforeunload", flush)
    window.addEventListener("pagehide", flush)
    const hidden = () => { if (document.visibilityState === "hidden") flush() }
    document.addEventListener("visibilitychange", hidden)
    return () => {
      clearTimeout(timer)
      clearTimeout(hideFlash.current)
      window.removeEventListener("beforeunload", flush)
      window.removeEventListener("pagehide", flush)
      document.removeEventListener("visibilitychange", hidden)
    }
  }, [data, activeId, index, localError, persist, failLocal])

  // El tema vive en `data-theme` sobre <html>; "sistema" se resuelve aquí.
  useEffect(() => {
    const root = document.documentElement
    const mq = window.matchMedia("(prefers-color-scheme: dark)")
    const apply = () => {
      root.dataset.theme =
        data.theme === "system" ? (mq.matches ? "dark" : "light") : data.theme
    }
    apply()
    mq.addEventListener("change", apply)
    return () => mq.removeEventListener("change", apply)
  }, [data.theme])

  const accent = prefs.accents[activeId] ?? "azul"
  useEffect(() => {
    const root = document.documentElement
    root.dataset.accent = accent
    root.dataset.text = prefs.textSize
  }, [accent, prefs.textSize])

  // Escape cierra cualquier menú abierto, igual que las ventanas.
  useEffect(() => {
    if (!exportMenu && !profileMenu) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      setExportMenu(false)
      setProfileMenu(false)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [exportMenu, profileMenu])

  // Depende de los parámetros de cálculo, no de `data` entero: antes
  // cualquier cambio —un movimiento contable, el tema— devolvía un objeto nuevo
  // e invalidaba el recálculo de toda la planilla.
  const rules = useMemo(
    () => rulesFrom(data),
    [
      data.overtimeThreshold,
      data.standardDayHours,
      data.holidayRate,
      data.payVacations,
      data.payHolidays,
      data.paySickLeave,
      data.overtimeMode,
    ],
  )

  /** Cuántos registros dependen de cada colaborador; ver `Empleados`. */
  const employeeHistory = useMemo(() => {
    const counts = new Map<string, number>()
    const bump = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1)
    for (const entry of data.timeEntries) bump(entry.employeeId)
    for (const loan of data.loans) bump(loan.employeeId)
    for (const adjustment of data.manualAdjustments) bump(adjustment.employeeId)
    for (const period of [...data.closedPeriods, ...data.payrollArchives]) {
      for (const summary of period.summaries) bump(summary.employee.id)
    }
    return counts
  }, [data.timeEntries, data.loans, data.manualAdjustments, data.closedPeriods, data.payrollArchives])

  const key = periodKey(data.currentPeriod)
  const closed = useMemo(
    () => data.closedPeriods.find((c) => c.key === key) ?? null,
    [data.closedPeriods, key],
  )

  const liveSummaries = useMemo(
    () =>
      calcPeriodSummaries(
        data.employees,
        data.timeEntries,
        data.currentPeriod,
        rules,
        data.loans,
        data.manualAdjustments,
      ),
    [
      data.employees,
      data.timeEntries,
      data.currentPeriod,
      rules,
      data.loans,
      data.manualAdjustments,
    ],
  )

  // Una quincena cerrada muestra su foto congelada: cambiar una tarifa hoy
  // no debe reescribir una planilla que ya se pagó.
  const summaries: EmployeeSummary[] = closed ? closed.summaries : liveSummaries

  // El 15 y el último día del mes se ofrece cerrar, desde cualquier pestaña.
  const periodDue = useMemo(() => periodToCloseToday(data, today), [data, today])

  const setPeriod = useCallback((p: PayPeriod) => {
    setData((d) => ({ ...d, currentPeriod: p }))
  }, [])

  /**
   * Cambiar de empresa. Se descarga la actual antes de soltarla: el guardado
   * normal está diferido, y sin este volcado los últimos segundos de trabajo se
   * perderían al reemplazar el estado.
   */
  const switchProfile = useCallback(
    (id: string) => {
      if (id === activeId) return
      if (!persist(activeId, data)) return
      try {
      const incoming = loadProfileData(id)
      const next = { ...index, activeId: id }
      saveIndex(next)
      setIndex(next)
      setData(incoming)
      setTab("dashboard")
      firstRender.current = true
      setProfileMenu(false)
      } catch (err) { failLocal(err) }
    },
    [activeId, data, index, persist, failLocal],
  )

  const addProfile = useCallback(
    (name: string) => {
      if (!persist(activeId, data)) return
      try {
      const created = createProfile(index, name)
      setIndex(created.index)
      setData(created.data)
      setConfigSection("empresa")
      setTab("config")
      firstRender.current = true
      setProfileMenu(false)
      push(`Perfil «${name}» creado`)
      } catch (err) { failLocal(err) }
    },
    [activeId, data, index, push, persist, failLocal],
  )

  /** Abre como perfil nuevo una empresa bajada de la nube. */
  const openAsNewProfile = useCallback(
    (incoming: AppData) => {
      if (!persist(activeId, data)) throw storageFailure()!
      const created = createProfileWithData(index, incoming)
      setIndex(created.index)
      setData(created.data)
      setTab("dashboard")
      firstRender.current = true
      setProfileMenu(false)
      return created.id
    },
    [activeId, data, index],
  )

  /**
   * Borra las copias locales de empresas de la nube (al cerrar sesión en un
   * equipo compartido). Si eran todas, deja un perfil vacío: la app necesita
   * al menos uno.
   */
  const forgetProfiles = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return
      try {
      const gone = new Set(ids)
      if (!gone.has(activeId) && !persist(activeId, data)) return
      let next = index
      if (next.profiles.every((p) => gone.has(p.id))) {
        next = createProfile(next, "").index
      }
      for (const id of ids) next = deleteProfile(next, id) ?? next
      if (gone.has(next.activeId)) next = { ...next, activeId: next.profiles[0].id }
      saveIndex(next)
      setIndex(next)
      setData(loadProfileData(next.activeId))
      setTab("dashboard")
      firstRender.current = true
      } catch (err) { failLocal(err) }
    },
    [activeId, data, index, persist, failLocal],
  )

  /**
   * Resultado de fusionar una copia local con la nube: queda en `keepId`
   * (activo desde ahora) y la copia local ya fusionada se borra.
   */
  const adoptMerged = useCallback(
    (keepId: string, merged: AppData, dropId: string | null) => {
      if (activeId !== keepId && activeId !== dropId && !persist(activeId, data)) throw storageFailure()!
      // Conservar el perfil origen hasta que destino e índice estén guardados.
      if (keepId !== activeId) loadProfileData(keepId)
      if (!saveProfileData(keepId, merged, "cloud")) {
        const err = storageFailure()!
        failLocal(err)
        throw err
      }
      let next = index
      next = {
        activeId: keepId,
        profiles: next.profiles.map((p) =>
          p.id === keepId ? { ...p, name: merged.companyName } : p,
        ),
      }
      saveIndex(next)
      if (dropId) next = deleteProfile(next, dropId) ?? next
      if (keepId !== activeId) {
        firstRender.current = true
        setTab("dashboard")
      }
      setIndex(next)
      setData(merged)
      setProfileMenu(false)
    },
    [activeId, data, index, persist, failLocal],
  )

  const cloud = useCloud({
    onStorageError: failLocal,
    enabled: localError === null,
    persisted: localSaved === data,
    activeId,
    data,
    setData,
    notify: push,
    openAsNewProfile,
    switchProfile,
    forgetProfiles,
    supportedSections: SUPPORTED_SECTIONS,
    profiles: index.profiles,
    adoptMerged,
  })

  /**
   * Un rango por secciones (Asistencia, Costos…) ve solo sus pestañas y la
   * de su cuenta. Es comodidad, no seguridad: sus datos locales ya llegan
   * recortados desde la nube, sin salarios.
   */
  const restricted = cloud.restricted
  // Sin nube no hay rangos: quien usa la app es el dueño. Con nube, solo el
  // rango que administra la empresa.
  const isAdmin = !cloud.access || cloud.access.managesMembers
  // Solo lectura ve la empresa completa pero no la modifica.
  const readOnlyAll = cloud.access !== null && !cloud.access.writesAll
  // Quien solo mira podía escribir aquí y creer que había guardado: esos
  // cambios nunca llegaban a la nube.
  const viewOnly = cloud.access !== null && !canWrite(cloud.access)
  const canCloseToday = periodDue !== null && !viewOnly && !restricted
  const blockedAt = useRef(0)

  const { tableta, setTableta, markTime } = useTableta({
    activeId,
    data,
    setData,
    persisted: localSaved === data,
    enabled: localError === null,
    cloud,
  })

  /** Todo cambio hecho por la persona pasa por aquí: permiso y deshacer. */
  const edit = useCallback(
    (update: SetStateAction<AppData>) => {
      if (viewOnly) {
        blockedAt.current = Date.now()
        push("Tu cuenta es de solo lectura: este cambio no se guarda", "amber")
        return
      }
      applyEdit(update)
    },
    [viewOnly, applyEdit, push],
  )

  const undoLast = useCallback(() => {
    if (undo()) push("Cambio deshecho", "muted")
  }, [undo, push])

  /** Avisos de las pantallas; los de borrar traen su botón de Deshacer. */
  const notify = useCallback(
    (text: string, tone?: Tone) => {
      const now = Date.now()
      if (now - blockedAt.current < 500) return
      let action: ToastAction | undefined
      if (tone === "danger" && now - editedAt.current < 500) {
        const at = version.current
        action = {
          label: "Deshacer",
          run: () => {
            if (version.current === at) undoLast()
            else push("Ya hiciste otros cambios: usa el botón Deshacer de arriba", "amber")
          },
        }
      }
      push(text, tone, action)
    },
    [push, undoLast, version, editedAt],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== "z") return
      // Dentro de un campo, Ctrl+Z es del campo; con una ventana abierta, de nadie.
      const el = document.activeElement
      if (el?.matches("input, textarea, select, [contenteditable]")) return
      if (document.querySelector('[role="dialog"]')) return
      e.preventDefault()
      undoLast()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [undoLast])

  /**
   * Agrega lo de otra empresa de este equipo. Se guarda en el acto y solo
   * después se borra el origen: si no cupiera, no se pierde ninguna de las dos.
   */
  const bringInto = useCallback(
    (merged: AppData, removeId: string | null): boolean => {
      if (viewOnly) {
        push("Tu cuenta es de solo lectura", "amber")
        return false
      }
      if (!removeId) {
        applyEdit(merged)
        return true
      }
      if (!persist(activeId, merged)) return false
      try {
        const next = deleteProfile(index, removeId)
        lastSaved.current = { id: activeId, data: merged }
        setData(merged)
        clearUndo()
        if (next) {
          cloud.forgetLink(removeId)
          setIndex(next)
        }
        return true
      } catch (err) {
        failLocal(err)
        return false
      }
    },
    [viewOnly, applyEdit, persist, activeId, index, clearUndo, cloud.forgetLink, failLocal, push],
  )

  const shownTabs = useMemo(() => {
    if (!restricted || !cloud.access) return tabs
    const allowed = new Set<string>(cloud.access.sections.map((s) => SECTIONS[s].tab))
    return TABS.filter((t) => allowed.has(t.id) || t.id === "config").map((t) =>
      t.id === "config" ? { ...t, label: "Mi cuenta", short: "Cuenta" } : t,
    )
  }, [restricted, cloud.access, tabs])
  const activeTab: Tab = shownTabs.some((t) => t.id === baseTab)
    ? baseTab
    : shownTabs[0].id
  // Gastos fijos va por mes y tiene su propio selector: la quincena de
  // nómina ahí solo competiría con él y lo contradiría.
  const usesPayPeriod = activeTab !== "gastos"

  // Facturas vencidas sin pagar, de cualquier mes: el número va en la
  // pestaña para que se vea sin tener que entrar a buscarlo.
  const overdueServices = useMemo(
    () => overdueBills(data.fixedExpenses, data.fixedExpensePayments, todayISO()).length,
    [data.fixedExpenses, data.fixedExpensePayments],
  )

  /**
   * En el celular las pestañas no caben y el carril se desplaza; sin esto la
   * activa puede quedar fuera de la pantalla y uno no sabe dónde está. Se
   * mueve solo el carril: `scrollIntoView` arrastraría también la página.
   */
  const navRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const nav = navRef.current
    const el = nav?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!nav || !el) return
    const navBox = nav.getBoundingClientRect()
    const elBox = el.getBoundingClientRect()
    if (elBox.left >= navBox.left && elBox.right <= navBox.right) return
    nav.scrollTo({
      left: nav.scrollLeft + elBox.left - navBox.left - (navBox.width - elBox.width) / 2,
      behavior: "smooth",
    })
  }, [activeTab])

  const removeProfile = useCallback(
    (id: string) => {
      try {
      if (id !== activeId && !persist(activeId, data)) return
      const next = deleteProfile(index, id)
      if (!next) {
        push("No se puede eliminar el único perfil", "amber")
        return
      }
      // Se borra la copia de este equipo; la empresa sigue en la nube.
      cloud.forgetLink(id)
      setIndex(next)
      if (id === activeId) {
        setData(loadProfileData(next.activeId))
        setTab("dashboard")
      }
      firstRender.current = true
      push("Perfil eliminado", "danger")
      } catch (err) { failLocal(err) }
    },
    [activeId, data, index, push, cloud.forgetLink, persist, failLocal],
  )

  const { start, end } = getPeriodDates(data.currentPeriod)
  const showGuide =
    !prefs.guideDone.includes(activeId) &&
    data.closedPeriods.length === 0 &&
    // El nombre es opcional: con equipo y horas ya no hace falta la guía.
    firstSteps(data).slice(1).some((s) => !s.done)

  type ExportKind = "excel" | "pdf" | "payslips" | "finanzas-pdf" | "finanzas-excel"

  async function runExport(kind: ExportKind) {
    setExportMenu(false)
    const report = payrollReportData(data)
    const reportRules = rulesFrom(report)

    try {
      // Los reportes financieros no dependen de la planilla del período: viven
      // de los movimientos, así que no se bloquean cuando la quincena va vacía.
      if (kind === "finanzas-pdf" || kind === "finanzas-excel") {
        const finanzas = await import("./utils/exportFinanzas")
        if (kind === "finanzas-pdf") {
          finanzas.exportFinancialReportPDF(data, rules)
          push("Estado financiero descargado")
        } else {
          finanzas.exportFinancialWorkbook(data, rules)
          push("Libro financiero descargado")
        }
        return
      }

      if (summaries.length === 0) {
        push("No hay datos que exportar en este período", "amber")
        return
      }

      if (kind === "excel") {
        const { exportToExcel } = await import("./utils/exportExcel")
        exportToExcel(
          summaries,
          data.currentPeriod,
          report.timeEntries,
          reportRules,
          data.employerCosts.enabled
            ? employerRates(employerCostsFor(data, data.currentPeriod), data.currentPeriod)
            : undefined,
        )
        push("Excel descargado")
      } else if (kind === "pdf") {
        const { exportToPDF } = await import("./utils/exportPDF")
        exportToPDF(summaries, data.currentPeriod, report.companyName)
        push("PDF descargado")
      } else {
        const { exportAllPayslips } = await import("./utils/exportPayslip")
        exportAllPayslips(
          summaries,
          data.currentPeriod,
          report.companyName,
          report.timeEntries,
          report.manualAdjustments,
          reportRules,
          data.payslip,
        )
        push(`Comprobantes de ${summaries.length} ${summaries.length === 1 ? "colaborador" : "colaboradores"} descargados`)
      }
    } catch (err) {
      // Una descarga que falla en silencio es peor que un aviso: el usuario se
      // queda esperando un archivo que nunca llega.
      console.error("Falló la exportación", err)
      push("No se pudo generar el archivo. Intenta de nuevo.", "danger")
    }
  }

  const appearance = (
    <>
    <Apariencia
      profileId={activeId}
      theme={data.theme}
      onTheme={(theme) => setData((d) => ({ ...d, theme }))}
      prefs={prefs}
      onPrefs={setPrefs}
      tabs={shownTabs.map(({ id, label }) => ({ id, label }))}
    />
    {!viewOnly && shownTabs.some((t) => t.id === "registro") && (
      <TabletaPanel
        key={activeId}
        data={data}
        state={tableta}
        onChange={setTableta}
        blocked={
          localSaved !== data || (cloud.link && cloud.status !== "synced")
            ? "Antes de empezar, espera a que esta empresa termine de guardarse y subirse a la nube."
            : null
        }
        warning={
          !cloud.link
            ? "Esta empresa vive solo en este equipo: las marcas no llegarán a otras computadoras. Para eso, súbela a la nube y abre aquí una cuenta de Asistencia."
            : !restricted
              ? "Esta cuenta puede ver los salarios. En una tableta a la vista conviene entrar con una cuenta de Asistencia."
              : null
        }
        onNotify={push}
      />
    )}
    </>
  )

  if (localError) return <>
    <div className="fixed top-0 inset-x-0 z-50 p-3 bg-surface border-b border-line text-center">
      <button className="px-4 py-3 bg-brand text-brand-fg rounded-xl font-bold" onClick={() => exportJSON(data)}>Descargar cambios en memoria</button>
      {localError.kind === "unavailable" && lastSaved.current.id === activeId && (
        <button
          className="ml-2 px-4 py-3 border border-line rounded-xl font-bold text-fg"
          onClick={() => {
            // Lo último guardado sigue intacto: se suelta solo lo que no cupo.
            setData(lastSaved.current.data)
            clearUndo()
            setLocalError(null)
          }}
        >
          Descartar el último cambio y seguir
        </button>
      )}
    </div>
    <div className="pt-20"><StorageRecovery error={localError} /></div>
  </>

  if (tableta.on) return (
    <Suspense fallback={null}>
      <Tableta
        key={activeId}
        data={data}
        companyName={data.companyName}
        state={tableta}
        notice={
          !cloud.link || cloud.status === "synced" || cloud.status === "saving"
            ? null
            : cloud.status === "outdated"
              ? "Hay una versión nueva de la aplicación: sal y recarga la página."
              : cloud.status === "signedOut"
                ? "La sesión de la nube está cerrada: las marcas se guardan aquí hasta que el encargado vuelva a entrar."
                : tableta.pending.length > 0
                  ? "Las marcas están guardadas en esta tableta y se subirán cuando haya conexión."
                  : null
        }
        onTries={(owner, tries) => setTableta((t) => ({ ...t, tries: { ...t.tries, [owner]: tries } }))}
        onMark={markTime}
        onExit={() => {
          setTableta((t) => ({ ...t, on: false }))
          if (cloud.link && tableta.pending.length > 0) push("Quedan marcas sin subir a la nube: deja la página abierta hasta que suban", "amber")
        }}
      />
      <ToastStack toasts={toasts.filter((t) => t.tone === "danger")} onDismiss={dismiss} />
    </Suspense>
  )

  return (
    <div className="min-h-screen bg-app">
      <a
        href="#contenido"
        className="sr-only-focusable absolute z-[80] m-2 px-3 py-2 bg-brand text-brand-fg rounded-lg text-sm font-semibold"
      >
        Saltar al contenido
      </a>

      <header ref={headerRef} className="bg-nav sticky top-0 z-40 shadow-pop">
        <div className="max-w-7xl mx-auto px-3 sm:px-4">
          {/* Fila 1: identidad, período y acciones */}
          <div className="flex items-center h-14 gap-2 sm:gap-4">
            <div className="relative shrink-0">
              <button
                onClick={() => setProfileMenu((v) => !v)}
                aria-expanded={profileMenu}
                aria-haspopup="menu"
                title="Cambiar de empresa"
                className="flex items-center gap-2.5 rounded-xl px-1 py-1 hover:bg-white/10"
              >
                <span className="w-8 h-8 rounded-xl bg-brand grid place-items-center text-brand-fg">
                  <Icon
                    name="building"
                    className="w-4.5 h-4.5"
                    strokeWidth={2.2}
                  />
                </span>
                <span className="hidden sm:block leading-tight text-left">
                  <span className="block font-bold text-nav-fg text-sm tracking-tight truncate max-w-[140px]">
                    {profileLabel(
                      index.profiles.find((p) => p.id === activeId),
                    )}
                  </span>
                  <span className="block text-[0.625rem] text-nav-muted">
                    {index.profiles.length > 1
                      ? `${index.profiles.length} empresas`
                      : "Planilla"}
                  </span>
                </span>
                <Icon
                  name="chevronDown"
                  className="w-3 h-3 text-nav-muted shrink-0 max-sm:hidden"
                />
              </button>

              {profileMenu && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setProfileMenu(false)}
                  />
                  <div
                    role="menu"
                    className="absolute left-0 top-full mt-2 z-50 bg-surface border border-line rounded-2xl shadow-modal w-64 overflow-hidden animate-in"
                  >
                    <div className="px-4 py-1.5 bg-raised">
                      <span className="text-[0.625rem] font-bold text-subtle uppercase tracking-widest">
                        Empresas
                      </span>
                    </div>
                    {index.profiles.map((p) => (
                      <button
                        key={p.id}
                        role="menuitem"
                        onClick={() => switchProfile(p.id)}
                        className="w-full flex items-center gap-2 px-4 py-2.5 text-left hover:bg-raised border-b border-line"
                      >
                        <Icon
                          name="check"
                          className={`w-3.5 h-3.5 shrink-0 text-brand ${
                            p.id === activeId ? "" : "opacity-0"
                          }`}
                        />
                        <span
                          aria-hidden
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{
                            background: ACCENTS.find((a) => a.id === (prefs.accents[p.id] ?? "azul"))?.swatch,
                          }}
                        />
                        <span className="text-sm font-semibold text-fg truncate flex-1">
                          {profileLabel(p)}
                        </span>
                        {cloud.links[p.id] && (
                          <Icon
                            name="cloud"
                            className="w-3.5 h-3.5 shrink-0 text-subtle"
                          />
                        )}
                      </button>
                    ))}
                    {cloud.remoteOnly.length > 0 && (
                      <>
                        <div className="px-4 py-1.5 bg-raised">
                          <span className="text-[0.625rem] font-bold text-subtle uppercase tracking-widest">
                            En la nube
                          </span>
                        </div>
                        {cloud.remoteOnly.map((c) => (
                          <button
                            key={c.id}
                            role="menuitem"
                            onClick={() => {
                              setProfileMenu(false)
                              cloud
                                .openCompany(c.id)
                                .catch((err) =>
                                  push(
                                    err instanceof Error
                                      ? err.message
                                      : "No se pudo abrir la empresa",
                                    "danger",
                                  ),
                                )
                            }}
                            className="w-full flex items-center gap-2 px-4 py-2.5 text-left hover:bg-raised border-b border-line"
                          >
                            <Icon
                              name="download"
                              className="w-3.5 h-3.5 shrink-0 text-brand"
                            />
                            <span className="text-sm font-semibold text-fg truncate">
                              {c.name || "Sin nombre"}
                            </span>
                          </button>
                        ))}
                      </>
                    )}
                    <button
                      role="menuitem"
                      onClick={() => {
                        setProfileMenu(false)
                        setNewProfile("")
                        setCreatingProfile(true)
                      }}
                      className="w-full flex items-center gap-2 px-4 py-2.5 text-left hover:bg-raised text-brand"
                    >
                      <Icon name="plus" className="w-3.5 h-3.5 shrink-0" />
                      <span className="text-sm font-bold">Nueva empresa</span>
                    </button>
                  </div>
                </>
              )}
            </div>

            {usesPayPeriod && (
              <PeriodNav
                period={data.currentPeriod}
                onChange={setPeriod}
                locked={!!closed}
              />
            )}

            <div className="flex-1" />

            <div className="flex items-center gap-1.5 shrink-0">
              <span
                className={`hidden md:flex items-center gap-1 text-xs font-semibold text-ok transition-opacity ${
                  savedFlash ? "opacity-100" : "opacity-0"
                }`}
                aria-hidden={!savedFlash}
              >
                <Icon name="check" className="w-3.5 h-3.5" />
                Guardado en este equipo
              </span>

              <button
                type="button"
                onClick={undoLast}
                disabled={!canUndo}
                title="Deshacer el último cambio (Ctrl+Z)"
                aria-label="Deshacer el último cambio"
                className="p-2 rounded-xl text-nav-muted hover:text-nav-fg hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent max-sm:hidden"
              >
                <Icon name="undo" />
              </button>

              {cloud.available && <CloudButton cloud={cloud} onNotify={push} />}

              {/* En el celular no cabe: está en Configuración → Apariencia. */}
              <span className="hidden sm:block">
                <ThemeToggle
                  value={data.theme}
                  onChange={(theme) => setData((d) => ({ ...d, theme }))}
                />
              </span>

              <div className={`relative ${restricted ? "hidden" : ""}`}>
                <button
                  onClick={() => setExportMenu((v) => !v)}
                  aria-expanded={exportMenu}
                  aria-haspopup="menu"
                  className="flex items-center gap-1.5 px-3 py-2 bg-brand text-brand-fg rounded-xl text-xs font-bold hover:bg-brand-hover"
                >
                  <Icon name="download" className="w-3.5 h-3.5" />
                  <span className="hidden sm:block">Exportar</span>
                </button>
                {exportMenu && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setExportMenu(false)}
                    />
                    <div
                      role="menu"
                      className="absolute right-0 top-full mt-2 z-50 bg-surface border border-line rounded-2xl shadow-modal w-60 overflow-hidden animate-in"
                    >
                      <ExportItem
                        icon="grid"
                        title="Excel (.xlsx)"
                        desc="Planilla completa en hoja de cálculo"
                        onClick={() => runExport("excel")}
                      />
                      <ExportItem
                        icon="document"
                        title="PDF — Planilla"
                        desc="Reporte consolidado del período"
                        onClick={() => runExport("pdf")}
                      />
                      <ExportItem
                        icon="users"
                        title="PDF — Comprobantes"
                        desc={data.payslip.format === "cuartos" ? "Cuatro por hoja, para recortar y firmar" : "Un desprendible por colaborador"}
                        onClick={() => runExport("payslips")}
                      />
                      {SHOW_DECIMO && (
                        <ExportItem
                          icon="calendar"
                          title="Décimo tercer mes"
                          desc="Calcular la partida y sacar comprobantes"
                          onClick={() => {
                            setExportMenu(false)
                            setShowDecimo(true)
                          }}
                        />
                      )}
                      {accounting && (
                        <>
                          <div className="px-4 py-1.5 bg-raised">
                            <span className="text-[0.625rem] font-bold text-subtle uppercase tracking-widest">
                              Finanzas
                            </span>
                          </div>
                          <ExportItem
                            icon="wallet"
                            title="PDF — Estado financiero"
                            desc="Caja, resultado, salud y proyección"
                            onClick={() => runExport("finanzas-pdf")}
                          />
                          <ExportItem
                            icon="grid"
                            title="Excel — Libro financiero"
                            desc="Movimientos, historial, presupuestos y más"
                            onClick={() => runExport("finanzas-excel")}
                          />
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Fila 2: navegación principal */}
          <nav
            ref={navRef}
            className="flex items-center gap-1 -mb-px overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            aria-label="Secciones"
          >
            {shownTabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                aria-current={activeTab === t.id ? "page" : undefined}
                className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-bold whitespace-nowrap border-b-2 transition-colors ${
                  activeTab === t.id
                    ? "text-nav-fg border-brand"
                    : "text-nav-muted border-transparent hover:text-nav-fg"
                }`}
              >
                <Icon name={t.icon} className="w-4 h-4 shrink-0" />
                <span className="sm:hidden">{t.short}</span>
                <span className="hidden sm:block">{t.label}</span>
                {t.id === "gastos" && overdueServices > 0 && (
                  <span
                    className="ml-0.5 px-1.5 rounded-full bg-danger text-white text-[0.625rem]"
                    aria-label={`${overdueServices} ${overdueServices === 1 ? "pago vencido" : "pagos vencidos"}`}
                  >
                    {overdueServices}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <CloudBanner cloud={cloud} />

      {viewOnly && (
        <div className="bg-sunken border-b border-line">
          <div className="max-w-7xl mx-auto px-4 py-2.5 flex items-center gap-2 text-xs font-semibold text-muted">
            <Icon name="eye" className="w-4 h-4 shrink-0" />
            Estás viendo esta empresa en modo de solo lectura.
          </div>
        </div>
      )}

      {canCloseToday && periodDue && (
        <div className="bg-brand-soft border-b border-line">
          <div className="max-w-7xl mx-auto px-4 py-2.5 flex items-center gap-x-3 gap-y-2 flex-wrap">
            <Icon name="calendar" className="w-4 h-4 shrink-0 text-brand" />
            <p className="text-xs font-semibold text-brand flex-1 min-w-[10rem]">
              Hoy termina la {periodLabel(periodDue)}.
            </p>
            <Button
              size="sm"
              variant="primary"
              icon="lock"
              onClick={() => {
                // El cierre trabaja sobre la quincena que se está viendo.
                setPeriod(periodDue)
                setClosingToday(true)
              }}
            >
              Cerrar quincena
            </Button>
          </div>
        </div>
      )}

      {closed && usesPayPeriod && (
        <div className="bg-amber-soft border-b border-line">
          <div className="max-w-7xl mx-auto px-4 py-2.5 flex items-center gap-2 text-xs font-semibold text-amber">
            <Icon name="lock" className="w-4 h-4 shrink-0" />
            <span>
              Quincena cerrada el{" "}
              {new Date(closed.closedAt).toLocaleDateString("es-PA")}. Los
              montos ya no cambian y las horas no se pueden editar.
            </span>
            {!restricted && (
              <button
                onClick={() => { setConfigSection("pagos"); setTab("config") }}
                className="ml-auto underline underline-offset-2 hover:no-underline shrink-0"
              >
                Reabrir
              </button>
            )}
          </div>
        </div>
      )}

      {/* El registro quincenal es una hoja de 15 días: aprovecha todo el ancho
          de la pantalla en lugar del ancho de lectura de las demás pestañas. */}
      <main
        id="contenido"
        className={`mx-auto py-6 ${
          activeTab === "registro"
            ? "max-w-[1920px] px-2 sm:px-3"
            : "max-w-7xl px-3 sm:px-4"
        }`}
      >
        {activeTab === "dashboard" && (
          <Dashboard
            summaries={summaries}
            period={data.currentPeriod}
            companyName={data.companyName}
            closed={!!closed}
            data={data}
            rules={rules}
            canEdit={!viewOnly && !restricted}
            onNotify={notify}
            onChange={edit}
            top={
              closed || restricted ? null : showGuide ? (
                <PrimerosPasos
                  data={data}
                  onGo={setTab}
                  onDismiss={() =>
                    setPrefs({ ...prefs, guideDone: [...prefs.guideDone, activeId] })
                  }
                />
              ) : (
                <EstadoQuincena
                  data={data}
                  liveSummaries={liveSummaries}
                  canClose={!viewOnly && liveSummaries.length > 0}
                  onGo={setTab}
                  onChange={edit}
                  onNotify={notify}
                />
              )
            }
          />
        )}
        <Suspense fallback={<TabSkeleton />}>
          {activeTab === "empleados" && (
            <Empleados
              employees={data.employees}
              history={employeeHistory}
              entries={data.timeEntries}
              closedPeriods={data.closedPeriods}
              onOpenPeriod={(p) => {
                // Reabrir vive en Configuración, junto al cierre de la quincena.
                setPeriod(p)
                setConfigSection("pagos")
                setTab("config")
              }}
              onRecalculate={(p) => {
                try {
                  edit(recalculateClosedPeriod(data, p))
                  push(`${periodLabel(p)} recalculada con la modalidad del historial`)
                } catch (err) {
                  push(err instanceof Error ? err.message : "No se pudo recalcular", "danger")
                }
              }}
              onChange={(employees) => edit((d) => ({ ...d, employees }))}
              onSettle={restricted || !SHOW_LIQUIDACION ? undefined : setSettling}
              onNotify={notify}
            />
          )}
          {activeTab === "registro" && (
            <RegistroDiario
              employees={data.employees}
              entries={data.timeEntries}
              period={data.currentPeriod}
              rules={rules}
              loans={data.loans}
              readOnly={!!closed}
              hidePay={restricted}
              onChange={(timeEntries) => edit((d) => ({ ...d, timeEntries }))}
              // Con permisos limitados los datos llegan sin salarios: guardar la
              // lista de colaboradores desde ahí subiría esa copia recortada.
              onReorder={
                restricted
                  ? undefined
                  : (employees) => edit((d) => ({ ...d, employees }))
              }
              onNotify={notify}
            />
          )}
          {activeTab === "contabilidad" && (
            <Contabilidad
              data={data}
              rules={rules}
              onChange={(patch) => edit((d) => ({ ...d, ...patch }))}
              onNotify={notify}
            />
          )}
          {activeTab === "costos" && (
            <Costos
              data={data}
              // Sin nube, o con una cuenta que administra la empresa, no hay
              // ningún rol restringido de por medio: se trata igual que un
              // administrador. Solo una cuenta de rango limitado (p. ej. la
              // "costos" compartida por estación) no lo es.
              isAdmin={isAdmin}
              onChange={(patch) => edit((d) => ({ ...d, ...patch }))}
              onNotify={notify}
            />
          )}
          {activeTab === "gastos" && (
            <Gastos
              data={data}
              readOnly={readOnlyAll}
              onChange={(patch) => edit((d) => ({ ...d, ...patch }))}
              onNotify={notify}
            />
          )}
          {activeTab === "config" && restricted && (
            <div className="space-y-5 max-w-3xl">
              <NubePanel cloud={cloud} onNotify={push} />
              {appearance}
            </div>
          )}
          {activeTab === "config" && !restricted && (
            <Configuracion
              data={data}
              liveSummaries={liveSummaries}
              profiles={index.profiles}
              activeProfileId={activeId}
              onSwitchProfile={switchProfile}
              onDeleteProfile={removeProfile}
              onChange={edit}
              onNotify={notify}
              onBring={bringInto}
              section={configSection}
              onSection={setConfigSection}
              appearance={appearance}
              cloudPanel={
                cloud.available ? (
                  <NubePanel cloud={cloud} onNotify={push} />
                ) : undefined
              }
            />
          )}
        </Suspense>
      </main>

      <footer className="max-w-7xl mx-auto px-4 pb-8 text-[0.6875rem] text-subtle">
        {usesPayPeriod && (
          <>
            Período {start} — {end} · {MONTHS_ES[data.currentPeriod.month - 1]}{" "}
            {data.currentPeriod.year} ·{" "}
          </>
        )}
        {cloud.link
          ? "Los datos se guardan en este navegador y en la nube."
          : "Los datos se guardan en este navegador. Descarga una copia de vez en cuando."}
      </footer>

      {closingToday && canCloseToday && periodDue && periodKey(periodDue) === key && (
        <CerrarQuincenaDialog
          data={data}
          liveSummaries={liveSummaries}
          onChange={edit}
          onNotify={notify}
          onClose={() => setClosingToday(false)}
        />
      )}

      {showDecimo && !restricted && (
        <Suspense fallback={null}>
          <Decimo
            key={activeId}
            data={data}
            companyId={activeId}
            onClose={() => setShowDecimo(false)}
            onNotify={push}
          />
        </Suspense>
      )}

      {settling && !restricted && (
        <Suspense fallback={null}>
          <Liquidacion
            key={`${activeId}-${settling.id}`}
            data={data}
            employee={settling}
            companyId={activeId}
            onClose={() => setSettling(null)}
            onNotify={push}
          />
        </Suspense>
      )}

      {creatingProfile && (
        <Modal
          title="Nueva empresa"
          onClose={() => setCreatingProfile(false)}
          width="max-w-sm"
          footer={
            <>
              <Button
                onClick={() => setCreatingProfile(false)}
                className="flex-1"
              >
                Cancelar
              </Button>
              <Button
                variant="primary"
                className="flex-1"
                disabled={!newProfile.trim()}
                onClick={() => {
                  addProfile(newProfile.trim())
                  setCreatingProfile(false)
                }}
              >
                Crear
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <p className="text-sm text-muted leading-relaxed">
              Arranca vacía y con sus propias reglas de cálculo. Sus
              colaboradores, planillas y contabilidad no se mezclan con los de
              las demás.
            </p>
            <Field label="Nombre de la empresa">
              <input
                autoFocus
                value={newProfile}
                onChange={(e) => setNewProfile(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newProfile.trim()) {
                    addProfile(newProfile.trim())
                    setCreatingProfile(false)
                  }
                }}
                placeholder="Ej. ACME, S.A."
                className={inputClass}
              />
            </Field>
          </div>
        </Modal>
      )}

      <ConflictDialog cloud={cloud} localData={data} />
      <MergePrompt cloud={cloud} onNotify={push} />

      {/* En el celular la barra de arriba no tiene sitio: va al alcance del pulgar. */}
      {canUndo && (
        <button
          type="button"
          onClick={undoLast}
          className="sm:hidden fixed bottom-4 left-4 z-30 flex items-center gap-1.5 px-3.5 py-2.5 rounded-full bg-surface text-fg border border-line-strong shadow-modal text-xs font-bold"
        >
          <Icon name="undo" />
          Deshacer
        </button>
      )}

      <ToastStack toasts={toasts} onDismiss={dismiss} />
    </div>
  )
}

/* --------------------------------------------------------------------- */

/** Relleno mientras baja el chunk de una pestaña. */
function TabSkeleton() {
  return (
    <div className="animate-pulse space-y-4" aria-hidden>
      <div className="h-8 w-48 bg-raised rounded-lg" />
      <div className="h-32 bg-raised rounded-2xl" />
      <div className="h-32 bg-raised rounded-2xl" />
    </div>
  )
}

function PeriodNav({
  period,
  onChange,
  locked,
}: {
  period: PayPeriod
  onChange: (p: PayPeriod) => void
  locked: boolean
}) {
  const [open, setOpen] = useState(false)
  // Siempre incluye el año que se está viendo: con las flechas se puede llegar
  // más lejos que la lista y el selector mostraba otro año.
  const thisYear = new Date().getFullYear()
  const from = Math.min(thisYear - 5, period.year)
  const to = Math.max(thisYear + 2, period.year)
  const years = Array.from({ length: to - from + 1 }, (_, i) => from + i)
  const today = periodForDate(todayISO())
  const isToday = periodKey(today) === periodKey(period)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false)
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open])

  return (
    <div className="relative flex items-center gap-0.5 bg-nav-raised rounded-xl p-0.5">
      <button
        onClick={() => onChange(shiftPeriod(period, -1))}
        aria-label="Quincena anterior"
        className="p-1.5 rounded-lg text-nav-muted hover:text-nav-fg hover:bg-white/10"
      >
        <Icon name="chevronLeft" className="w-4 h-4" />
      </button>

      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="px-2 py-1 rounded-lg text-nav-fg hover:bg-white/10 flex items-center gap-1.5"
      >
        {locked && <Icon name="lock" className="w-3 h-3 text-amber" />}
        <span className="text-xs font-bold whitespace-nowrap">
          <span className="hidden sm:inline">
            {MONTHS_ES[period.month - 1]}
          </span>
          <span className="sm:hidden">
            {MONTHS_ES[period.month - 1].slice(0, 3)}
          </span>{" "}
          {period.year}
        </span>
        <span className="text-[0.625rem] font-bold px-1.5 py-0.5 rounded bg-brand text-brand-fg">
          {period.half}ª<span className="hidden sm:inline"> quincena</span>
          <span className="sr-only sm:hidden"> quincena</span>
        </span>
        <Icon name="chevronDown" className="w-3 h-3 text-nav-muted" />
      </button>

      <button
        onClick={() => onChange(shiftPeriod(period, 1))}
        aria-label="Quincena siguiente"
        className="p-1.5 rounded-lg text-nav-muted hover:text-nav-fg hover:bg-white/10"
      >
        <Icon name="chevronRight" className="w-4 h-4" />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-full mt-2 z-50 bg-surface border border-line rounded-2xl shadow-modal p-3 w-64 animate-in">
            <div className="grid grid-cols-2 gap-2 mb-3">
              <select
                value={period.year}
                onChange={(e) =>
                  onChange({ ...period, year: parseInt(e.target.value) })
                }
                aria-label="Año"
                className="px-2 py-1.5 bg-surface border border-line rounded-lg text-sm text-fg focus:outline-none focus:border-brand"
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <select
                value={period.month}
                onChange={(e) =>
                  onChange({ ...period, month: parseInt(e.target.value) })
                }
                aria-label="Mes"
                className="px-2 py-1.5 bg-surface border border-line rounded-lg text-sm text-fg focus:outline-none focus:border-brand"
              >
                {MONTHS_ES.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <Segmented
              value={period.half}
              onChange={(half) => onChange({ ...period, half: half as 1 | 2 })}
              options={[
                { value: 1, label: "1ª · días 1–15" },
                { value: 2, label: "2ª · 16–fin" },
              ]}
              size="sm"
            />
            {!isToday && (
              <Button
                size="sm"
                icon="calendar"
                className="w-full mt-3"
                onClick={() => {
                  onChange(today)
                  setOpen(false)
                }}
              >
                Ir a la quincena de hoy
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

function ThemeToggle({
  value,
  onChange,
}: {
  value: AppData["theme"]
  onChange: (t: AppData["theme"]) => void
}) {
  const order: AppData["theme"][] = ["system", "light", "dark"]
  const icon: Record<AppData["theme"], IconName> = {
    system: "monitor",
    light: "sun",
    dark: "moon",
  }
  const label: Record<AppData["theme"], string> = {
    system: "Tema: según el sistema",
    light: "Tema: claro",
    dark: "Tema: oscuro",
  }

  return (
    <button
      onClick={() => onChange(order[(order.indexOf(value) + 1) % order.length])}
      title={label[value]}
      aria-label={label[value]}
      className="p-2 rounded-xl text-nav-muted hover:text-nav-fg hover:bg-white/10"
    >
      <Icon name={icon[value]} />
    </button>
  )
}

function ExportItem({
  icon,
  title,
  desc,
  onClick,
}: {
  icon: IconName
  title: string
  desc: string
  onClick: () => void
}) {
  return (
    <button
      role="menuitem"
      onClick={onClick}
      className="w-full flex items-start gap-3 px-4 py-3 text-left hover:bg-raised border-b border-line last:border-0"
    >
      <span className="mt-0.5 text-brand">
        <Icon name={icon} />
      </span>
      <span>
        <span className="block text-sm font-bold text-fg">{title}</span>
        <span className="block text-[0.6875rem] text-muted">{desc}</span>
      </span>
    </button>
  )
}
