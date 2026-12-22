// The payment link's QR code (src/data/qr.ts): the SVG path draws exactly the
// encoder's dark modules, each once. (The rendered codes were decoded with
// jsQR, an independent decoder, back to their links.)

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encode } from 'uqr'
import { qrShape } from '../src/data/qr.ts'

function drawn(d: string, size: number): boolean[][] {
  const grid = Array.from({ length: size }, () => new Array<boolean>(size).fill(false))
  for (const [, x, y, run, back] of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)) {
    assert.equal(run, back, 'each rectangle closes')
    for (let i = 0; i < Number(run); i++) {
      assert.equal(grid[Number(y)][Number(x) + i], false, `module ${Number(x) + i},${y} drawn twice`)
      grid[Number(y)][Number(x) + i] = true
    }
  }
  return grid
}

test('the path draws every dark module of the code, once', () => {
  for (const link of ['https://example.org/#/pay?amount=2&ref=INV-2026-0009', 'https://example.org/#/pay?amount=12.345678&ref=SUPPLIER%2F2026%2F12%2F0042&to=base']) {
    const { size, d } = qrShape(link)
    const { data } = encode(link, { ecc: 'M', border: 0 })
    assert.equal(size, data.length)
    assert.deepEqual(drawn(d, size), data)
    // The three finder patterns: a row of seven dark modules at the top left and right.
    assert.ok(d.startsWith('M0 0h7v1h-7z'))
    assert.ok(d.includes(`M${size - 7} 0h7v1h-7z`))
  }
})

test('a longer link makes a bigger code, not a denser one', () => {
  assert.ok(qrShape('x'.repeat(200)).size > qrShape('x'.repeat(20)).size)
})
