// The parts of a form: a labelled field, a row of choices, the button that
// sends it, and what went wrong.

import { useId, type InputHTMLAttributes, type ReactNode } from 'react'
import { ArrowRight, LoaderCircle, type LucideIcon } from 'lucide-react'
import '../styles/form.css'

type InputProps = InputHTMLAttributes<HTMLInputElement>

export function Field({ label, note, problem, big, unit, tool, className = '', ...input }: InputProps & {
  label: string
  /** Beside the label: what the field is for, when the label does not say. */
  note?: ReactNode
  problem?: string
  /** The one number a form is about. */
  big?: boolean
  unit?: string
  /** Ways to fill the field without typing, at its end. */
  tool?: ReactNode
}) {
  const id = useId()
  return (
    <span className={`field${big ? ' field-big' : ''} ${className}`.trim()}>
      <span className="field-head"><label htmlFor={id}>{label}</label>{note && <small id={`${id}-note`}>{note}</small>}</span>
      <span className="field-box">
        <input id={id} autoComplete="off" data-first={input.autoFocus || undefined} aria-invalid={!!problem} aria-describedby={problem ? `${id}-problem` : typeof note === 'string' ? `${id}-note` : undefined} {...input} />
        {unit && <i aria-hidden="true">{unit}</i>}
        {tool && <span className="field-tool">{tool}</span>}
      </span>
      {problem && <small id={`${id}-problem`} className="field-problem">{problem}</small>}
    </span>
  )
}

/** A few answers side by side; one is chosen. */
export function Choice<T extends string>({ label, options, value, onPick, quiet }: {
  label: string
  options: { id: T; name: string; icon?: LucideIcon }[]
  value: T
  onPick: (id: T) => void
  /** The label is for screen readers only. */
  quiet?: boolean
}) {
  const name = useId()
  return (
    <fieldset className="choice">
      <legend className={quiet ? 'sr-only' : undefined}>{label}</legend>
      <div>
        {options.map(({ id, name: text, icon: Icon }) => (
          <label key={id}>
            <input type="radio" name={name} checked={value === id} onChange={() => onPick(id)} />
            {Icon && <Icon size={16} aria-hidden="true" />}<span>{text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** Lumen's slide button as a form's own; while it works, it says at what. */
export function Submit({ children, icon: Icon = ArrowRight, busy, disabled }: { children: ReactNode; icon?: LucideIcon; busy?: string; disabled?: boolean }) {
  return (
    <button type="submit" className="lm-slide lm-rim submit" disabled={disabled || !!busy} aria-busy={!!busy}>
      <span className="lm-slide-arrow">{busy ? <LoaderCircle className="turning" aria-hidden="true" /> : <Icon aria-hidden="true" />}</span>
      <span className="lm-slide-label" aria-live="polite">{busy ?? children}</span>
    </button>
  )
}

export const Problem = ({ children }: { children?: ReactNode }) => <p className="form-problem" role="alert">{children}</p>
