// Law codes, read from the hub's own source (contracts/hub/src/errors.rs) at
// build time, so the site explains exactly the codes the contract returns.

export interface LawCode {
  code: number
  name: string
  meaning: string
  law: string
}

export const LAWS: Record<number, string> = {
  1: 'Perimeter',
  2: 'Conservation',
  3: 'Convergence',
  4: 'Capacity',
  5: 'Mandate',
}

/** Error codes of Circle's MessageTransmitter on Stellar (from its contract spec), as ts/challenge.ts names them. */
export const CIRCLE_CODES: Record<number, string> = {
  6000: 'InvalidAttestationLength',
  6001: 'InvalidSignatureOrder',
  6002: 'SignerNotAttester',
  6003: 'SignatureRecoveryFailed',
  6904: 'InvalidMessageFormat',
  6906: 'InvalidDestinationCaller',
  6908: 'NonceAlreadyUsed',
}

/**
 * What a doc comment in errors.rs leaves out. The comments are part of the
 * deployed wasm (its contract spec), so they stay as they were built.
 */
const ALSO: Record<number, string> = {
  413: 'Or a checkpoint was written less than 15 minutes ago.',
}

/** `/// doc` lines followed by `Name = 123,` inside the Error enum. */
export function parseCodes(source: string): LawCode[] {
  const out: LawCode[] = []
  let doc: string[] = []
  for (const raw of source.split('\n')) {
    const line = raw.trim()
    const comment = /^\/\/\/\s?(.*)$/.exec(line)
    if (comment) {
      doc.push(comment[1])
      continue
    }
    const entry = /^([A-Z][A-Za-z0-9]*)\s*=\s*(\d+),?$/.exec(line)
    if (entry) {
      const code = Number(entry[2])
      out.push({ code, name: entry[1], meaning: [doc.join(' ').trim(), ALSO[code]].filter(Boolean).join(' '), law: LAWS[Math.floor(code / 100)] ?? 'Other' })
    }
    if (!line.startsWith('#[')) doc = []
  }
  return out.sort((a, b) => a.code - b.code)
}
