import type { Employee } from "../types"

/**
 * El orden de la lista de colaboradores es el orden en que salen en el
 * registro, la planilla y los reportes. Se guarda tal cual en el arreglo,
 * así que viaja con el respaldo y con la nube sin un campo aparte.
 */

/**
 * Pone primero a los de `orderedIds`, en ese orden, y después al resto en el
 * orden que ya tenían. Un id que no existe se ignora; nadie se pierde ni se
 * duplica.
 */
export function applyEmployeeOrder(
  employees: Employee[],
  orderedIds: string[],
): Employee[] {
  const byId = new Map(employees.map((e) => [e.id, e]))
  const seen = new Set<string>()
  const first: Employee[] = []
  for (const id of orderedIds) {
    const emp = byId.get(id)
    if (emp && !seen.has(id)) {
      first.push(emp)
      seen.add(id)
    }
  }
  return [...first, ...employees.filter((e) => !seen.has(e.id))]
}

/** Mueve el elemento de `from` a `to` (índices de la lista ya movida). */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= list.length) return list
  const copy = [...list]
  const [item] = copy.splice(from, 1)
  copy.splice(Math.max(0, Math.min(to, copy.length)), 0, item)
  return copy
}
