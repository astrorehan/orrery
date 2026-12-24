// A treasury's plan against its pot: what is promised, whether the money is
// there for it, and where each payout stands. Pure, so web/test/payouts.test.ts
// checks it without a network.

import { plainAmount } from './format.ts'
import { big, counted, payeeFrom, type ChainEvent, type HubState, type Obligation, type Payee } from './model.ts'
import type { Native } from './xdr.ts'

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
  /** The part of `promised` that Circle may take for delivery on other networks, at most. */
  fees: bigint
  /** What the pot lacks for all of it. */
  short: bigint
  /** The first instalment the pot does not cover, when it runs out before the end. */
  runsOut?: { o: Obligation; due: number }
  lines: PlanLine[]
}

const needOf = (o: Obligation) => o.amount + o.max_fee
const instalments = (o: Obligation) => BigInt(Math.max(1, o.left))

/** Instalments looked at to find when the money runs out; past that, the answer is years away. */
const LOOK_AHEAD = 5000

/** Pays instalments in the order they fall due until the pot does not cover one. */
function runsOut(pot: bigint, obligations: Obligation[]): Plan['runsOut'] {
  const open = obligations.map(o => ({ o, due: o.due, need: needOf(o), every: o.every, left: Math.max(1, o.left) }))
  for (let i = 0; i < LOOK_AHEAD && open.length; i++) {
    const next = open.reduce((a, b) => (b.due < a.due ? b : a))
    if (pot < next.need) return { o: next.o, due: Number(next.due) }
    pot -= next.need
    next.due += next.every
    if (--next.left === 0) open.splice(open.indexOf(next), 1)
  }
  return undefined
}

export function planOf(st: HubState, now = Number(st.now)): Plan {
  const pot = counted(st)
  const promised = st.obligations.reduce((sum, o) => sum + needOf(o) * instalments(o), 0n)
  const fees = st.obligations.reduce((sum, o) => sum + o.max_fee * instalments(o), 0n)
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
  return { pot, promised, fees, short, runsOut: short ? runsOut(pot, st.obligations) : undefined, lines }
}

/** Seconds a helper gets to start a transfer home, on top of what the transfer takes. */
const START = 600

/**
 * Seconds until `need` can leave from Stellar, when part of it is on another
 * network and has to come home first. 0 when it is all there, or when even
 * the whole pot does not cover it.
 */
export function comesHomeIn(st: HubState, need: bigint): number {
  if (st.vault_balance - st.tips_owed >= need || counted(st) < need) return 0
  return START + Math.max(0, ...st.pockets.filter(p => p.kind.tag === 'Spoke' && p.e > 0n).map(p => Number(p.band.sla_secs)))
}

/**
 * What has come in so far, at least: what was given by name, or the pot and
 * what is known to have been paid from it, when more came without a name.
 */
