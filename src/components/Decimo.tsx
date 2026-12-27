import { useMemo, useState } from "react"
import type { AppData } from "../types"
import { periodLabel } from "../store"
import { fmt } from "../utils/calculations"
import { formatDate, todayISO } from "../utils/dates"
import {
  calcDecimo,
  loadDecimoOptions,
  partidaForPeriod,
  partidaFromIndex,
  saveDecimoOptions,
} from "../utils/decimo"
import type { DecimoOptions, DecimoRow, DecimoSource } from "../utils/decimo"
import Icon from "./Icon"
import { Badge, Button, EmptyState, Field, IconButton, Modal, NumberInput, Toggle } from "./ui"
import type { Tone } from "./ui"

const SOURCE: Record<DecimoSource, { label: string; tone: Tone }> = {
  cerrada: { label: "Cerrada", tone: "ok" },
  abierta: { label: "Sin cerrar", tone: "amber" },
  "sin-datos": { label: "Sin datos", tone: "danger" },
  "sin-derecho": { label: "Serv. prof.", tone: "muted" },
  antes: { label: "No había ingresado", tone: "muted" },
  despues: { label: "Ya había salido", tone: "muted" },
  futura: { label: "Por venir", tone: "muted" },
}

/**
 * Décimo tercer mes. Es una ventana y no una pestaña: se usa tres veces al
 * año, y el resto del tiempo solo estorbaría.
 */
