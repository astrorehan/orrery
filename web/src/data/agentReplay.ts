// Read the same public testnet events in the replay and in npm run demo.
// Each example stands alone. Evidence of a later step cannot fill a gap.
import type recording from './comet-club-v5.json'
import { cursorLedger, event, type RawEvent } from './events.ts'
import { payeeFrom, type ChainEvent } from './model.ts'
import { REPLAY_HUB } from './route.ts'
import { deliveryOf } from './cctp.ts'
import speaker from '../../../demo/speaker-delivery.json' with { type: 'json' }
import { isStrkey, type Native } from './xdr.ts'

export type Recording = typeof recording
const hash = /^[0-9a-f]{64}$/
const evmHash = /^0x[0-9a-f]{64}$/

function check(ok: unknown, field: string): asserts ok {
  if (!ok) throw Error('Check the recorded ' + field + '.')
}

/** Convert a decimal amount without rounding across the two networks. */
function units(value: string, places = 7) {
  const [whole, fraction = ''] = value.split('.')
  check(/^\d+(\.\d+)?$/.test(value) && fraction.length <= places, 'amount')
  return BigInt(whole + fraction.padEnd(places, '0'))
}

function events(rows: RawEvent[]) {
  const entries = new Map<string, ChainEvent>()
  const ids = new Set<string>()
  for (const raw of rows) {
    const e = event(raw)
    check(hash.test(e.txHash) && cursorLedger(e.id) === e.ledger && Number.isFinite(Date.parse(e.closedAt)), 'ledger entry')
    check(!ids.has(e.id) && !entries.has(e.name), 'event count')
    ids.add(e.id)
    entries.set(e.name, e)
  }
  return {
    get: (name: string) => entries.get(name),
    need(name: string) {
      const e = entries.get(name)
      check(e, name + ' event')
      return e
    },
  }
}

const unix = (e: ChainEvent) => Date.parse(e.closedAt) / 1000

function elapsed(first: ChainEvent, last: ChainEvent) {
  check(first.ledger <= last.ledger && first.id < last.id && unix(first) <= unix(last), 'ledger order')
  return unix(last) - unix(first)
}

function recipient(e: ChainEvent) {
  const p = e.data.payee
  check(Array.isArray(p) && (p[0] === 'Stellar' || p[0] === 'Cctp'), 'recipient')
  return payeeFrom(p)
}

function payment({ events: rows, id, payee, sender, approveTx, amount, count, every, delivered, base }: Recording['payment'], evidence: typeof speaker) {
  const { need, get } = events(rows)
  const approval = need('obligation')
  const label = need('labelled')
  const address = recipient(approval)
  const sum = units(amount)
  const period = BigInt(every)
  check(approval.txHash === approveTx && label.txHash === approveTx && label.topics[0] === REPLAY_HUB &&
    label.ledger === approval.ledger && label.closedAt === approval.closedAt &&
    approval.topics[0] === BigInt(id) && label.topics[1] === BigInt(id) && label.data.label === 'Workshop speaker', 'speaker payout')
  check(address.tag === 'Cctp' && address.domain === base.domain && /^0x[0-9a-fA-F]{40} on base$/.test(payee) &&
    address.address === '0x' + payee.split(' ')[0].toLowerCase().slice(2).padStart(64, '0'), 'Base recipient')
  check(sum > 0n && approval.data.amount === sum && approval.data.left === count && count > 1 &&
    approval.data.every === period && period > 0n && period % 86400n === 0n, 'payment schedule')
  const sent = get('paid')
  if (sent) {
    const to = recipient(sent)
    elapsed(approval, sent)
    check(sent.txHash === evidence.payment && isStrkey(sender, 'G') && sender === evidence.sender &&
      (!delivered || sent.txHash === delivered.paidTx) && sent.topics[0] === approval.topics[0] &&
      sent.data.amount === sum && sent.data.left === count - 1 && sent.data.due === approval.data.due &&
      typeof sent.data.due === 'bigint' && unix(sent) >= sent.data.due &&
      to.tag === 'Cctp' && to.domain === address.domain && to.address === address.address, 'first payment')
  }
  // The Stellar event proves the send. Delivery on Base is a separate observation.
  const receipt = sent && delivered?.tx ? delivered : undefined
  if (sent && receipt) {
    const fee = sent.data.max_fee
    check(typeof fee === 'bigint' && fee === approval.data.max_fee && (sum + fee) % 10n === 0n, 'delivery fee')
    const mint = deliveryOf(evidence.messages, address, (sum + fee) / 10n)
    check(evidence.messages.length === 1 && evidence.messages[0].status === 'complete' &&
      evmHash.test(receipt.tx) && mint?.tx === receipt.tx && mint.amount6 === units(receipt.received, 6) &&
      mint.amount6 * 10n === sum && receipt.instalments === 1, 'Circle receipt')
    // A mint is an ERC-20 Transfer from zero. The same transaction also
    // has a fee transfer to a different recipient.
    const log = evidence.base
    check(log.status === '0x1' && log.chainId === base.chainId && log.address.toLowerCase() === base.usdc.toLowerCase() &&
      evmHash.test(log.blockHash) && evmHash.test(log.data) && log.topics.length === 3 && evmHash.test(log.topics[1]) &&
      log.transactionHash === mint.tx && log.topics[0] === '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef' &&
      BigInt(log.topics[1]) === 0n && log.topics[2] === address.address && BigInt(log.data) === mint.amount6 &&
      Number(log.timestamp) - unix(sent) === receipt.seconds && receipt.seconds >= 0, 'Base mint')
  }
  return { id, approval, amount: sum, count, days: Number(period / 86400n), sent, sender, receipt }
}

