// A QR code, dark on white with the four-module quiet zone scanners need.

import { useMemo } from 'react'
import { qrShape } from '../data/qr.ts'

const QUIET = 4

export function Qr({ text, label, className }: { text: string; label: string; className?: string }) {
  const { size, d } = useMemo(() => qrShape(text), [text])
  const side = size + 2 * QUIET
  return (
    <svg className={`qr${className ? ` ${className}` : ''}`} viewBox={`${-QUIET} ${-QUIET} ${side} ${side}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect x={-QUIET} y={-QUIET} width={side} height={side} fill="#fff" />
      <path d={d} fill="#06163d" />
    </svg>
  )
}
