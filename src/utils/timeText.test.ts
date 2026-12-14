import { describe, expect, it } from "vitest"
import { flipMeridiem, format12h, meridiemOf, parseTimeText } from "./timeText"

describe("parseTimeText", () => {
  it("acepta horas de 24 h escritas a la rápida", () => {
    expect(parseTimeText("21")).toBe("21:00")
    expect(parseTimeText("22")).toBe("22:00")
    expect(parseTimeText("2130")).toBe("21:30")
    expect(parseTimeText("21:30")).toBe("21:30")
    expect(parseTimeText("21.5")).toBe("21:50")
    expect(parseTimeText("0")).toBe("00:00")
    expect(parseTimeText("930")).toBe("09:30")
  })

  it("respeta am y pm escritos", () => {
    expect(parseTimeText("9pm")).toBe("21:00")
    expect(parseTimeText("9:30 p. m.")).toBe("21:30")
    expect(parseTimeText("12am")).toBe("00:00")
    expect(parseTimeText("12 pm")).toBe("12:00")
    expect(parseTimeText("7 a")).toBe("07:00")
  })

  it("1 a 12 sin am/pm conserva la mitad del día del campo", () => {
    expect(parseTimeText("8", "PM")).toBe("20:00")
    expect(parseTimeText("8", "AM")).toBe("08:00")
    expect(parseTimeText("8")).toBe("08:00")
    expect(parseTimeText("12", "AM")).toBe("00:00")
    expect(parseTimeText("12")).toBe("12:00")
    // 13–23 ya dice de qué mitad es: la referencia no la cambia.
    expect(parseTimeText("21", "AM")).toBe("21:00")
  })

  it("vacío borra; lo que no se entiende es null", () => {
    expect(parseTimeText("  ")).toBe("")
    expect(parseTimeText("25")).toBeNull()
    expect(parseTimeText("9:75")).toBeNull()
    expect(parseTimeText("13pm")).toBeNull()
    expect(parseTimeText("abc")).toBeNull()
    expect(parseTimeText("12345")).toBeNull()
  })
})

describe("formato y marca", () => {
  it("muestra 12 h con su marca", () => {
    expect(format12h("21:30")).toBe("09:30")
    expect(format12h("00:15")).toBe("12:15")
    expect(format12h("12:00")).toBe("12:00")
    expect(meridiemOf("21:30")).toBe("PM")
    expect(meridiemOf("00:15")).toBe("AM")
    expect(meridiemOf("")).toBe("")
  })

  it("cambia de mitad del día", () => {
    expect(flipMeridiem("04:00")).toBe("16:00")
    expect(flipMeridiem("16:00")).toBe("04:00")
    expect(flipMeridiem("12:30")).toBe("00:30")
  })
})
