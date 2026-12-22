// A choice between worlds, as radio buttons: the planet is the option.

import type { ReactNode } from 'react'
import '../styles/picker.css'

export interface Option { id: string; label: string; title?: string; picture: ReactNode }

export function Picker({ label, options, value, onPick, disabled }: { label: string; options: Option[]; value: string; onPick: (id: string) => void; disabled?: boolean }) {
  return (
    <fieldset className="picker" disabled={disabled}>
      <legend>{label}</legend>
      <div>
        {options.map(o => (
          <label key={o.id} title={o.title ?? o.label}>
            <input type="radio" name={`pick-${label}`} checked={value === o.id} onChange={() => onPick(o.id)} />
            {o.picture}
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
