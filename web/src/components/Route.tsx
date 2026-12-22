// The way from one place to another: two pictures, and what goes between them.
// Money, unless told otherwise.

import type { ReactNode } from 'react'
import { Check, Orbit } from 'lucide-react'
import { Icon3D, type IconName } from './Icon3D.tsx'
import '../styles/route.css'

/** The coin waits on the track, shuttles while something works, and lands when it is done. */
export function Route({ from, to, coin = 'dollar', state = 'idle', label, className = '' }: { from: ReactNode; to: ReactNode; coin?: IconName; state?: 'idle' | 'busy' | 'done'; label: string; className?: string }) {
  return (
    <div className={`way ${className}`.trim()} data-state={state} role="img" aria-label={label}>
      <span className="way-end">{from}</span>
      <span className="way-track"><i><Icon3D name={coin} size={38} /></i></span>
      <span className="way-end">{to}{state === 'done' && <Check className="way-check" size={20} strokeWidth={3} aria-hidden="true" />}</span>
    </div>
  )
}

/** Any chain: a world not picked yet. */
export const AnyWorld = () => <span className="way-any"><Orbit aria-hidden="true" /></span>
