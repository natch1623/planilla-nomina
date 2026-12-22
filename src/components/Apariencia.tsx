import type { AppData } from "../types"
import { ACCENTS, TEXT_SIZES } from "../prefs"
import type { Prefs } from "../prefs"
import Icon from "./Icon"
import { Card, CardHeader, Field, Segmented, inputClass } from "./ui"

/** Gustos de este equipo: nada de aquí cambia lo que ven los demás. */
export default function Apariencia({
  profileId,
  theme,
  onTheme,
  prefs,
  onPrefs,
  tabs,
}: {
  profileId: string
  theme: AppData["theme"]
  onTheme: (theme: AppData["theme"]) => void
  prefs: Prefs
  onPrefs: (prefs: Prefs) => void
  tabs: { id: string; label: string }[]
}) {
  const accent = prefs.accents[profileId] ?? "azul"
  return (
    <Card>
      <CardHeader
        title="Apariencia"
        subtitle="Solo cambia en este equipo; los demás ven la aplicación a su gusto"
      />
      <div className="space-y-4">
        <div role="group" aria-label="Color de esta empresa">
          <div className="text-xs font-semibold text-muted mb-1.5">
            Color de esta empresa
          </div>
          <div className="flex flex-wrap gap-2">
            {ACCENTS.map((a) => (
              <button
                key={a.id}
                type="button"
                aria-pressed={accent === a.id}
                onClick={() =>
                  onPrefs({ ...prefs, accents: { ...prefs.accents, [profileId]: a.id } })
                }
                className={`flex items-center gap-2 pl-2 pr-3 py-2 rounded-xl border text-xs font-semibold text-fg ${
                  accent === a.id ? "border-brand bg-brand-soft" : "border-line hover:bg-raised"
                }`}
              >
                <span
                  className="w-5 h-5 rounded-full grid place-items-center text-white"
                  style={{ background: a.swatch }}
                >
                  {accent === a.id && <Icon name="check" className="w-3 h-3" strokeWidth={3} />}
                </span>
                {a.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted mt-1.5">
            Si manejas varias empresas, un color para cada una evita confundirlas.
          </p>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Luz">
            <Segmented
              value={theme}
              onChange={onTheme}
              options={[
                { value: "system" as const, label: "Sistema" },
                { value: "light" as const, label: "Claro" },
                { value: "dark" as const, label: "Oscuro" },
              ]}
            />
          </Field>
          <Field label="Tamaño de la letra">
            <Segmented
              value={prefs.textSize}
              onChange={(textSize) => onPrefs({ ...prefs, textSize })}
              options={TEXT_SIZES.map(({ value, label }) => ({ value, label }))}
            />
          </Field>
          <Field label="Al abrir, mostrar">
            <select
              value={tabs.some((t) => t.id === prefs.startTab) ? prefs.startTab : tabs[0]?.id}
              onChange={(e) => onPrefs({ ...prefs, startTab: e.target.value })}
              className={inputClass}
            >
              {tabs.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </div>
    </Card>
  )
}
