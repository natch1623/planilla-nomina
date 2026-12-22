import { useCallback, useEffect, useRef, useState } from "react"
import type { Dispatch, SetStateAction } from "react"
import type { AppData } from "./types"
import { onlyLocalFieldsChanged } from "./cloud/sync"

const LIMIT = 30
/** Teclas seguidas en un campo cuentan como un solo cambio. */
const COALESCE_MS = 700
/** Cuánto después de editar un cambio todavía se considera propio. */
const OWN_EDIT_MS = 1000

/** Una fusión arma listas nuevas con los mismos cierres: eso no es un cierre. */
function sameItems<T>(a: T[], b: T[]): boolean {
  return a === b || (a.length === b.length && a.every((x, i) => x === b[i]))
}

/**
 * Deshacer para cualquier cambio hecho por quien usa la aplicación.
 *
 * Guarda los estados anteriores en memoria (comparten estructura, así que no
 * pesan) y los olvida en cuanto los datos cambian por otro lado —la nube u
 * otra empresa— o al cerrar y reabrir una quincena: volver atrás ahí pisaría
 * el trabajo de alguien más o el historial de cierres, que no se borra.
 */
export function useUndo(
  data: AppData,
  setData: Dispatch<SetStateAction<AppData>>,
  profileId: string,
) {
  const stack = useRef<AppData[]>([])
  const previous = useRef({ data, profileId })
  const editedAt = useRef(0)
  const pushedAt = useRef(0)
  const undoing = useRef(false)
  /** Sube con cada edición: permite saber si un aviso sigue vigente. */
  const version = useRef(0)
  const [count, setCount] = useState(0)

  const clear = useCallback(() => {
    stack.current = []
    pushedAt.current = 0
    setCount(0)
  }, [])

  const edit = useCallback(
    (update: SetStateAction<AppData>) => {
      editedAt.current = Date.now()
      version.current++
      setData(update)
    },
    [setData],
  )

  useEffect(() => {
    const before = previous.current
    previous.current = { data, profileId }
    if (before.profileId !== profileId) return clear()
    if (before.data === data || onlyLocalFieldsChanged(before.data, data)) return
    if (undoing.current) {
      undoing.current = false
      return
    }
    const now = Date.now()
    const own = now - editedAt.current < OWN_EDIT_MS
    editedAt.current = 0
    if (
      !own ||
      !sameItems(before.data.closedPeriods, data.closedPeriods) ||
      !sameItems(before.data.payrollArchives, data.payrollArchives)
    ) return clear()

    const typing = now - pushedAt.current < COALESCE_MS && stack.current.length > 0
    pushedAt.current = now
    if (typing) return
    stack.current = [...stack.current, before.data].slice(-LIMIT)
    setCount(stack.current.length)
  }, [data, profileId, clear])

  const undo = useCallback((): boolean => {
    const target = stack.current.pop()
    if (!target) return false
    undoing.current = true
    pushedAt.current = 0
    version.current++
    setCount(stack.current.length)
    // El tema no es parte del cambio; la quincena sí vuelve, para ver qué se deshizo.
    setData((current) => ({ ...target, theme: current.theme }))
    return true
  }, [setData])

  return { edit, undo, clear, canUndo: count > 0, version, editedAt }
}
