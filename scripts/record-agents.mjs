// Select only public evidence from the 22 December runs. A new deployment
// or a new challenge must never silently change the story in the browser.
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { event } from '../web/src/data/events.ts'
import { REPLAY_HUB as hub } from '../web/src/data/route.ts'

const load = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'))
const version = 5

export function selectRecord() {
  const deployed = load('deployments.json')
  const source = [...deployed.history, deployed][version - 1]
  const archive = load('web/public/archive/' + hub + '.json')
  if (source?.hub.contractId !== hub || archive.hub !== hub) throw Error('Missing Comet Club v5 records')
  const { supplier, challenge, venue } = source.evidence
  const { chainId, usdc, domain } = load('chains/base.json')
  const { id, amount, count, every, payee, approveTx, delivered } = supplier
  const { attacker, results, moveTx, landed, tipClaim, spokeTx } = challenge

  // Keep the original XDR. Select a single payout from the batch and a
  // single transfer from each account. Sort by the ledger event cursor.
  const rows = archive.events.map(raw => ({ raw, e: event(raw) }))
  const select = keep => rows.filter(({ e }) => keep(e)).map(row => row.raw).sort((a, b) => a.id.localeCompare(b.id))
  return {
    network: deployed.network, version, hub,
    payment: {
      id, amount, count, every, payee, sender: deployed.agents.pilot, approveTx, delivered, base: { chainId, usdc, domain },
      events: select(e => (e.txHash === approveTx && (
        (e.name === 'obligation' && String(e.topics[0]) === id) ||
        (e.name === 'labelled' && String(e.topics[1]) === id)
      )) || (e.txHash === delivered.paidTx && e.name === 'paid' && String(e.topics[0]) === id)),
    },
    transfer: {
      pilot: deployed.agents.pilot,
      events: select(e => (e.name === 'checkpoint' && e.ledger === 6382916) ||
        (e.name === 'moved' && e.data.id === 7n) || (e.name === 'landed' && e.topics[0] === 7n) ||
        (e.name === 'receipt' && e.data.id === 7n)),
    },
    challenge: {
      attacker, moveTx, landed, tipClaim, spokeTx,
      attempts: results.map(({ ok, tx }) => ({ ok, tx: tx ?? null })),
      events: select(e => (e.txHash === results[0].tx && e.name === 'rejected') ||
        (e.txHash === moveTx && e.name === 'moved') ||
        (e.txHash === landed && e.name === 'landed') || (e.txHash === tipClaim && e.name === 'tip_claimed')),
    },
    reserve: {
      obligation: venue.obligation, move: venue.move, payee: venue.payee,
      events: select(e => (e.txHash === venue.obligation.approveTx && e.name === 'obligation') ||
        (e.txHash === venue.move.tx && ['moved', 'landed'].includes(e.name)) ||
        (e.txHash === venue.obligation.payTx && e.name === 'paid')),
    },
  }
}

// Explicit regeneration only. The reviewer command imports the selector.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const file = new URL('../web/src/data/comet-club-v5.json', import.meta.url)
  writeFileSync(file, JSON.stringify(selectRecord(), null, 2) + '\n')
}
