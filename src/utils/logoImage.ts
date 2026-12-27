import { MAX_LOGO_CHARS, isLogo } from "./payslipConfig"

/** Reduce la imagen elegida a lo que hace falta para imprimirla en el comprobante. */
export async function prepareLogo(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Elige una imagen PNG, JPG o WebP.")
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode().catch(() => {
      throw new Error("No se pudo leer esa imagen. Prueba con otra.")
    })
    // Nunca se agranda; si aun reducida pesa mucho, se baja otro escalón.
    for (const max of [480, 320, 220, 140]) {
      const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
      const canvas = document.createElement("canvas")
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
      const ctx = canvas.getContext("2d")
      if (!ctx) break
      // Fondo blanco: es como sale en la hoja y evita transparencias pesadas.
      ctx.fillStyle = "#ffffff"
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      for (const data of [canvas.toDataURL("image/png"), canvas.toDataURL("image/jpeg", 0.9)]) {
        if (data.length <= MAX_LOGO_CHARS && isLogo(data)) return data
      }
    }
    throw new Error("No se pudo preparar esa imagen. Prueba con otra.")
  } finally {
    URL.revokeObjectURL(url)
  }
}
