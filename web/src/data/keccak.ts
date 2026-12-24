// Keccak-256, the hash EVM chains use. The site needs it for one thing, the
// address a vault will have (vault.ts), so it carries these few lines instead
// of an EVM library. ts/test/vault.test.ts checks them against viem.

const MASK = (1n << 64n) - 1n
const rotl = (x: bigint, n: number) => ((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK

/** Each lane's rotation, and the round constants, as the Keccak specification generates them. */
const TURNS: number[] = Array<number>(25).fill(0)
for (let i = 0, x = 1, y = 0; i < 24; i++) {
  TURNS[x + 5 * y] = ((i + 1) * (i + 2) / 2) % 64
  ;[x, y] = [y, (2 * x + 3 * y) % 5]
}
const ROUNDS: bigint[] = []
for (let round = 0, lfsr = 1; round < 24; round++) {
  let constant = 0n
  for (let j = 0; j < 7; j++) {
    if (lfsr & 1) constant |= 1n << ((1n << BigInt(j)) - 1n)
    lfsr = lfsr & 0x80 ? ((lfsr << 1) ^ 0x171) & 0xff : lfsr << 1
  }
  ROUNDS.push(constant)
}

function permute(a: bigint[]) {
  for (const constant of ROUNDS) {
    const c = [0, 1, 2, 3, 4].map(x => a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20])
    for (let i = 0; i < 25; i++) a[i] ^= c[(i + 4) % 5] ^ rotl(c[(i + 1) % 5], 1)
    const b = Array<bigint>(25)
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(a[x + 5 * y], TURNS[x + 5 * y])
    for (let y = 0; y < 25; y += 5) for (let x = 0; x < 5; x++) a[y + x] = b[y + x] ^ (~b[y + (x + 1) % 5] & MASK & b[y + (x + 2) % 5])
    a[0] ^= constant
  }
}

/** Bytes the sponge takes in at a time. */
const RATE = 136

export function keccak256(input: Uint8Array): Uint8Array {
  const padded = new Uint8Array((Math.floor(input.length / RATE) + 1) * RATE)
  padded.set(input)
  padded[input.length] ^= 0x01
  padded[padded.length - 1] ^= 0x80
  const lanes = new DataView(padded.buffer)
  const state = Array<bigint>(25).fill(0n)
  for (let block = 0; block < padded.length; block += RATE) {
    for (let i = 0; i < RATE / 8; i++) state[i] ^= lanes.getBigUint64(block + i * 8, true)
    permute(state)
  }
  const out = new DataView(new ArrayBuffer(32))
  for (let i = 0; i < 4; i++) out.setBigUint64(i * 8, state[i], true)
  return new Uint8Array(out.buffer)
}
