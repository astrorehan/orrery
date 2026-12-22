// From Lumen (UI Collection #001).
import type { CSSProperties } from 'react'
import '../styles/dial.css'

export interface ClockMark {
  fraction: number
  name: string
  time: string
}

const ticks = Array.from({ length: 24 }, (_, index) => (
  <path key={index} d={index % 3 === 0 ? 'M200 15v11' : 'M200 16v5'}
    transform={`rotate(${index * 15} 200 200)`} stroke="white" strokeLinecap="round"
    strokeWidth={index % 3 === 0 ? 1.65 : .95} strokeOpacity={index % 3 === 0 ? .97 : .62} />
))

interface ClockFaceProps {
  progress: number
  marks?: ClockMark[]
  elapsed?: string
}

export function ClockFace({ progress, marks, elapsed }: ClockFaceProps) {
  const turn = Math.min(1, Math.max(0, progress))
  const angle = turn * 2 * Math.PI
  const x = Math.sin(angle)
  const y = -Math.cos(angle)
  return (
    <div className="lm-dial" style={{ '--sweep': turn + 'turn' } as CSSProperties} aria-hidden="true">
      <div className="lm-dial-body">
        <div className="lm-dial-face" />
        <svg viewBox="0 0 400 400" className="lm-dial-marks">
          {ticks}
          {marks?.map(({ fraction, time, name }, index) => {
            const flip = fraction > .5
            const active = turn >= fraction && turn < (marks[index + 1]?.fraction ?? 1)
            // Fade lettering just as the hand passes over it.
            const past = (turn - fraction) * 360
            const visibility = Math.min(1, Math.max(0, (Math.abs(past - 5) - 3) / 2))
            return (
              <g key={name} className="lm-dial-mark"
                transform={`translate(200 200) rotate(${fraction * 360 + (flip ? 90 : -90)})`}
                opacity={active ? 1 : turn > fraction ? .42 : .74}>
                <path d={flip ? 'M-30 0h-142' : 'M30 0h142'} stroke="white" strokeWidth=".85" strokeOpacity=".56" />
                <text x={flip ? -168 : 168} y={flip ? -6 : 15} textAnchor={flip ? 'start' : 'end'}
                  opacity={visibility} fill="white" fontWeight={active ? 610 : 480}>
                  {flip && <tspan fontSize="11.5">{time}{'\u2009 '}</tspan>}
                  {name}
                  {!flip && <tspan fontSize="11.5">{'\u2009 '}{time}</tspan>}
                </text>
              </g>
            )
          })}
        </svg>
        <span className="lm-clock-hand" />
      </div>
      {elapsed && (
        <span className="lm-dial-elapsed" style={{
          left: 50 + x * 54 + '%',
          top: 50 + y * 54 + '%',
          transform: `translate(${(x - 1) * 50}%, ${(y - 1) * 50}%)`,
        }}>{elapsed}</span>
      )}
    </div>
  )
}
