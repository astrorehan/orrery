// From Lumen (UI Collection #001): glass surfaces, chips, orbs, buttons and windows.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react'
import { ArrowRight, X } from 'lucide-react'
import '../styles/glass.css'

type BoxProps = HTMLAttributes<HTMLDivElement>

export function GlassCard({ children, className = '', ...props }: BoxProps) {
  return <div className={`lm-glass lm-rim ${className}`} {...props}>{children}</div>
}

export function Chip({ children, tone = 'glass' }: {
  children: ReactNode
  tone?: 'glass' | 'paper' | 'tint' | 'positive'
}) {
  return <span className={`lm-chip lm-chip-${tone}`}>{children}</span>
}

export function Orb({ children, tone = 'paper' }: {
  children: ReactNode
  tone?: 'glass' | 'paper' | 'accent'
}) {
  return <span className={`lm-orb lm-orb-${tone}`}>{children}</span>
}

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { label: string }

export function IconButton({ label, children, className = '', ...props }: IconButtonProps) {
  return (
    <button type="button" className={`lm-icon-button lm-rim ${className}`} aria-label={label} title={label} {...props}>
      {children}
    </button>
  )
}

export function SlideButton({ children, onActivate, to, disabled }: {
  children: ReactNode
  onActivate: () => void
  /** The page it opens, to be fetched before the press. */
  to?: string
  disabled?: boolean
}) {
  const [sliding, setSliding] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  function activate() {
    if (sliding) return
    const motion = ref.current?.closest('[data-motion="off"]') === null
    if (!motion) return onActivate()
    setSliding(true)
    timer.current = window.setTimeout(() => {
      setSliding(false)
      onActivate()
    }, 420)
  }

  return (
    <button type="button" ref={ref}
      className={`lm-slide lm-rim${sliding ? ' is-sliding' : ''}`}
      onClick={activate} disabled={disabled} aria-busy={sliding} data-to={to}>
      <span className="lm-slide-track"><span className="lm-slide-arrow"><ArrowRight /></span></span>
      <span className="lm-slide-label">{children}</span>
    </button>
  )
}

export function GlassWindow({ title, children, onClose, className = '' }: {
  title: string
  children: ReactNode
  onClose: () => void
  className?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  // Close before React removes the node so the native dialog restores focus.
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    // React's autoFocus came too early, while the dialog was still closed. With a keyboard at hand
    // the field the window is for gets it now; on a phone, whose keyboard would cover the window,
    // the window itself. Never its close button, which the browser would pick.
    const field = window.matchMedia('(pointer: fine)').matches && node.querySelector<HTMLElement>('[data-first]')
    ;(field || node).focus()
    return () => node.close()
  }, [])

  return (
    <dialog ref={dialog} aria-label={title} tabIndex={-1}
      className={`lm-window lm-rim ${className}`}
      onCancel={event => { event.preventDefault(); onClose() }}
      onClick={event => { if (event.target === dialog.current) onClose() }}>
      <div className="lm-window-inner">
        <header>
          <h2>{title}</h2>
          <IconButton label="Close" onClick={onClose}><X size={19} /></IconButton>
        </header>
        {children}
      </div>
    </dialog>
  )
}
