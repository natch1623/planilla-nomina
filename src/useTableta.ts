import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { Dispatch, SetStateAction } from "react"
import type { AppData } from "./types"
import type { Cloud } from "./cloud/useCloud"
import { readLinks } from "./cloud/sync"
import { applyMark, applyMarks, loadTableta, saveTableta } from "./utils/tableta"
import type { Mark, Tableta } from "./utils/tableta"

const RETRY_MS = 60_000

/** Modo tableta de la empresa abierta, y que ninguna marca se pierda en el camino. */
export function useTableta({
  activeId,
  data,
  setData,
  persisted,
  enabled,
  cloud,
}: {
  activeId: string
  data: AppData
  setData: Dispatch<SetStateAction<AppData>>
  /** `data` ya está guardado en este equipo. */
  persisted: boolean
  enabled: boolean
  cloud: Pick<Cloud, "link" | "access" | "status" | "conflict" | "resolveConflict" | "retry" | "refreshCompanies">
}) {
  const [all, setAll] = useState<Record<string, Tableta>>({})
  const tableta = useMemo(() => all[activeId] ?? loadTableta(activeId), [all, activeId])
  const latest = useRef(tableta)
  latest.current = tableta

  const setTableta = useCallback(
    (update: SetStateAction<Tableta>): boolean => {
      const next = typeof update === "function" ? update(latest.current) : update
      if (!saveTableta(activeId, next)) return false
      latest.current = next
      setAll((prev) => ({ ...prev, [activeId]: next }))
      return true
    },
    [activeId],
  )

  /**
   * En la tableta no hay quien elija entre dos versiones: se toma la de la
   * nube y las marcas se vuelven a poner encima. Solo se entra a este modo con
   * todo subido, así que lo único pendiente son marcas y no se descarta más.
   */
  const { conflict, resolveConflict } = cloud
  useEffect(() => {
    if (tableta.on && conflict) resolveConflict("cloud")
  }, [tableta.on, conflict, resolveConflict])

  const dirty = cloud.link?.dirty ?? false
  useEffect(() => {
    if (!tableta.on || tableta.pending.length === 0 || conflict || !enabled) return
    const next = applyMarks(data, tableta.pending)
    if (next !== data) {
      setData(next)
      return
    }
    // El vínculo se lee de lo guardado: el del render puede ser anterior a la última marca.
    if (persisted && !readLinks()[activeId]?.dirty) setTableta((t) => ({ ...t, pending: [] }))
  }, [tableta, data, setData, persisted, dirty, conflict, enabled, activeId, setTableta])

  // La tableta pasa el día sola: si la conexión falló, nadie tocará "Reintentar".
  const cloudRef = useRef(cloud)
  cloudRef.current = cloud
  const waiting = tableta.on && enabled && cloud.link !== null
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => {
      const c = cloudRef.current
      if (!c.access) void c.refreshCompanies()
      else if (c.status === "error" || c.status === "pending") c.retry()
    }, RETRY_MS)
    return () => clearInterval(timer)
  }, [waiting])

  /** Anota la marca; falso si no se pudo o si no cambiaba nada. */
  function markTime(mark: Mark): boolean {
    if (applyMark(data, mark) === data) return false
    if (!setTableta((t) => ({ ...t, pending: [...t.pending, mark] }))) return false
    setData((d) => applyMark(d, mark))
    return true
  }

  return { tableta, setTableta, markTime }
}
