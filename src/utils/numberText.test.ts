import { describe, expect, it } from "vitest"
import { parseNumberText } from "./numberText"

describe("parseNumberText", () => {
  it.each([
    ["3,50", 3.5], ["3.50", 3.5], ["0,125", 0.125], ["1,250", 1250], ["1.250", 1.25],
    ["1.234,56", 1234.56], ["1,234.56", 1234.56], ["1,234,567", 1234567], ["1.234.567", 1234567],
    [" $ 1 200 ", 1200], ["B/. 45.10", 45.1], ["12.", 12], [".5", 0.5], ["-5", -5], ["0", 0], ["-0", 0],
  ])("%s → %s", (text, expected) => expect(parseNumberText(text)).toBe(expected))

  it.each(["", " ", "abc", "1e308", "1,2,3", "1.2.3", "5-", "--5", "NaN", "Infinity", ".", ",", "٣", "12abc", "1,234.5.6"])(
    "rechaza «%s»",
    (text) => expect(parseNumberText(text)).toBeNull(),
  )
})