export const collected = (pot: bigint, givers: { total: bigint }[], others: bigint, paid = 0n) => {
  const named = givers.reduce((sum, g) => sum + g.total, others)
  return named > pot + paid ? named : pot + paid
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

/** A list as it was read. */
export interface PastedList {
  /** Nobody when the text is no such list. */
  entries: Entry[]
  /** What the list itself says it adds up to. */
  total?: string
  /** Lines that may have been meant as a payout, and were not taken for one. */
  left: string[]
}

/** An address on any network but Stellar. */
export const EVM = /^0x[0-9a-fA-F]{40}$/
/** Something meant as an address, and its network after an @, as in a plan file. */
const ADDRESS = /(?<![\w.])([GC][A-Z2-7]{20,}|0x[0-9a-fA-F]{10,})(?:@(\w+))?(?!\w)/
/** A number of its own, not one in "1st", a date or a time. */
const NUMBER = /(?<![\w.:/-])\$?\d+(?:[.,]\d+)*(?![\w%:/-]|[.,]\d)/g
const TOTAL = /^(?:(?:sub|grand )?total|sum|jumlah)\b/i

/**
 * People copied from a spreadsheet or a chat, one to a line: the address, the
 * amount (the last number) and one of `networks` are found wherever they
 * stand, and what is left is the label. A line without an address is somebody
 * whose address is missing, so it stays; only a title, the names of the
 * columns and the total are not people.
 */
export function parseList(text: string, networks: string[] = []): PastedList {
  const entries: Entry[] = []
  const left: string[] = []
  let total: string | undefined
  /** Above the first address: lines with an amount in a column of its own. */
  let early: { line: string; entry: Entry }[] = []
  for (const line of text.split(/\r?\n/)) {
    const at = ADDRESS.exec(line)
    const rest = at ? line.replace(at[0], '\t') : line
    const number = [...rest.matchAll(NUMBER)].at(-1)
    const [before, after] = number ? [rest.slice(0, number.index), rest.slice(number.index + number[0].length)] : [rest, '']
    const words = `${before}\t${after}`.split(/[\t;,"]+/).map(word => word.replace(/^[\s•*–—-]+|[\s:–—-]+$/g, '')).filter(word => word && !/^USDC$/i.test(word))
    const network = at?.[2] ?? words.find(word => networks.some(n => n.toLowerCase() === word.toLowerCase()))
    const entry: Entry = { label: words.filter(word => word !== network).join(' '), to: at?.[1] ?? '', amount: number ? sure(rest, number) : '' }
    if (network) entry.on = network
    if (at) {
      entries.push(...early.map(e => e.entry), entry)
      early = []
    } else if (number && TOTAL.test(entry.label)) total = entry.amount || undefined
    else if (number && entries.length) entries.push(entry)
    else if (number && entry.label && /(?:^|[\t;,])\s*"?$/.test(before) && /^"?\s*(?:USDC\s*)?(?:[\t;,]|$)/i.test(after)) early.push({ line, entry })
    else if (number || (words.length && entries.length)) left.push(line)
    else if (words.length > 1) {
      // The names of the columns: what stands above them is about the list, not in it.
      left.push(...early.map(e => e.line))
      early = []
    }
  }
  if (!entries.length) entries.push(...early.map(e => e.entry))
  const list = entries.length > 1 || entries.some(e => e.amount || e.label || e.on)
  return { entries: list ? entries : [], total, left: left.map(line => line.trim().replace(/[\t;]+/g, ' ')) }
}

/** What the pot spent on bringing a payout to another network. */
export const feeOf = (e: ChainEvent) => (e.data.payee as Native[])[0] === 'Cctp' ? big(e.data.max_fee) : 0n

/** A payout from first to last, as far back as the events at hand go. */
export interface Story {
  id: string
  payee: Payee
  amount: bigint
  /** While it is on the plan. */
  line?: PlanLine
  approved?: ChainEvent
  /** Its instalments so far. */
  paid: ChainEvent[]
  /** The owner cancelled what was left of it, or the guardian stopped it. */
  dropped?: ChainEvent
}

const CHAPTERS = ['obligation', 'paid', 'cancelled', 'vetoed']

/** The payouts that `which` picks by their number, the newest first, from the plan and from what happened. */
export function storiesOf(lines: PlanLine[], events: ChainEvent[], which: (id: string) => boolean): Story[] {
  const found = new Map<string, Story>()
  for (const line of lines) {
    const id = String(line.o.id)
    if (which(id)) found.set(id, { id, payee: line.o.payee, amount: line.o.amount, line, paid: [] })
  }
  for (const e of events) {
    const id = String(e.topics[0])
    if (!CHAPTERS.includes(e.name) || !which(id)) continue
    const story = found.get(id) ?? (e.data.payee ? { id, payee: payeeFrom(e.data.payee as Native[]), amount: big(e.data.amount), paid: [] } : undefined)
    if (!story) continue // Cancelled, and approved before the events at hand.
    if (e.name === 'obligation') story.approved = e
    else if (e.name === 'paid') story.paid.push(e)
    else story.dropped = e
    found.set(id, story)
  }
  return [...found.values()].sort((a, b) => Number(BigInt(b.id) - BigInt(a.id)))
}

/** The number of the newest payout, 0 for none. They count up, so whoever is asked for an address now will be paid by a higher one. */
export const newest = (open: Obligation[], events: ChainEvent[]) =>
  [...open.map(o => o.id), ...events.flatMap(e => (CHAPTERS.includes(e.name) ? [big(e.topics[0])] : []))].reduce((a, b) => (b > a ? b : a), 0n)

/** Every payout by a name that is on the plan or was paid; only those numbered above `after`. */
export const payoutsNamed = (name: string, labels: Record<string, string>, lines: PlanLine[], events: ChainEvent[], after = 0n): Story[] =>
  storiesOf(lines, events, id => BigInt(id) > after && same(labels[id] ?? '') === same(name)).filter(p => p.line || p.paid.length)

/** The address somebody was asked for, on the line they send back: what it is for, then where the money goes. */
export const answer = (label: string, to: string, on?: string) => `${label} ${to}${on ? `@${on}` : ''}`.trim()
const ANSWER = new RegExp(`^(.+?)\\s*${ADDRESS.source}$`)
const same = (label: string) => label.replace(/[\s:–—-]+$/, '').trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * Which rows of a plan those lines are for, when they are all a text holds.
 * A line goes to the row by its name that has no address yet or, when there
 * is only one by that name, to that one: somebody changed their mind.
 */
export function answers(text: string, rows: { label: string; to: string }[]): { at: number; to: string; on?: string }[] | undefined {
  const found: { at: number; to: string; on?: string }[] = []
  for (const line of text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)) {
    const [, label, to, on] = ANSWER.exec(line) ?? []
    const named = label ? rows.flatMap((r, at) => (same(r.label) === same(label) && !found.some(f => f.at === at) ? [at] : [])) : []
    const at = named.find(at => !rows[at].to.trim()) ?? (named.length === 1 ? named[0] : undefined)
    if (at === undefined) return undefined
    found.push({ at, to, on })
  }
  return found.length ? found : undefined
}

/** The amount a line gives, when it can be read in only one way: `1.000` is one to some and a thousand to others, and `1,500` may be two columns. */
function sure(line: string, { 0: number, index }: RegExpExecArray): string {
  const columns = /,"?\t|\t"?,(?!\s)/.test(line) && line[index - 1] !== '"'
  if (/^\$?[1-9]\d{0,2}\.\d{3}$/.test(number) || (columns && /,[1-9]/.test(number))) return ''
  return plainAmount(number) ?? ''
}