function movement(moved: ChainEvent, landed: ChainEvent | undefined, actor: string, id: bigint, from: string, to: string) {
  const { amount, gain, fee, credit, deadline, tip } = moved.data
  check(isStrkey(actor, 'G') && moved.topics[0] === actor && moved.data.id === id &&
    moved.data.from === from && moved.data.to === to, 'helper or route')
  check(typeof amount === 'bigint' && typeof credit === 'bigint' && credit > 0n &&
    typeof fee === 'bigint' && fee >= 0n && amount === credit + fee &&
    typeof gain === 'bigint' && gain > 0n && typeof tip === 'bigint' && tip > 0n, 'transfer amounts')
  if (landed) {
    check(landed.topics[0] === id && landed.data.pocket === to && landed.data.on_time === true &&
      typeof deadline === 'bigint' && unix(landed) <= deadline && landed.data.tip === tip, 'arrival')
  }
  return { moved, amount, actor, landed, reward: landed ? tip : undefined, seconds: landed && elapsed(moved, landed) }
}

function transfer({ pilot, events: rows }: Recording['transfer']) {
  const { need, get } = events(rows)
  const before = need('checkpoint')
  const move = movement(need('moved'), get('landed'), pilot, 7n, 'vault', 'arc')
  const balances = before.data.pockets
  check(Array.isArray(balances), 'balances')
  const snapshot = balances as Record<string, Native>[]
  const arc = snapshot.find(b => b.pocket === 'arc')
  const vault = snapshot.find(b => b.pocket === 'vault')
  check(vault && typeof vault.e === 'bigint' && typeof vault.hi === 'bigint' && vault.hi >= 0n &&
    vault.e - move.amount >= vault.hi, 'Stellar surplus')
  check(arc && typeof arc.e === 'bigint' && typeof arc.lo === 'bigint' && typeof arc.hi === 'bigint' &&
    arc.e < arc.lo && arc.hi >= arc.lo && before.ledger + 1 === move.moved.ledger, 'Arc target')
  elapsed(before, move.moved)
  const receipt = move.landed && get('receipt')
  const after = receipt?.data.bal
  if (receipt) {
    check(receipt.txHash === move.landed?.txHash && receipt.ledger === move.landed.ledger &&
      receipt.closedAt === move.landed.closedAt && receipt.data.id === 7n && receipt.topics[0] === 'arc' &&
      receipt.data.fresh === true && typeof after === 'bigint' && after === arc.e + move.amount &&
      after >= arc.lo && after <= arc.hi, 'Arc receipt')
  }
  return {
    ...move, before, balance: arc.e, lower: arc.lo, upper: arc.hi, after: typeof after === 'bigint' ? after : undefined,
    stellar: vault.e, maximum: vault.hi,
  }
}

function challenge(run: Recording['challenge']) {
  const { need, get } = events(run.events)
  const refused = need('rejected')
  const move = movement(need('moved'), get('landed'), run.attacker, 20n, 'vault', 'base')
  const submitted = run.attempts.filter(a => a.tx !== null)
  check(run.attempts.length === 19 && submitted.length === 14 && run.attempts.every(a => a.ok && (a.tx === null || hash.test(a.tx))) &&
    new Set(submitted.map(a => a.tx)).size === submitted.length, 'challenge attempts')
  const requested = refused.data.amount
  check(refused.txHash === run.attempts[0]?.tx && refused.topics[0] === run.attacker &&
    refused.topics[1] === 101 && refused.data.from === 'vault' && refused.data.to === 'attacker' &&
    typeof requested === 'bigint' && requested > 0n, 'refusal')
  elapsed(refused, move.moved)
  check(move.moved.txHash === run.moveTx && evmHash.test(run.spokeTx) &&
    (!move.landed || move.landed.txHash === run.landed), 'challenge transfer')
  const claim = move.landed && get('tip_claimed')
  if (claim && move.landed) {
    elapsed(move.landed, claim)
    check(claim.txHash === run.tipClaim && claim.topics[0] === run.attacker && claim.data.amount === move.reward, 'reward claim')
  }
  return { ...move, refused, requested, claim, spokeTx: run.spokeTx, attempts: run.attempts.length, submitted: submitted.length }
}

function reserve(run: Recording['reserve']) {
  const { need } = events(run.events)
  const approval = need('obligation')
  const paid = need('paid')
  const move = movement(need('moved'), need('landed'), run.move.mover, 17n, 'yield', 'vault')
  const sum = units(run.obligation.amount)
  check(approval.txHash === run.obligation.approveTx && paid.txHash === run.obligation.payTx &&
    [approval, paid].every(e => e.topics[0] === BigInt(run.obligation.id) && e.data.amount === sum &&
      recipient(e).address === run.payee) && approval.data.due === paid.data.due &&
    typeof paid.data.due === 'bigint' && unix(paid) >= paid.data.due, 'reserve payout')
  check(move.moved.txHash === run.move.tx && move.landed?.txHash === run.move.tx &&
    move.amount === units(run.move.amount), 'reserve transfer')
  elapsed(approval, move.moved)
  elapsed(move.moved, paid)
  return { approval, paid, sum, move, delay: unix(paid) - Number(paid.data.due) }
}

export function readReplay(record: Recording, delivery = speaker) {
  function read<T>(load: () => T) {
    try {
      check(record.network === 'testnet' && record.version === 5 && record.hub === REPLAY_HUB, 'treasury')
      return { data: load() }
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Invalid recording.' }
    }
  }
  return {
    payment: read(() => payment(record.payment, delivery)),
    transfer: read(() => transfer(record.transfer)),
    challenge: read(() => challenge(record.challenge)),
    reserve: read(() => reserve(record.reserve)),
  }
}
