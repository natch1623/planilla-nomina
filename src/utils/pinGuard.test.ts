import { describe, expect, it } from "vitest"
import { NO_TRIES, afterFail, waitSeconds } from "./pinGuard"

describe("pausa por PIN errado", () => {
  it("deja cuatro errores libres y al quinto pide esperar", () => {
    let t = NO_TRIES
    for (let i = 0; i < 4; i++) t = afterFail(t, 1000)
    expect(waitSeconds(t, 1000)).toBe(0)
    t = afterFail(t, 1000)
    expect(waitSeconds(t, 1000)).toBe(30)
    expect(waitSeconds(t, 31_000)).toBe(0)
  })
  it("la espera crece pero nunca pasa de cinco minutos", () => {
    let t = NO_TRIES
    for (let i = 0; i < 500; i++) t = afterFail(t, 0)
    expect(waitSeconds(t, 0)).toBe(300)
    // Reloj del equipo atrasado un año: tampoco.
    expect(waitSeconds(t, -31_536_000_000)).toBe(300)
  })
})
