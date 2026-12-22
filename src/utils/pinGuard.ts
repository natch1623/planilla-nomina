/**
 * Pausa tras varios PIN errados. Con cuatro dígitos hay 10 000 combinaciones:
 * sin límite, probarlas todas era cuestión de paciencia. No es una seguridad
 * de servidor —el PIN identifica a quien está en el turno—, pero quita el
 * ensayo y error en el mostrador.
 */
const FREE_TRIES = 5
const FIRST_WAIT = 30_000
const MAX_WAIT = 300_000

export interface PinTries {
  fails: number
  until: number
}

export const NO_TRIES: PinTries = { fails: 0, until: 0 }

export function afterFail(tries: PinTries, now: number): PinTries {
  const fails = tries.fails + 1
  if (fails < FREE_TRIES) return { fails, until: 0 }
  const wait = Math.min(MAX_WAIT, FIRST_WAIT * 2 ** Math.min(10, fails - FREE_TRIES))
  return { fails, until: now + wait }
}

/** Segundos que faltan para volver a intentar; 0 = se puede. */
export function waitSeconds(tries: PinTries, now: number): number {
  // Un reloj atrasado a mano no puede dejar a nadie bloqueado por días.
  const left = Math.min(tries.until - now, MAX_WAIT)
  return left > 0 ? Math.ceil(left / 1000) : 0
}

const KEY = "planilla_pin_tries"

export function readTries(): PinTries {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null")
    return Number.isSafeInteger(v?.fails) && Number.isFinite(v?.until) ? v : NO_TRIES
  } catch {
    return NO_TRIES
  }
}

export function writeTries(tries: PinTries): void {
  try {
    if (tries.fails === 0) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify(tries))
  } catch {
    // Sin almacenamiento la pausa no persiste, pero el PIN se sigue pidiendo.
  }
}
