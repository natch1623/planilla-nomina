import { useCallback, useEffect, useRef, useState } from "react"
import type { InputHTMLAttributes, ReactNode } from "react"
import { MAX_AMOUNT, parseNumberText } from "../utils/numberText"
import { fmt } from "../utils/calculations"
import Icon from "./Icon"
import type { IconName } from "./Icon"

export type Tone = "brand" | "ok" | "danger" | "amber" | "violet" | "teal" | "muted"

/*
  Las clases se escriben completas y no se componen con plantillas: Tailwind
  analiza el código fuente como texto y una clase construida en tiempo de
  ejecución (`bg-${tone}-soft`) nunca llega a generarse.
*/
const TONE_SOFT: Record<Tone, string> = {
  brand: "bg-brand-soft text-brand",
  ok: "bg-ok-soft text-ok",
  danger: "bg-danger-soft text-danger",
  amber: "bg-amber-soft text-amber",
  violet: "bg-violet-soft text-violet",
  teal: "bg-teal-soft text-teal",
  muted: "bg-sunken text-muted",
}

export const TONE_TEXT: Record<Tone, string> = {
  brand: "text-brand",
  ok: "text-ok",
  danger: "text-danger",
  amber: "text-amber",
  violet: "text-violet",
  teal: "text-teal",
  muted: "text-muted",
}

export const TONE_DOT: Record<Tone, string> = {
  brand: "bg-brand",
  ok: "bg-ok",
  danger: "bg-danger",
  amber: "bg-amber",
  violet: "bg-violet",
  teal: "bg-teal",
  muted: "bg-subtle",
}

/* --------------------------------------------------------------- Card */

export function Card({
  children,
  className = "",
  padded = true,
}: {
  children: ReactNode
  className?: string
  padded?: boolean
}) {
  return (
    <div
      className={`bg-surface border border-line rounded-2xl shadow-card ${
        padded ? "p-4 sm:p-5" : ""
      } ${className}`}
    >
      {children}
    </div>
  )
}

