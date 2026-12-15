import { describe, expect, it } from "vitest"
import type { Employee } from "../types"
import { applyEmployeeOrder, moveItem } from "./employeeOrder"

const emp = (id: string) => ({ id, name: id }) as Employee
const ids = (list: Employee[]) => list.map((e) => e.id)

describe("applyEmployeeOrder", () => {
  it("pone primero el orden elegido y después al resto como estaba", () => {
    const list = [emp("a"), emp("b"), emp("c"), emp("d")]
    expect(ids(applyEmployeeOrder(list, ["c", "a"]))).toEqual(["c", "a", "b", "d"])
  })

  it("ignora ids inexistentes o repetidos sin perder a nadie", () => {
    const list = [emp("a"), emp("b")]
    expect(ids(applyEmployeeOrder(list, ["x", "b", "b"]))).toEqual(["b", "a"])
  })
})

describe("moveItem", () => {
  it("mueve hacia arriba y hacia abajo", () => {
    expect(moveItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"])
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"])
  })

  it("no cambia nada fuera de rango", () => {
    const list = ["a", "b"]
    expect(moveItem(list, 1, 1)).toBe(list)
    expect(moveItem(list, 5, 0)).toBe(list)
    expect(moveItem(list, 0, 9)).toEqual(["b", "a"])
  })
})
