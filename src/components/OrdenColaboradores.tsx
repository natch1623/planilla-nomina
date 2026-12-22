import { useState } from "react"
import type { Employee } from "../types"
import { initials } from "../utils/calculations"
import { moveItem } from "../utils/employeeOrder"
import Icon from "./Icon"
import { Button, IconButton, Modal } from "./ui"

interface Props {
  /** Los colaboradores a ordenar, en el orden actual. */
  employees: Employee[]
  onSave: (orderedIds: string[]) => void
  onClose: () => void
}

/**
 * Cambia el orden en que salen los colaboradores. Se arrastra con el mouse o
 * se mueve con las flechas (lo que sirve en el celular y con el teclado); nada
 * se guarda hasta tocar «Guardar orden».
 */
export default function OrdenColaboradores({
  employees,
  onSave,
  onClose,
}: Props) {
  const [order, setOrder] = useState(employees)
  const [dragging, setDragging] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)

  const changed = order.some((e, i) => e.id !== employees[i]?.id)

  function move(from: number, to: number) {
    setOrder((list) => moveItem(list, from, to))
  }

  function sortByName() {
    setOrder((list) =>
      [...list].sort((a, b) => a.name.localeCompare(b.name, "es")),
    )
  }

  return (
    <Modal
      title="Orden de los colaboradores"
      subtitle="Así salen en el registro y en la planilla. Arrastra o usa las flechas."
      onClose={onClose}
      footer={
        <>
          <Button className="flex-1" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            className="flex-1"
            disabled={!changed}
            onClick={() => onSave(order.map((e) => e.id))}
          >
            Guardar orden
          </Button>
        </>
      }
    >
      <div className="flex justify-end gap-2 mb-3">
        <Button size="sm" icon="sort" onClick={sortByName}>
          Alfabético
        </Button>
        <Button
          size="sm"
          icon="undo"
          disabled={!changed}
          onClick={() => setOrder(employees)}
        >
          Deshacer
        </Button>
      </div>

      <ol className="space-y-1.5" aria-label="Colaboradores en orden">
        {order.map((emp, i) => (
          <li
            key={emp.id}
            draggable
            onDragStart={(e) => {
              setDragging(i)
              e.dataTransfer.effectAllowed = "move"
              // Firefox no arrastra si no hay datos.
              e.dataTransfer.setData("text/plain", emp.id)
            }}
            onDragOver={(e) => {
              if (dragging === null) return
              e.preventDefault()
              setOver(i)
            }}
            onDrop={(e) => {
              e.preventDefault()
              if (dragging !== null) move(dragging, i)
              setDragging(null)
              setOver(null)
            }}
            onDragEnd={() => {
              setDragging(null)
              setOver(null)
            }}
            className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl border bg-surface select-none transition-colors ${
              dragging === i
                ? "opacity-40 border-line"
                : over === i && dragging !== null
                  ? "border-brand bg-brand-soft"
                  : "border-line"
            }`}
          >
            <span
              className="text-subtle cursor-grab active:cursor-grabbing"
              aria-hidden
            >
              <Icon name="grip" className="w-4 h-4" strokeWidth={3} />
            </span>
            <span className="w-5 text-right text-xs font-mono text-subtle">
              {i + 1}
            </span>
            <span
              className={`w-7 h-7 rounded-full shrink-0 grid place-items-center text-white text-[0.625rem] font-bold ${
                emp.category === "profesional" ? "bg-violet" : "bg-ok"
              }`}
            >
              {initials(emp.name)}
            </span>
            <span className="flex-1 min-w-0 text-sm font-semibold text-fg truncate">
              {emp.name}
            </span>
            <IconButton
              icon="chevronUp"
              label={`Subir a ${emp.name}`}
              disabled={i === 0}
              className="p-1.5"
              onClick={() => move(i, i - 1)}
            />
            <IconButton
              icon="chevronDown"
              label={`Bajar a ${emp.name}`}
              disabled={i === order.length - 1}
              className="p-1.5"
              onClick={() => move(i, i + 1)}
            />
          </li>
        ))}
      </ol>
    </Modal>
  )
}
