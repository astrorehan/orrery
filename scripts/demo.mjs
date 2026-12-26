// A read-only check from a clean clone. Node's built-ins and the same XDR
// decoder as the site are enough. Do not load a signer or a network client.
import { isDeepStrictEqual } from 'node:util'
import { readReplay } from '../web/src/data/agentReplay.ts'
import { usdcExact as amount } from '../web/src/data/format.ts'
import recording from '../web/src/data/comet-club-v5.json' with { type: 'json' }
import { selectRecord } from './record-agents.mjs'

const tx = (label, hash) => {
  const explorer = hash.startsWith('0x') ? 'https://sepolia.basescan.org' : 'https://stellar.expert/explorer/testnet'
  console.log('  %s  %s/tx/%s', label, explorer, hash)
}

function demo() {
  const replay = readReplay(recording)
  for (const [step, result] of Object.entries(replay)) {
    if (!result.data) throw Error(step + ' — ' + result.error)
  }
  const { payment: { data: p }, transfer: { data: t }, challenge: { data: c }, reserve: { data: r } } = replay
  if (!p.receipt || t.after === undefined || !c.claim) throw Error('A receipt or reward claim is missing.')
  if (p.sender !== t.actor) throw Error('The first payment source does not match Pilot.')
  if (!isDeepStrictEqual(recording, selectRecord())) throw Error('The recording differs from deployments.json or the v5 event archive.')

  console.log('Comet Club · Stellar testnet · %s · hub v%d', p.approval.closedAt.slice(0, 10), recording.version)
  console.log(recording.hub)
  console.log('\n1. The owner approved %d payments of %s USDC to a workshop speaker, every %d days.', p.count, amount(p.amount), p.days)
  console.log('  Pilot sent the first payment. The saved Base Sepolia receipt reports arrival after %d s.', p.receipt.seconds)
  console.log('  Pilot account: %s', t.actor)
  tx('Approved', p.approval.txHash)
  tx('Sent', p.sent.txHash)
  tx('Base receipt', p.receipt.tx)
  console.log('\n2. Pilot moved %s USDC from Stellar to Arc. Confirmation took %d s.', amount(t.amount), t.seconds)
  console.log('  Arc held %s USDC, below its %s minimum target. It reached %s. Reward earned: %s USDC.',
    amount(t.balance), amount(t.lower), amount(t.after), amount(t.reward))
  tx('Before', t.before.txHash)
  tx('Moved', t.moved.txHash)
  tx('Confirmed', t.landed.txHash)
  console.log('\n3. The test account could not choose its own destination (101).')
  console.log('  The run records %d failed attempts. %d have hashes. %d stopped before submission.',
    c.attempts, c.submitted, c.attempts - c.submitted)
  console.log('  The same account moved %s USDC to Base and claimed %s USDC.', amount(c.amount), amount(c.reward))
  tx('Refused', c.refused.txHash)
  tx('Moved', c.moved.txHash)
  tx('On Base', c.spokeTx)
  tx('Confirmed', c.landed.txHash)
  tx('Claimed', c.claim.txHash)
  console.log('\nSeparate reserve example. A helper returned %s USDC from a simulated yield account.', amount(r.move.amount))
  tx('Returned', r.move.moved.txHash)
  console.log('\nLocal records match. No RPC calls or signing. Run npm test after npm ci to check Pilot’s two payout signatures.')
  console.log('This check does not query live balances or independently verify external receipts.')
}

try {
  demo()
} catch (error) {
  console.error('Demo check failed.', error.message)
  process.exitCode = 1
}
