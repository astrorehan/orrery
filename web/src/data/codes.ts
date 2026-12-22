// Law codes, read from the hub's own source (contracts/hub/src/errors.rs) at
// build time, so the site explains exactly the codes the contract returns.

export interface LawCode {
  code: number
  /** The contract's name for it, as the docs list it. */
  name: string
  /** The same in the words of the pages. */
  say: string
  meaning: string
  law: string
}

const SAY: Record<number, string> = {
  101: 'Not one of its networks',
  102: 'It is already there',
  103: 'No room for another network',
  104: 'Already added',
  105: 'No such payout',
  106: 'Not due yet',
  107: 'Cannot be paid there',
  108: 'Only Stellar trades with it',
  109: 'Too little notice',
  110: 'There is no guardian',
  111: 'Nothing to apply',
  112: 'Too early',
  201: 'Unknown sender',
  202: 'Unreadable message',
  203: 'No such transfer',
  204: 'Not late yet',
  205: 'Meant for someone else',
  206: 'It came up short',
  301: 'That would not help',
  401: 'Too small',
  402: 'It would leave too little',
  403: 'Today’s fees are spent',
  404: 'The plan is full',
  405: 'Not an amount',
  406: 'Part is still on its way',
  407: 'Too slow for a payout ahead',
  408: 'Transfers are paused',
  409: 'Too much on that route',
  410: 'Too many on their way',
  411: 'The owner stopped transfers',
  412: 'Not enough on Stellar yet',
  413: 'Asked a moment ago',
  414: 'Closed to new money',
  601: 'Not opened by this desk',
  602: 'That text is too long',
  603: 'It needs a name',
  604: 'Not an amount',
  605: 'Not a plan it can take',
  606: 'Unreadable message',
}

export const LAWS: Record<number, string> = {
  1: 'Perimeter',
  2: 'Conservation',
  3: 'Convergence',
  4: 'Capacity',
  5: 'Mandate',
  6: 'Desk',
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
      out.push({ code, name: entry[1], say: SAY[code] ?? entry[1], meaning: [doc.join(' ').trim(), ALSO[code]].filter(Boolean).join(' '), law: LAWS[Math.floor(code / 100)] ?? 'Other' })
    }
    if (!line.startsWith('#[')) doc = []
  }
  return out.sort((a, b) => a.code - b.code)
}
