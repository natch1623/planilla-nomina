import { useEffect, useState } from "react"
import { todayISO } from "./utils/dates"

/**
 * La fecha de hoy, al día aunque la aplicación quede abierta de un día para
 * otro: sin esto, quien no recarga nunca vería lo que depende de la fecha.
 */
export function useToday(): string {
  const [today, setToday] = useState(todayISO)
  useEffect(() => {
    const check = () => setToday(todayISO())
    const timer = setInterval(check, 60_000)
    document.addEventListener("visibilitychange", check)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", check)
    }
  }, [])
  return today
}