export function CardHeader({
  title,
  subtitle,
  action,
}: {
  title: ReactNode
  subtitle?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="flex items-start justify-between gap-3 mb-4">
      <div className="min-w-0">
        <h3 className="text-sm font-bold text-fg">{title}</h3>
        {subtitle && <p className="text-xs text-muted mt-0.5">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}

export function SectionTitle({
  title,
  subtitle,
  action,
}: {
  title: string
  subtitle?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="flex items-end justify-between gap-4 flex-wrap">
      <div>
        <h2 className="text-2xl font-extrabold tracking-tight text-fg">
          {title}
        </h2>
        {subtitle && <p className="text-sm text-muted mt-1">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}

/* ------------------------------------------------------------- Button */

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger"

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-brand text-brand-fg hover:bg-brand-hover shadow-card",
  secondary: "bg-surface text-fg border border-line hover:bg-raised",
  ghost: "text-muted hover:text-fg hover:bg-raised",
  danger: "bg-danger text-white hover:opacity-90",
}

const BUTTON_SIZE = {
  sm: "px-2.5 py-1.5 text-xs gap-1.5 rounded-lg",
  md: "px-3.5 py-2 text-sm gap-2 rounded-xl",
}

export function Button({
  children,
  onClick,
  variant = "secondary",
  size = "md",
  icon,
  disabled,
  type = "button",
  form,
  className = "",
  title,
}: {
  children?: ReactNode
  onClick?: () => void
  variant?: ButtonVariant
  size?: keyof typeof BUTTON_SIZE
  icon?: IconName
  disabled?: boolean
  type?: "button" | "submit"
  /** Id del formulario que envía, para un botón que vive fuera de él (pie de un Modal). */
  form?: string
  className?: string
  title?: string
}) {
  return (
    <button
      type={type}
      form={form}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`inline-flex items-center justify-center font-semibold whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed ${BUTTON_VARIANT[variant]} ${BUTTON_SIZE[size]} ${className}`}
    >
      {icon && (
        <Icon
          name={icon}
          className={size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4"}
        />
      )}
      {children}
    </button>
  )
}

export function IconButton({
  icon,
  onClick,
  label,
  tone = "muted",
  disabled,
  className = "p-2",
}: {
  icon: IconName
  onClick: () => void
  label: string
  tone?: Tone
  disabled?: boolean
  /** Reemplaza el relleno, p. ej. para agrandar el área táctil en el celular. */
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      disabled={disabled}
      className={`rounded-lg hover:bg-raised disabled:opacity-30 disabled:cursor-not-allowed ${TONE_TEXT[tone]} ${className}`}
    >
      <Icon name={icon} />
    </button>
  )
}

/* -------------------------------------------------------------- Badge */

export function Badge({
  children,
  tone = "muted",
  className = "",
}: {
  children: ReactNode
  tone?: Tone
  className?: string
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[0.6875rem] font-bold ${TONE_SOFT[tone]} ${className}`}
    >
      {children}
    </span>
  )
}

/* ------------------------------------------------------------ Campos */

export function Field({
  label,
  hint,
  children,
  className = "",
}: {
  label: string
  hint?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <label
      className={`block ${className}`}
      onClick={(e) => {
        // Una etiqueta activa su primer control: si son botones, tocar el
        // título cambiaba la opción elegida sin querer.
        const target = e.target as HTMLElement
        if (
          !target.closest("button, a, input, select, textarea") &&
          e.currentTarget.control instanceof HTMLButtonElement
        ) e.preventDefault()
      }}
    >
      <span className="block text-xs font-semibold text-muted mb-1.5">
        {label}
      </span>
      {children}
      {/* `muted` y no `subtle`: la pista se lee, no es decoración. */}
      {hint && (
        <span className="block text-[0.6875rem] text-muted mt-1">{hint}</span>
      )}
    </label>
  )
}

export const inputClass =
  "w-full px-3 py-2 bg-surface border border-line rounded-xl text-sm text-fg placeholder:text-subtle focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand-soft"

export const inputNumClass = `${inputClass} font-mono tabular-nums`

interface NumberInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type" | "min" | "max"> {
  /** `null` = todavía sin escribir (distinto de cero). */
  value: number | null
  /** `empty` avisa que el campo quedó vacío; el número llega en 0. */
  onChange: (n: number, empty: boolean) => void
  min?: number
  max?: number
  integer?: boolean
  /** Muestra el 0 escrito; por defecto un 0 se ve como campo vacío. */
  showZero?: boolean
  /** Vacío no es válido: al salir vuelve el valor anterior. */
  required?: boolean
  /** Campos angostos dentro de una fila: el aviso va solo en el borde. */
  compact?: boolean
}

/**
 * Campo de números para toda la aplicación.
 *
 * Es de texto a propósito: el nativo cambiaba de valor con la rueda del
 * ratón, leía "3,50" como 350 en navegadores en inglés y dejaba pasar
 * negativos o cifras fuera de rango. Lo que no se entiende se avisa mientras
 * se escribe y, al salir, vuelve el valor que había: nunca se guarda a medias.
 */
export function NumberInput({
  value,
  onChange,
  min = 0,
  max = MAX_AMOUNT,
  integer = false,
  showZero = false,
  required = false,
  compact = false,
  className = inputNumClass,
  onFocus,
  onBlur,
  onKeyDown,
  ...rest
}: NumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const before = useRef(value)

  const shown = value === null || (value === 0 && !showZero) ? "" : String(value)
  const read = (text: string): number | null => {
    const n = parseNumberText(text)
    if (n === null || n < min || n > max || (integer && !Number.isInteger(n))) return null
    return n
  }
  const isBad = (text: string) => (text.trim() === "" ? required : read(text) === null)
  const bad = draft !== null && isBad(draft)
  const plain = (n: number) => (Number.isInteger(n) ? String(n) : fmt(n))
  const help = `Escribe un número${integer ? " entero" : ""} entre ${plain(min)} y ${max === MAX_AMOUNT ? fmt(max) : plain(max)}`

  return (
    <>
      <input
        {...rest}
        type="text"
        inputMode={integer ? "numeric" : "decimal"}
        autoComplete="off"
        value={draft ?? shown}
        title={bad ? help : rest.title}
        aria-invalid={bad || rest["aria-invalid"] || undefined}
        className={`${className} ${bad ? "border-danger!" : ""}`}
        onFocus={(e) => {
          before.current = value
          setDraft(shown)
          e.currentTarget.select()
          onFocus?.(e)
        }}
        onChange={(e) => {
          const text = e.target.value
          if (draft === null) before.current = value
          setDraft(text)
          if (text.trim() === "") {
            if (!required) onChange(0, true)
            return
          }
          const n = read(text)
          if (n !== null) onChange(n, false)
        }}
        onBlur={(e) => {
          if (bad) onChange(before.current ?? 0, before.current === null)
          setDraft(null)
          onBlur?.(e)
        }}
        onKeyDown={(e) => {
          // Enter guarda el formulario: con un número a medias no debe hacerlo.
          if (e.key === "Enter" && bad) {
            e.preventDefault()
            e.stopPropagation()
            return
          }
          onKeyDown?.(e)
        }}
      />
      {bad && !compact && draft !== "" && (
        <span role="alert" className="block text-[0.6875rem] font-semibold text-danger mt-1">
          {help}
        </span>
      )}
    </>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`w-10 h-5.5 shrink-0 rounded-full relative transition-colors ${
        checked ? "bg-brand" : "bg-line-strong"
      }`}
      style={{ height: 22, width: 40 }}
    >
      {/* `left-0`: sin él la bolita partía del centro del botón (su posición
          estática) y apagado quedaba a la derecha, casi igual que encendido. */}
      <span
        className="absolute top-0.5 left-0 w-[18px] h-[18px] bg-white rounded-full shadow transition-transform"
        style={{ transform: `translateX(${checked ? 20 : 2}px)` }}
      />
    </button>
  )
}

export interface SegmentedOption<T> {
  value: T
  label: ReactNode
  title?: string
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  size = "md",
}: {
  value: T
  options: SegmentedOption<T>[]
  onChange: (v: T) => void
  size?: "sm" | "md"
}) {
  return (
    <div
      className="inline-flex bg-sunken rounded-xl p-0.5 gap-0.5"
      role="group"
    >
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          title={o.title}
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={`rounded-[10px] font-semibold transition-colors ${
            size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm"
          } ${
            value === o.value
              ? "bg-surface text-fg shadow-card"
              : "text-muted hover:text-fg"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/* -------------------------------------------------------------- Modal */

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  width = "max-w-md",
}: {
  title: string
  subtitle?: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: string
}) {
  const ref = useRef<HTMLDivElement>(null)

  // El diálogo recibe el foco al abrirse para que el teclado no siga atrapado
  // detrás. Va en su propio efecto sin dependencias: si viviera junto al
  // listener de Escape, cada vez que `onClose` cambiara de identidad (algo
  // habitual con un arrow function inline) el foco volvería a saltar al
  // diálogo en cada re-render, incluida cada tecla que se escribe en un
  // campo del formulario.
  //
  // Si un campo ya tomó el foco con `autoFocus` (React lo enfoca antes de
  // correr los efectos) se respeta: antes el diálogo se lo quitaba y había
  // que tocar el campo para empezar a escribir. Al cerrar, el foco vuelve a
  // donde estaba, para no dejar al teclado al principio de la página.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus()
    return () => previous?.focus?.()
  }, [])

  useEffect(() => {
    // Con una confirmación abierta encima de otra ventana, solo la de arriba
    // responde: antes Escape cerraba las dos.
    const isTop = () => {
      const all = document.querySelectorAll('[role="dialog"]')
      return all[all.length - 1] === ref.current
    }
    function onKey(e: KeyboardEvent) {
      if (!isTop()) return
      if (e.key === "Escape") onClose()
      if (e.key === "Tab") trapTab(e)
    }
    // El tabulador da la vuelta dentro de la ventana en vez de seguir por
    // los botones de la página que quedó detrás.
    function trapTab(e: KeyboardEvent) {
      const dialog = ref.current
      if (!dialog) return
      const items = [
        ...dialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((el) => el.offsetParent !== null || el === document.activeElement)
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (e.shiftKey && (active === first || active === dialog)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (active === last || !dialog.contains(active))) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        // Título y botones quedan fijos y solo se desplaza el contenido: en
        // pantallas bajas "Guardar" quedaba debajo del borde y había que
        // bajar hasta el final del formulario para encontrarlo.
        className={`bg-surface border border-line rounded-2xl shadow-modal w-full ${width} max-h-[90vh] flex flex-col overflow-hidden animate-in focus:outline-none`}
      >
        <div className="flex items-start justify-between gap-4 p-5 pb-0 shrink-0">
          <div>
            <h3 className="text-lg font-bold text-fg">{title}</h3>
            {subtitle && (
              <p className="text-xs text-muted mt-0.5">{subtitle}</p>
            )}
          </div>
          <IconButton icon="x" onClick={onClose} label="Cerrar" />
        </div>
        <div className="p-5 overflow-y-auto min-h-0">{children}</div>
        {footer && (
          <div className="flex gap-3 px-5 py-4 border-t border-line shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}

/** Reemplaza `confirm()`, que no se puede estilizar ni traducir y bloquea la pestaña. */
export function ConfirmDialog({
  title,
  message,
  confirmLabel = "Confirmar",
  tone = "danger",
  onConfirm,
  onCancel,
}: {
  title: string
  message: ReactNode
  confirmLabel?: string
  tone?: "danger" | "brand"
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      width="max-w-sm"
      footer={
        <>
          <Button onClick={onCancel} className="flex-1">
            Cancelar
          </Button>
          <Button
            onClick={onConfirm}
            variant={tone === "danger" ? "danger" : "primary"}
            className="flex-1"
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-sm text-muted leading-relaxed">{message}</div>
    </Modal>
  )
}

/* --------------------------------------------------------- EmptyState */

export function EmptyState({
  icon,
  title,
  message,
  action,
}: {
  icon: IconName
  title: string
  message?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="border border-dashed border-line rounded-2xl p-10 text-center">
      <div className="w-11 h-11 rounded-2xl bg-sunken text-subtle grid place-items-center mx-auto mb-3">
        <Icon name={icon} className="w-5 h-5" />
      </div>
      <p className="font-semibold text-fg">{title}</p>
      {message && (
        <p className="text-sm text-muted mt-1 max-w-sm mx-auto">{message}</p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

/* -------------------------------------------------------------- Toast */

export interface ToastMessage {
  id: number
  text: string
  tone: Tone
  action?: ToastAction
}

export interface ToastAction {
  label: string
  run: () => void
}

export function useToasts() {
  const [toasts, setToasts] = useState<ToastMessage[]>([])

  // Estable entre renders: los efectos que avisan de un error lo llevan en sus
  // dependencias, y una función nueva cada vez los volvería a disparar.
  const push = useCallback((text: string, tone: Tone = "ok", action?: ToastAction) => {
    const id = Date.now() + Math.random()
    // Como mucho tres a la vez: tocar muchas veces seguidas tapaba la pantalla.
    setToasts((t) => [...t, { id, text, tone, action }].slice(-3))
    // Con un botón hay que dar tiempo a leerlo y alcanzarlo.
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), action ? 8000 : 3200)
  }, [])

  const dismiss = useCallback(
    (id: number) => setToasts((t) => t.filter((x) => x.id !== id)),
    [],
  )

  return { toasts, push, dismiss }
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[]
  onDismiss?: (id: number) => void
}) {
  return (
    <div
      className="fixed bottom-4 max-sm:bottom-20 left-1/2 -translate-x-1/2 z-[70] flex flex-col items-center gap-2 pointer-events-none"
      role="status"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="animate-in bg-nav text-nav-fg text-sm font-semibold px-4 py-2.5 rounded-xl shadow-modal flex items-center gap-2"
        >
          <span className={`w-1.5 h-1.5 rounded-full ${TONE_DOT[t.tone]}`} />
          {t.text}
          {t.action && (
            <button
              type="button"
              onClick={() => {
                t.action?.run()
                onDismiss?.(t.id)
              }}
              className="pointer-events-auto ml-2 px-2 py-1 -my-1 rounded-lg font-bold underline underline-offset-2 hover:bg-white/10"
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
