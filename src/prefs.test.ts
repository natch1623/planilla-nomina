import { describe, expect, it } from "vitest"
import { DEFAULT_PREFS, parsePrefs } from "./prefs"

describe("preferencias del equipo", () => {
  it.each([null, "", "{", "[]", "7", '{"accents":7,"textSize":{},"guideDone":"x"}'])("con %s usa valores de fábrica", (raw) => {
    expect(parsePrefs(raw)).toEqual(DEFAULT_PREFS)
  })
  it("conserva lo conocido y descarta colores que no existen", () => {
    const p = parsePrefs('{"accents":{"a":"verde","b":"fosforescente"},"textSize":"grande","startTab":"registro","guideDone":["a",1]}')
    expect(p).toEqual({ accents: { a: "verde" }, textSize: "grande", startTab: "registro", guideDone: ["a"] })
  })
})
