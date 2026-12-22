// A treasury's plan against its pot: what is promised, whether the money is
// there for it, and where each payout stands. Pure, so web/test/payouts.test.ts
// checks it without a network.

import { plainAmount } from './format.ts'
import { counted, type HubState, type Obligation } from './model.ts'

export type Status =
  /** Not due yet, and the pot covers it. */
  | 'scheduled'
  /** Due and covered: anyone can send it. */
  | 'ready'
  /** Due and covered, but part of the money is still on another network. */
  | 'gathering'
  /** The pot does not cover it yet. */
  | 'short'

export interface PlanLine {
  o: Obligation
  /** The amount and the most its fees can be. */
  need: bigint
  status: Status
  /** What the pot lacks for it, after the payouts before it. */
  missing: bigint
}

export interface Plan {
  /** All the treasury counts, on every network it uses. */
  pot: bigint
  /** Every open payout with its fees, every instalment of the repeating ones. */
  promised: bigint
  /** What the pot lacks for all of it. */
  short: bigint
  /** The due time of the first instalment the pot does not cover, when it runs out before the end. */
  runsOut?: number
  lines: PlanLine[]
}

const needOf = (o: Obligation) => o.amount + o.max_fee
const instalments = (o: Obligation) => BigInt(Math.max(1, o.left))

/** Instalments looked at to find when the money runs out; past that, the answer is years away. */
const LOOK_AHEAD = 5000

/** Pays instalments in the order they fall due until the pot does not cover one. */
function runsOut(pot: bigint, obligations: Obligation[]): number | undefined {
  const open = obligations.map(o => ({ due: o.due, need: needOf(o), every: o.every, left: Math.max(1, o.left) }))
  for (let i = 0; i < LOOK_AHEAD && open.length; i++) {
    const next = open.reduce((a, b) => (b.due < a.due ? b : a))
    if (pot < next.need) return Number(next.due)
    pot -= next.need
    next.due += next.every
    if (--next.left === 0) open.splice(open.indexOf(next), 1)
  }
  return undefined
}

export function planOf(st: HubState, now = Number(st.now)): Plan {
  const pot = counted(st)
  const promised = st.obligations.reduce((sum, o) => sum + needOf(o) * instalments(o), 0n)
  const short = promised > pot ? promised - pot : 0n
  // Both run down as earlier payouts take their share; one that is short takes nothing.
  let left = pot
  let landed = st.vault_balance - st.tips_owed
  const lines = [...st.obligations].sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0)).map((o): PlanLine => {
    const need = needOf(o)
    if (left < need) return { o, need, status: 'short', missing: need - left }
    left -= need
    if (Number(o.due) > now) return { o, need, status: 'scheduled', missing: 0n }
    if (landed < need) return { o, need, status: 'gathering', missing: 0n }
    landed -= need
    return { o, need, status: 'ready', missing: 0n }
  })
  return { pot, promised, short, runsOut: short ? runsOut(pot, st.obligations) : undefined, lines }
}

/** What has come in so far, at least: named contributions, or the pot when more of it came without a name. */
export const collected = (pot: bigint, givers: { total: bigint }[], others: bigint) => {
  const named = givers.reduce((sum, g) => sum + g.total, others)
  return named > pot ? named : pot
}

export type Role = 'owner' | 'guardian' | 'guest'

/** What a visitor may do here, from the accounts their browser can sign with. */
export function roleOf(st: HubState | undefined, holds: (address: string) => boolean): Role {
  if (st && holds(st.owner)) return 'owner'
  return st?.guardian && holds(st.guardian) ? 'guardian' : 'guest'
}

/** Batches one transaction can carry: `share` says how much of one each item takes. */
export function batches<T>(items: T[], share: (item: T) => number): T[][] {
  const out: T[][] = []
  let room = 0
  for (const item of items) {
    const needs = share(item)
    if (!out.length || needs > room + 1e-9) {
      out.push([])
      room = 1
    }
    out[out.length - 1].push(item)
    room -= needs
  }
  return out
}

/** A line of a list of people to pay, as typed or pasted. */
export interface Entry {
  label: string
  /** What is meant as an address, right or wrong. Empty when the line has none. */
  to: string
  /** Empty when the line has none, or one that can be read in two ways. */
  amount: string
  /** The network it names, as it was written. */
  on?: string
}

/** Something meant as an address, and its network after an @, as in a plan file. */
const ADDRESS = /(?<![\w.])([GC][A-Z2-7]{20,}|0x[0-9a-fA-F]{10,})(?:@(\w+))?(?!\w)/
/** A number of its own, not one in "1st", a date or a time. */
const NUMBER = /(?<![\w.:/-])\$?\d+(?:[.,]\d+)*(?![\w%:/-]|[.,]\d)/g

/**
 * People copied from a spreadsheet or a chat, one to a line: the address, the
 * amount (the last number) and one of `networks` are found wherever they
 * stand, and what is left is the label. Nothing when the text is not such a
 * list.
 */
export function parseList(text: string, networks: string[] = []): Entry[] {
  const entries: Entry[] = []
  for (const line of text.split(/\r?\n/)) {
    const at = ADDRESS.exec(line)
    const rest = at ? line.replace(at[0], '\t') : line
    const number = [...rest.matchAll(NUMBER)].at(-1)
    const words = (number ? rest.slice(0, number.index) + '\t' + rest.slice(number.index + number[0].length) : rest)
      .split(/[\t;,"]+/).map(word => word.replace(/^[\s•*–—-]+|[\s:–—-]+$/g, '')).filter(word => word && !/^USDC$/i.test(word))
    const network = at?.[2] ?? words.find(word => networks.some(n => n.toLowerCase() === word.toLowerCase()))
    const entry: Entry = { label: words.filter(word => word !== network).join(' '), to: at?.[1] ?? '', amount: number ? sure(rest, number) : '' }
    if (network) entry.on = network
    // Above the first address are titles, and a sum may stand below the last. Any other line without one is somebody whose address is missing.
    if (at || (entries.length && number && !/^(?:sub|grand )?total\b/i.test(entry.label))) entries.push(entry)
  }
  return entries.length > 1 || entries.some(e => e.amount || e.label || e.on) ? entries : []
}

/** The amount a line gives, when it can be read in only one way: `1.000` is one to some and a thousand to others, and `1,500` may be two columns. */
function sure(line: string, { 0: number, index }: RegExpExecArray): string {
  const columns = /,"?\t|\t"?,(?!\s)/.test(line) && line[index - 1] !== '"'
  if (/^\$?[1-9]\d{0,2}\.\d{3}$/.test(number) || (columns && /,[1-9]/.test(number))) return ''
  return plainAmount(number) ?? ''
}
