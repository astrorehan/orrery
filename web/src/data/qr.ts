// A QR code as one SVG path: a payment link to scan from a phone. The modules
// come from uqr (a port of Nayuki's generator); each row's runs of dark
// modules become one rectangle each, so a link is a few hundred path commands.

import { encode } from 'uqr'

export interface QrShape {
  /** Modules per side, without the quiet zone. */
  size: number
  /** Dark modules as an SVG path, in module units from (0, 0). */
  d: string
}

/** Error correction M: a printed code still scans with 15% of it smudged. */
export function qrShape(text: string): QrShape {
  const { size, data } = encode(text, { ecc: 'M', border: 0 })
  let d = ''
  data.forEach((row, y) => {
    for (let x = 0; x < size; x++) {
      if (!row[x]) continue
      let run = 1
      while (x + run < size && row[x + run]) run++
      d += `M${x} ${y}h${run}v1h-${run}z`
      x += run - 1
    }
  })
  return { size, d }
}
