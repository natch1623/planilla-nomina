import { useEffect, useState } from "react"
import type { AppData, PayslipConfig } from "../types"
import {
  DEFAULT_PAYSLIP,
  PAYSLIP_LIMITS,
  PAYSLIP_PARTS,
  PAYSLIP_TITLE,
  companyLines,
  inkOn,
} from "../utils/payslipConfig"
import { ACCENTS } from "../prefs"
import Icon from "./Icon"
import { Button, Card, CardHeader, Field, Modal, Segmented, inputClass } from "./ui"
import type { Tone } from "./ui"

const COLORS = [{ label: "Azul marino", value: DEFAULT_PAYSLIP.color }].concat(
  ACCENTS.map((a) => ({ label: a.label, value: a.swatch })),
)

/** Aspecto del comprobante de pago de la empresa abierta. */
export default function ComprobanteConfig({
  data,
  onChange,
  onNotify,
}: {
  data: AppData
  onChange: (value: PayslipConfig) => void
  onNotify: (text: string, tone?: Tone) => void
}) {
  const value = data.payslip
  /** Para recortar: sin color ni datos de la empresa, solo lo que se firma. */
  const quarter = value.format === "cuartos"
  const [open, setOpen] = useState(false)
  const [sample, setSample] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const set = (patch: Partial<PayslipConfig>) => onChange({ ...value, ...patch })

  useEffect(() => () => {
    if (sample) URL.revokeObjectURL(sample)
  }, [sample])

  // La imagen se prepara con espera: se aplica al terminar, sobre lo último
  // que se haya escrito y no sobre lo que había al elegirla.
  useEffect(() => {
    if (picked === null) return
    set({ logo: picked })
    setPicked(null)
  }, [picked])

  async function pickLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    try {
      const { prepareLogo } = await import("../utils/logoImage")
      setPicked(await prepareLogo(file))
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "No se pudo leer esa imagen.", "danger")
    }
  }

  async function showSample() {
    setBusy(true)
    try {
      const { buildSamplePayslip } = await import("../utils/samplePayslip")
      const doc = buildSamplePayslip(data)
      // Muchos teléfonos no muestran un PDF dentro de la página: se descarga.
      if (navigator.pdfViewerEnabled) setSample(URL.createObjectURL(doc.output("blob")))
      else {
        doc.save("comprobante_de_ejemplo.pdf")
        onNotify("Ejemplo descargado")
      }
    } catch (err) {
      console.error("Falló el ejemplo", err)
      onNotify("No se pudo generar el ejemplo.", "danger")
    } finally {
      setBusy(false)
    }
  }

  const text = (key: keyof typeof PAYSLIP_LIMITS, label: string, placeholder: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <input
        value={value[key]}
        maxLength={PAYSLIP_LIMITS[key]}
        placeholder={placeholder}
        onChange={(e) => set({ [key]: e.target.value })}
        className={inputClass}
      />
    </Field>
  )

  const ink = `rgb(${inkOn(value.color).join(",")})`

  return (
    <Card>
      <CardHeader
        title="Comprobante de pago"
        subtitle="Logo, color y datos de esta empresa. Cambia el diseño, nunca los montos."
      />

      <div className="mb-4" role="group" aria-label="Formato del comprobante">
        <div className="text-xs font-semibold text-muted mb-1.5">Formato</div>
        <Segmented
          value={value.format}
          onChange={(format) => set({ format })}
          options={[
            { value: "hoja" as const, label: "Hoja completa" },
            { value: "cuartos" as const, label: "4 por hoja" },
          ]}
        />
        <p className="text-xs text-muted mt-1.5">
          {quarter
            ? data.overtimeMode === "legal"
              ? "Para imprimir, recortar y firmar. Las horas extra de un empleado regular van dentro de su salario."
              : "Para imprimir, recortar y firmar. Las horas extra de un empleado regular salen en un segundo comprobante, como servicios profesionales."
            : "Uno por persona, con el detalle de ingresos, descuentos y asistencia."}
        </p>
      </div>

      {!quarter && (
        <div
          className="rounded-2xl px-4 py-3 flex flex-wrap sm:flex-nowrap items-center gap-3"
          style={{ background: value.color, color: ink }}
        >
          {value.logo && (
            <img src={value.logo} alt="Logo" className="h-12 max-w-28 object-contain bg-white rounded-lg p-1 shrink-0" />
          )}
          <div className="min-w-0 flex-1 text-xs font-bold uppercase break-words">
            {value.title.trim() || PAYSLIP_TITLE}
          </div>
          <div className="min-w-0 w-full sm:w-auto sm:text-right">
            <div className="text-xs font-bold break-words">{data.companyName || "Tu empresa"}</div>
            {companyLines(value).map((line) => (
              <div key={line} className="text-[0.6875rem] break-words">{line}</div>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2 mt-3">
        <Button icon="document" disabled={busy} onClick={showSample}>Ver ejemplo</Button>
        <Button aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Ocultar opciones" : "Personalizar"}
        </Button>
      </div>

      {open && (
        <div className="space-y-5 mt-5">
          <div>
            <div className="text-xs font-semibold text-muted mb-1.5">Logo</div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-2 px-3.5 py-2 bg-brand text-brand-fg rounded-xl text-sm font-semibold hover:bg-brand-hover cursor-pointer focus-within:ring-2 focus-within:ring-brand">
                <Icon name="upload" />
                {value.logo ? "Cambiar logo" : "Subir logo"}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={pickLogo} />
              </label>
              {value.logo && <Button icon="trash" onClick={() => set({ logo: "" })}>Quitar logo</Button>}
            </div>
          </div>

          {!quarter && <div role="group" aria-label="Color del comprobante">
            <div className="text-xs font-semibold text-muted mb-1.5">Color del comprobante</div>
            <div className="flex flex-wrap items-center gap-2">
              {COLORS.map((c) => {
                const active = value.color === c.value
                return (
                  <button
                    key={c.value}
                    type="button"
                    aria-label={c.label}
                    title={c.label}
                    aria-pressed={active}
                    onClick={() => set({ color: c.value })}
                    className={`w-9 h-9 rounded-full grid place-items-center text-white border-2 ${
                      active ? "border-fg" : "border-line"
                    }`}
                    style={{ background: c.value }}
                  >
                    {active && <Icon name="check" className="w-4 h-4" strokeWidth={3} />}
                  </button>
                )
              })}
              <label className="flex items-center gap-2 text-xs font-semibold text-fg ml-1">
                <input
                  type="color"
                  value={value.color}
                  onChange={(e) => set({ color: e.target.value })}
                  className="w-9 h-9 bg-transparent cursor-pointer"
                />
                Otro color
              </label>
            </div>
          </div>}

          <div className="grid sm:grid-cols-2 gap-4">
            {text("title", "Título", PAYSLIP_TITLE, quarter ? "Vacío, cada modelo usa el suyo." : undefined)}
            {!quarter && <>
            {text("taxId", "RUC", "Ej. 155000000-2-2026 DV 00")}
            {text("address", "Dirección", "Ej. Vía España, Ciudad de Panamá")}
            {text("phone", "Teléfono", "Ej. 200-0000")}
            {text("email", "Correo", "Ej. planilla@empresa.com")}
            </>}
          </div>

          <div role="group" aria-label="Qué se imprime">
            <div className="text-xs font-semibold text-muted mb-1.5">Qué se imprime</div>
            <div className="grid sm:grid-cols-2 gap-x-4">
              {PAYSLIP_PARTS.filter((p) => !quarter || p.id === "cedula" || p.id === "firmas").map((p) => (
                <label key={p.id} className="flex items-center gap-2.5 py-2 text-sm text-fg cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!value.hidden.includes(p.id)}
                    onChange={(e) =>
                      set({
                        hidden: e.target.checked
                          ? value.hidden.filter((id) => id !== p.id)
                          : [...value.hidden, p.id],
                      })
                    }
                    className="w-4 h-4 accent-[var(--brand)]"
                  />
                  {p.label}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted mt-1">
              {quarter
                ? "El nombre, los montos y la fecha siempre salen."
                : "El nombre, los ingresos, las deducciones y el total siempre salen."}
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            {!value.hidden.includes("firmas") && (
              <>
                {quarter
                  ? text("signerName", "Entregado por", "Vacío, se escribe a mano")
                  : text("signerName", "Autorizado por", "Nombre de quien autoriza")}
                {!quarter && text("signerRole", "Cargo de quien autoriza", "Ej. Gerente")}
              </>
            )}
            {!quarter && <div className="sm:col-span-2">
              {text("note", "Nota al pie", "Ej. Consultas sobre este pago: administración", "Sale igual en todos los comprobantes.")}
            </div>}
          </div>

          <p className="text-xs text-muted">
            Al reimprimir una quincena cerrada se usa este diseño; sus montos y el nombre de la empresa quedan como al cerrarla.
          </p>
        </div>
      )}

      {sample && (
        <Modal
          title="Comprobante de ejemplo"
          subtitle="Personas y montos inventados"
          onClose={() => setSample(null)}
          width="max-w-3xl"
        >
          <iframe src={sample} title="Comprobante de ejemplo" className="w-full h-[70vh] rounded-xl border border-line bg-white" />
        </Modal>
      )}
    </Card>
  )
}
