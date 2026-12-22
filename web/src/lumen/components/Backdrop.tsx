// From Lumen (UI Collection #001): the lit stage behind every page.
import type { CSSProperties } from 'react'
import '../styles/backdrop.css'

export type Sky = 'studio' | 'grid' | 'sky' | 'lateral'

// A deterministic field keeps the same composition on every replay.
const points = Array.from({ length: 46 }, (_, i) => ({
  left: ((i * 41.27 + 5.9) % 100) + '%',
  translate: '0 ' + ((i * i * 5.36 + 7.3) % 83) + 'cqh',
  '--p': (i % 4) + 1,
  '--delay': -(i % 6) * .225 + 's',
} as CSSProperties))

export function Backdrop({ sky = 'studio', compact = false }: { sky?: Sky; compact?: boolean }) {
  return (
    <div className={`lm-backdrop lm-sky-${sky}${compact ? ' is-compact' : ''}`} aria-hidden="true">
      <div className="lm-beam" />
      {!compact && (
        <div className="lm-dust">
          {points.map((point, i) => <i key={i} style={point} />)}
        </div>
      )}
    </div>
  )
}

export function Guides() {
  return (
    <span className="lm-guides" aria-hidden="true">
      <i /><i /><i /><i />
    </span>
  )
}
