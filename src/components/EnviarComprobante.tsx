import { useEffect, useState } from "react"
import type { Employee, PayPeriod } from "../types"
import { periodLabel } from "../store"
import {
  canShareFile,
  isEmail,
  mailLink,
  payslipMessage,
  whatsappLink,
  whatsappNumber,
} from "../utils/sendPayslip"
import { Button, Field, Modal, inputClass, inputNumClass } from "./ui"
import type { Tone } from "./ui"

type Contact = { phone: string; email: string }

/** Prepara el comprobante de una persona y abre por dónde enviarlo. */
export default function EnviarComprobante({
  employee,
  period,
  companyName,
  closed,
  buildFile,
  onSaveContact,
  onNext,
  onClose,
  onNotify,
}: {
  employee: Employee
  period: PayPeriod
  companyName: string
  closed: boolean
  buildFile: () => Promise<File>
  /** Guarda en la ficha lo que se escribió aquí; sin él solo se usa esta vez. */
  onSaveContact?: (contact: Contact) => void
  /** Pasa a la siguiente persona; sin él, es la última. */
  onNext?: () => void
  onClose: () => void
  onNotify: (text: string, tone?: Tone) => void
}) {
  const saved = { phone: employee.phone ?? "", email: employee.email ?? "" }
  const [phone, setPhone] = useState(saved.phone)
  const [email, setEmail] = useState(saved.email)
  // Se arma al abrir: el navegador solo deja compartir o abrir otra ventana
  // justo después del toque, sin esperas en medio.
  const [file, setFile] = useState<File | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    buildFile().then(
      (f) => live && setFile(f),
      (err) => {
        console.error("Falló el comprobante", err)
        if (live) setFailed(true)
      },
    )
    return () => {
      live = false
    }
    // Una sola vez por persona: la ventana se vuelve a montar al cambiar.
  }, [])

  const number = whatsappNumber(phone)
  const validEmail = isEmail(email)
  const { subject, body } = payslipMessage(employee.name, period, companyName)
  const share = !!file && canShareFile(file)

  /** Solo lo que quedó bien escrito: un número a medias no pisa el de la ficha. */
  function keepContact() {
    const next = { phone: number ? phone.trim() : saved.phone, email: validEmail ? email.trim() : saved.email }
    if (next.phone !== saved.phone || next.email !== saved.email) onSaveContact?.(next)
  }

  function download() {
    if (!file) return
    const url = URL.createObjectURL(file)
    const a = document.createElement("a")
    a.href = url
    a.download = file.name
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }

  async function shareFile() {
    if (!file) return
    try {
      await navigator.share({ files: [file], title: subject, text: body })
    } catch (err) {
      // Cerrar el menú sin elegir no es un error.
      if (err instanceof Error && err.name === "AbortError") return
      console.error("Falló compartir", err)
      onNotify("Este equipo no dejó compartir. Usa WhatsApp o Correo.", "danger")
    }
  }

  function openWhatsapp() {
    if (!number) return
    window.open(whatsappLink(number, body), "_blank", "noopener")
    download()
    keepContact()
    onNotify("PDF descargado: adjúntalo en el chat")
  }

  function openMail() {
    if (!validEmail) return
    download()
    const a = document.createElement("a")
    a.href = mailLink(email, subject, body)
    a.click()
    keepContact()
    onNotify("PDF descargado: adjúntalo en el correo")
  }

  return (
    <Modal
      title="Enviar comprobante"
      subtitle={`${employee.name} · ${periodLabel(period)}`}
      onClose={onClose}
      width="max-w-md"
      footer={
        <>
          <Button className="flex-1" onClick={onClose}>
            Cerrar
          </Button>
          {onNext && (
            <Button className="flex-1" onClick={onNext}>
              Siguiente persona
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {!closed && (
          <p className="rounded-xl bg-amber-soft text-amber p-3 text-xs">
            Esta quincena no está cerrada: el monto todavía puede cambiar.
          </p>
        )}
        {failed && <p className="text-xs text-danger">No se pudo generar el comprobante. Cierra e intenta de nuevo.</p>}

        {share && (
          <div className="space-y-1.5">
            <Button variant="primary" icon="upload" className="w-full" onClick={shareFile}>
              Compartir el PDF
            </Button>
            <p className="text-xs text-muted">Elige WhatsApp o tu correo y a quién enviarlo. El PDF ya va adjunto.</p>
          </div>
        )}

        <Field
          label="WhatsApp"
          hint={phone.trim() && !number ? "Escribe un celular de 8 dígitos, o con + y el código del país." : undefined}
        >
          <div className="flex gap-2">
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="6000-0000"
              aria-label="Celular"
              className={inputNumClass}
            />
            <Button disabled={!file || !number} onClick={openWhatsapp}>
              Abrir chat
            </Button>
          </div>
        </Field>
        <Field label="Correo" hint={email.trim() && !validEmail ? "Revisa la dirección." : undefined}>
          <div className="flex gap-2">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nombre@correo.com"
              aria-label="Correo"
              className={inputClass}
            />
            <Button disabled={!file || !validEmail} onClick={openMail}>
              Abrir correo
            </Button>
          </div>
        </Field>
        <p className="text-xs text-muted">
          Con estos dos botones el PDF se descarga y tú lo adjuntas al mensaje. Nada se envía solo.
          {onSaveContact && " El celular y el correo quedan guardados en su ficha."}
        </p>
      </div>
    </Modal>
  )
}