export default function Decimo({
  data,
  companyId,
  onClose,
  onNotify,
}: {
  data: AppData
  companyId: string
  onClose: () => void
  onNotify: (text: string, tone?: Tone) => void
}) {
  const [index, setIndex] = useState(() => partidaForPeriod(data.currentPeriod).index)
  const [options, setOptions] = useState(() => loadDecimoOptions(companyId, index))
  const [openId, setOpenId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const result = useMemo(
    () => calcDecimo(data, partidaFromIndex(index), options, todayISO()),
    [data, index, options],
  )
  const { partida, rows, totals, open, pending } = result

  function goTo(next: number) {
    setIndex(next)
    setOptions(loadDecimoOptions(companyId, next))
    setOpenId(null)
  }

  function update(patch: Partial<DecimoOptions>) {
    const next = { ...options, ...patch }
    setOptions(next)
    if (!saveDecimoOptions(companyId, index, next)) {
      onNotify("Este equipo no dejó guardar el ajuste: se perderá al cerrar", "amber")
    }
  }

  async function run(kind: "excel" | "pdf", only?: DecimoRow) {
    setBusy(true)
    try {
      const out = await import("../utils/exportDecimo")
      if (kind === "excel") {
        out.exportDecimoExcel(result)
        onNotify("Excel del décimo descargado")
      } else {
        const list = only ? [only] : rows.filter((r) => r.base > 0)
        out.exportDecimoPDF(result, list, data.companyName)
        onNotify(list.length === 1 ? "Comprobante descargado" : `${list.length} comprobantes descargados`)
      }
    } catch (err) {
      console.error("Falló la exportación del décimo", err)
      onNotify("No se pudo generar el archivo. Intenta de nuevo.", "danger")
    } finally {
      setBusy(false)
    }
  }

  const nothing = totals.base === 0

  return (
    <Modal
      title="Décimo tercer mes"
      subtitle="Lo ganado en los cuatro meses ÷ 12. Consultarlo no cambia la planilla."
      onClose={onClose}
      width="max-w-3xl"
      footer={
        <>
          <Button icon="grid" disabled={busy || nothing} onClick={() => run("excel")} className="flex-1">
            Excel
          </Button>
          <Button
            icon="document"
            variant="primary"
            disabled={busy || nothing}
            onClick={() => run("pdf")}
            className="flex-1"
          >
            Comprobantes
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center gap-2 bg-sunken rounded-xl p-2">
          <IconButton icon="chevronLeft" label="Partida anterior" onClick={() => goTo(index - 1)} />
          <div className="flex-1 min-w-0 text-center">
            <p className="text-sm font-bold text-fg">{partida.label}</p>
            <p className="text-xs text-muted">
              {formatDate(partida.start)} – {formatDate(partida.end)} · se paga el {formatDate(partida.payDate)}
            </p>
          </div>
          <IconButton icon="chevronRight" label="Partida siguiente" onClick={() => goTo(index + 1)} />
        </div>

        {(open.length > 0 || pending.length > 0) && (
          <div className="rounded-xl bg-amber-soft text-amber p-3 text-xs space-y-1">
            <strong className="block">Este monto todavía puede cambiar</strong>
            {open.length > 0 && (
              <p>
                Sin cerrar: {open.map((p) => periodLabel(p, true)).join(", ")}. Se usan los registros y
                salarios de hoy.
              </p>
            )}
            {pending.length > 0 && (
              <p>Aún no empiezan: {pending.map((p) => periodLabel(p, true)).join(", ")}. No están sumadas.</p>
            )}
          </div>
        )}

        {rows.length === 0 ? (
          <EmptyState
            icon="users"
            title="Nadie con décimo en esta partida"
            message="Solo cuentan los colaboradores con contrato laboral. Los servicios profesionales no generan décimo."
          />
        ) : (
          <>
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <Total label="Décimo bruto" value={totals.decimo} />
              <Total label="Seguro social" value={totals.socialSecurity} />
              <Total label="Total a pagar" value={totals.net} strong />
            </dl>
            <ul className="border border-line rounded-xl divide-y divide-line overflow-hidden">
              {rows.map((row) => (
                <Person
                  key={row.employee.id}
                  row={row}
                  expanded={openId === row.employee.id}
                  busy={busy}
                  onToggle={() => setOpenId(openId === row.employee.id ? null : row.employee.id)}
                  onOther={(amount) => update({ other: { ...options.other, [row.employee.id]: amount } })}
                  onPdf={() => run("pdf", row)}
                />
              ))}
            </ul>
          </>
        )}

        <div className="grid sm:grid-cols-2 gap-4 border-t border-line pt-4">
          <Field label="Seguro social sobre el décimo (%)" hint="El seguro educativo no se descuenta del décimo.">
            <NumberInput
              value={options.rate}
              onChange={(rate) => update({ rate })}
              max={100}
              showZero
              required
            />
          </Field>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-muted">Sumar los bonos manuales</p>
              <p className="text-[0.6875rem] text-muted mt-1">
                Enciéndelo solo si esos bonos son parte del salario.
              </p>
            </div>
            <Toggle
              checked={options.includeBonuses}
              onChange={(includeBonuses) => update({ includeBonuses })}
              label="Sumar los bonos manuales"
            />
          </div>
        </div>

        <p className="text-xs text-muted">
          No calcula el impuesto sobre la renta ni descuenta préstamos. Confirma el porcentaje y los montos con
          quien lleva la contabilidad antes de pagar. El porcentaje y los otros ingresos se guardan solo en este
          equipo.
        </p>
      </div>
    </Modal>
  )
}

function Total({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div
      className={`rounded-xl px-3 py-2 flex sm:block items-baseline justify-between ${
        strong ? "bg-brand-soft text-brand" : "bg-sunken text-fg"
      }`}
    >
      <dt className={`text-xs font-semibold ${strong ? "" : "text-muted"}`}>{label}</dt>
      <dd className="text-lg font-bold font-mono tabular-nums">${fmt(value)}</dd>
    </div>
  )
}

function Person({
  row,
  expanded,
  busy,
  onToggle,
  onOther,
  onPdf,
}: {
  row: DecimoRow
  expanded: boolean
  busy: boolean
  onToggle: () => void
  onOther: (amount: number) => void
  onPdf: () => void
}) {
  const name = row.employee.name || "Sin nombre"
  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="w-full flex items-center gap-3 px-3 py-3 text-left hover:bg-raised"
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-semibold text-fg break-words min-w-0">{name}</span>
            {row.warnings.length > 0 && <Badge tone="amber">Revisar</Badge>}
          </span>
          <span className="block text-xs text-muted tabular-nums mt-0.5">
            ${fmt(row.base)} ÷ 12 = ${fmt(row.decimo)} · seguro −${fmt(row.socialSecurity)}
          </span>
        </span>
        <span className="text-sm font-bold font-mono tabular-nums text-fg">${fmt(row.net)}</span>
        <Icon name={expanded ? "chevronUp" : "chevronDown"} className="w-4 h-4 text-muted shrink-0" />
      </button>

      {expanded && (
        <div className="px-3 pb-4 space-y-3">
          {row.warnings.length > 0 && (
            <ul className="rounded-xl bg-amber-soft text-amber p-3 text-xs space-y-1">
              {row.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          <ul className="grid sm:grid-cols-2 gap-x-6 text-xs">
            {row.periods.map((p) => (
              <li key={p.key} className="flex items-center gap-2 py-1.5 border-b border-line">
                <span className="text-fg flex-1 min-w-0">{periodLabel(p.period, true)}</span>
                <Badge tone={SOURCE[p.source].tone}>{SOURCE[p.source].label}</Badge>
                <span className="font-mono tabular-nums text-fg w-20 text-right">${fmt(p.amount)}</span>
              </li>
            ))}
          </ul>
          <div className="flex items-end gap-3 flex-wrap">
            <Field
              label="Otros ingresos del período ($)"
              hint="Lo que ganó y no está en esta planilla."
              className="flex-1 min-w-[12rem]"
            >
              <NumberInput value={row.other} onChange={onOther} aria-label={`Otros ingresos de ${name}`} />
            </Field>
            <Button icon="document" disabled={busy || row.base === 0} onClick={onPdf}>
              Su comprobante
            </Button>
          </div>
        </div>
      )}
    </li>
  )
}
