import { useMemo, useState } from "react"
import type { AppData } from "../types"
import type { ProfileMeta } from "../store"
import { loadProfileData, periodLabel, profileLabel } from "../store"
import { bringData, periodsWithData } from "../utils/bringData"
import { Button, Field, Modal, Segmented, inputClass } from "./ui"
import type { Tone } from "./ui"

function keyLabel(key: string): string {
  const [year, month, half] = key.split("-").map(Number)
  return periodLabel({ year, month, half: half === 2 ? 2 : 1 })
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Trae a la empresa abierta lo de otra de este equipo, con vista previa. */
export default function TraerDatos({
  data,
  sources,
  onBring,
  onNotify,
  onClose,
}: {
  data: AppData
  sources: ProfileMeta[]
  /** Guarda el resultado y, si se pidió, borra la de origen. `false` = no se pudo. */
  onBring: (merged: AppData, removeId: string | null) => boolean
  onNotify: (text: string, tone?: Tone) => void
  onClose: () => void
}) {
  const [sourceId, setSourceId] = useState("")
  const [scope, setScope] = useState<"todo" | "quincenas">("todo")
  const [keys, setKeys] = useState<ReadonlySet<string>>(new Set())
  const [remove, setRemove] = useState(false)

  const source = useMemo(() => {
    if (!sourceId) return null
    try {
      return { data: loadProfileData(sourceId) }
    } catch (err) {
      return { error: err instanceof Error ? err.message : "No se pudo leer esa empresa" }
    }
  }, [sourceId])
  const periods = useMemo(() => (source?.data ? periodsWithData(source.data) : []), [source])
  const preview = useMemo(
    () =>
      source?.data && (scope === "todo" || keys.size > 0)
        ? bringData(data, source.data, scope === "todo" ? null : keys)
        : null,
    [data, source, scope, keys],
  )
  const willRemove = remove && scope === "todo"

  function confirm() {
    if (!preview) return
    if (!onBring(preview.data, willRemove ? sourceId : null)) return
    onNotify(
      `Listo: ${plural(preview.counts.newEmployees, "colaborador nuevo", "colaboradores nuevos")} y ${plural(preview.counts.newEntries, "registro nuevo", "registros nuevos")}`,
    )
    onClose()
  }

  return (
    <Modal
      title="Traer datos de otra empresa"
      subtitle={`Se agregan a ${data.companyName || "esta empresa"}`}
      onClose={onClose}
      width="max-w-md"
      footer={
        <>
          <Button onClick={onClose} className="flex-1">
            Cancelar
          </Button>
          <Button
            variant={willRemove ? "danger" : "primary"}
            className="flex-1"
            disabled={!preview}
            onClick={confirm}
          >
            {willRemove ? "Traer y eliminar origen" : "Traer datos"}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm text-muted">
        <Field label="¿De qué empresa?">
          <select
            value={sourceId}
            onChange={(e) => {
              setSourceId(e.target.value)
              setKeys(new Set())
              setRemove(false)
            }}
            className={inputClass}
          >
            <option value="">Elige una…</option>
            {sources.map((p) => (
              <option key={p.id} value={p.id}>
                {profileLabel(p)}
              </option>
            ))}
          </select>
        </Field>

        {source?.error && <p className="text-xs font-semibold text-danger">{source.error}</p>}

        {source?.data && (
          <Segmented
            value={scope}
            onChange={setScope}
            options={[
              { value: "todo" as const, label: "Todo" },
              { value: "quincenas" as const, label: "Solo algunas quincenas" },
            ]}
          />
        )}

        {source?.data && scope === "quincenas" && (
          <div className="border border-line rounded-2xl divide-y divide-line max-h-52 overflow-y-auto">
            {periods.length === 0 && <p className="p-3.5 text-xs">Esa empresa no tiene quincenas con datos.</p>}
            {periods.map((p) => (
              <label key={p.key} className="flex items-center gap-3 px-3.5 py-2.5 hover:bg-raised cursor-pointer">
                <input
                  type="checkbox"
                  className="w-4 h-4"
                  checked={keys.has(p.key)}
                  onChange={(e) => {
                    const next = new Set(keys)
                    if (e.target.checked) next.add(p.key)
                    else next.delete(p.key)
                    setKeys(next)
                  }}
                />
                <span className="flex-1 font-semibold text-fg">{keyLabel(p.key)}</span>
                <span className="text-xs">
                  {plural(p.entries, "registro", "registros")}{p.closed ? " · cerrada" : ""}
                </span>
              </label>
            ))}
          </div>
        )}

        {preview && (
          <div className="bg-raised rounded-2xl p-3.5 text-xs space-y-2">
            <p>
              Llegarán <strong className="text-fg">{plural(preview.counts.newEmployees, "colaborador", "colaboradores")}</strong>,{" "}
              <strong className="text-fg">{plural(preview.counts.newEntries, "registro", "registros")}</strong> y{" "}
              <strong className="text-fg">{plural(preview.counts.newClosedPeriods, "quincena cerrada", "quincenas cerradas")}</strong>. Lo que
              ya está en las dos se queda como está aquí.
            </p>
            {scope === "quincenas" && <p>Los préstamos y la contabilidad solo se traen con «Todo».</p>}
            {preview.sameName.length > 0 && (
              <p className="text-amber font-semibold">
                Quedarán dos fichas con el mismo nombre: {preview.sameName.slice(0, 4).join(", ")}
                {preview.sameName.length > 4 ? ` y ${preview.sameName.length - 4} más` : ""}.
              </p>
            )}
            {preview.reopened.length > 0 && (
              <p className="text-amber font-semibold">
                Llegan abiertas, porque aquí ya tenían registros: {preview.reopened.map(keyLabel).join(", ")}.
                Revísalas y ciérralas de nuevo.
              </p>
            )}
          </div>
        )}

        {source?.data && scope === "todo" && (
          <label className="flex items-start gap-2 cursor-pointer border border-line rounded-2xl p-3.5 text-xs">
            <input
              type="checkbox"
              className="mt-0.5 w-4 h-4"
              checked={remove}
              onChange={(e) => setRemove(e.target.checked)}
            />
            <span>
              <strong className="text-fg">Eliminar la empresa de origen de este equipo</strong> después de traer
              sus datos. No se puede deshacer.
            </span>
          </label>
        )}
      </div>
    </Modal>
  )
}
