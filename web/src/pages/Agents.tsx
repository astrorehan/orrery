// Three independent testnet runs. This route has no live reads or signing controls.
import { useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Check, ChevronDown, Clock3, FileText, History, RotateCcw, X } from 'lucide-react'
import { Account, Tx } from '../components/Bits.tsx'
import { Icon3D, type IconName } from '../components/Icon3D.tsx'
import { World } from '../components/World.tsx'
import { readReplay } from '../data/agentReplay.ts'
import recording from '../data/comet-club-v5.json'
import { HUB, VAULT, pocketInfo } from '../data/config.ts'
import { clockUtc, usdcExact as amount } from '../data/format.ts'
import type { ChainEvent } from '../data/model.ts'
import { treasuryHref } from '../data/route.ts'
import '../styles/agents.css'

const replay = readReplay(recording)
const steps = [
  { id: 'payment', name: 'Payment', scene: Payment },
  { id: 'transfer', name: 'Pilot', scene: Transfer },
  { id: 'challenge', name: 'Challenge', scene: Challenge },
]
const live = treasuryHref(HUB.contractId, 'networks', 'transfers')
const time = (seconds: number) => seconds < 60 ? seconds + ' s' : Math.floor(seconds / 60) + ' min ' + seconds % 60 + ' s'

export function Agents({ step }: { step?: string }) {
  const index = Math.max(0, steps.findIndex(s => s.id === step))
  const Scene = steps[index].scene
  const next = steps[index + 1]
  return (
    <main id="main" className="agent-demo" tabIndex={-1}>
      <div className="demo-bar">
        <div className="demo-source">
          <Icon3D name="comet" size={52} />
          <div><b>Comet Club</b><span>Recorded on Stellar testnet · 22 Dec 2026 · Hub v{recording.version}</span></div>
        </div>
        <nav aria-label="Three separate recordings" className="demo-steps">
          {steps.map((s, i) => <a key={s.id} href={'#/agents/' + s.id} aria-current={i === index ? 'step' : undefined}>
            <span>0{i + 1}</span>{s.name}
          </a>)}
        </nav>
      </div>
      <div key={index} className="demo-scene">
        <Scene />
        <nav className="demo-controls" aria-label="Replay controls">
          {index > 0 && <a href={'#/agents/' + steps[index - 1].id}><ArrowLeft size={16} aria-hidden="true" />Back</a>}
          {next
            ? <a className="demo-next" href={'#/agents/' + next.id}>{index === 0 ? 'Next · Meet Pilot' : 'Next · Test the rules'}<ArrowRight size={18} aria-hidden="true" /></a>
            : <a className="demo-next" href="#/agents/payment"><RotateCcw size={16} aria-hidden="true" />Replay</a>}
        </nav>
      </div>
      <div className="demo-exit">
        <p><History size={16} aria-hidden="true" />Three separate runs with project test accounts.</p>
        <a className="more" href="#/agents">Agent dashboard<ArrowRight size={15} aria-hidden="true" /></a>
        {!next && <a className="more" href="#/new">Open a treasury<ArrowRight size={15} aria-hidden="true" /></a>}
      </div>
    </main>
  )
}

function Story({ title, children, icon, actor, action }: {
  title: ReactNode; children: ReactNode; icon: IconName; actor: string; action: ReactNode
}) {
  return (
    <div className="demo-story">
      <h1>{title}</h1>
      <p>{children}</p>
      <div className="demo-actor">
        <Icon3D name={icon} size={70} />
        <p><b>{actor}</b>{action}</p>
      </div>
    </div>
  )
}

function Ticket({ label, sum, destination, seconds, result, note, children }: {
  label: string; sum: bigint; destination: 'arc' | 'base' | 'outside'; seconds?: number
  result: string; note: ReactNode; children?: ReactNode
}) {
  const refused = destination === 'outside'
  return (
    <div className="demo-ticket" data-refused={refused || undefined}>
      <div className="demo-ticket-top">
        <div className="demo-label"><span>{label}</span>
          {seconds !== undefined && <span><Clock3 size={15} aria-hidden="true" />{time(seconds)}</span>}
        </div>
        <div className="demo-trip" key={destination}>
          <div className="demo-end"><World info={VAULT} /><b>Stellar</b></div>
          <div className="demo-path">
            <svg viewBox="0 0 200 68" aria-hidden="true">
              <path d="M2 58 Q100 -39 198 58" />
              <path d="m184 56 14 2-3-14" />
            </svg>
            <Icon3D name={refused ? 'stop' : 'dollar'} size={52} />
            <strong className="num">{amount(sum)} <small>USDC</small></strong>
          </div>
          <div className="demo-end">{refused ? <Icon3D name="magnet" size={114} /> : <World info={pocketInfo(destination)} />}
            <b>{refused ? 'Own address' : destination === 'arc' ? 'Arc' : 'Base Sepolia'}</b>
          </div>
        </div>
        {children}
      </div>
      <div className="demo-result" aria-live="polite">
        {refused ? <X aria-hidden="true" /> : seconds !== undefined ? <Check aria-hidden="true" /> : <Clock3 aria-hidden="true" />}
        <div><b>{result}</b><span>{note}</span></div>
      </div>
    </div>
  )
}

function Proofs({ children, links }: { children: ReactNode; links: ReactNode }) {
  return (
    <div className="demo-proofs">
      <details>
        <summary><FileText size={17} aria-hidden="true" />View transactions<ChevronDown size={15} aria-hidden="true" /></summary>
        <div className="demo-records">
          {children}
          <p>Treasury <Account address={recording.hub} /></p>
        </div>
      </details>
      <div className="demo-links">{links}</div>
    </div>
  )
}

function Entry({ row, children }: { row: ChainEvent; children: ReactNode }) {
  return <p><span>{children}<small>{clockUtc(Date.parse(row.closedAt) / 1000)}</small></span><Tx hash={row.txHash} /></p>
}

function Unavailable() {
  return <div className="demo-story"><h1>Recording unavailable</h1><p>We could not match these records. Try another example.</p></div>
}

function Payment() {
  const p = replay.payment.data
  if (!p) return <Unavailable />
  return (
    <>
      <Story title={<>One approval. <br />{p.count} payments.</>} icon="robot" actor={p.sent ? 'Pilot sent the first payment.' : 'An agent watches the schedule.'}
        action="Anyone can send a funded payment when it’s due. Pilot is an agent that does this automatically. It cannot change the payee.">
        Comet Club’s owner approved {amount(p.amount)} USDC every {p.days} days for a workshop speaker. The owner can cancel future payments.
      </Story>
      <Ticket label="Workshop speaker" sum={p.amount} destination="base" seconds={p.receipt?.seconds}
        result={p.receipt ? 'First payment received' : p.sent ? 'Sent from Stellar' : 'Approved by the owner'}
        note={p.receipt ? <>The speaker received {p.receipt.received} USDC on Base Sepolia {p.receipt.seconds} seconds after it left Stellar.</>
          : p.sent ? 'The Base receipt is missing.' : 'No send recorded.'}>
        <div className="demo-schedule">
          <div aria-hidden="true">{Array.from({ length: p.count }, (_, i) => <i key={i} data-paid={!!p.receipt && i === 0 ? '' : undefined} />)}</div>
          {p.sent ? <span>{p.count - 1} still scheduled at the time</span> : <span>{p.count} scheduled</span>}
        </div>
      </Ticket>
      <Proofs links={p.sent && <a href={treasuryHref(recording.hub) + '?payout=' + p.id + '&first'}>Open payout receipt<ArrowRight size={15} aria-hidden="true" /></a>}>
        <Entry row={p.approval}>Owner’s approval</Entry>
        {p.sent && <><p>Pilot’s account<Account address={p.sender} /></p><Entry row={p.sent}>Sent from Stellar</Entry></>}
        {p.receipt && <p>Received on Base Sepolia<Tx hash={p.receipt.tx} pocket="base" /></p>}
      </Proofs>
    </>
  )
}

function Transfer() {
  const t = replay.transfer.data
  if (!t) return <Unavailable />
  return (
    <>
      <Story title={<>Pilot tops up <br />the Arc balance.</>} icon="robot" actor="Pilot follows fixed rules."
        action="Any agent can help. Stellar checks the route, fees and timing. A transfer must bring the club closer to its targets.">
        Comet Club wanted at least {amount(t.lower)} USDC on Arc. It had {amount(t.balance)}. Pilot sent {amount(t.amount)} USDC from the club’s Stellar balance without the owner’s key.
      </Story>
      <Ticket label="Internal transfer" sum={t.amount} destination="arc" seconds={t.seconds}
        result={t.after !== undefined ? 'Arc reached its target' : t.landed ? 'Transfer confirmed' : 'Transfer sent'}
        note={t.reward !== undefined ? <>Pilot earned {amount(t.reward)} USDC. {t.after === undefined ? 'The balance record is missing.' : 'The funds stayed in the club’s treasury.'}</> : 'No confirmation recorded.'}>
        <div className="demo-balance">
          <span>Before<b>{amount(t.balance)}</b></span>
          <span>Minimum target<b>{amount(t.lower)}</b></span>
          <span>After<b>{t.after !== undefined ? amount(t.after) : '—'}</b></span>
        </div>
      </Ticket>
      <Proofs links={<a href={live}>See current transfers<ArrowRight size={15} aria-hidden="true" /></a>}>
        <p>Pilot<Account address={t.actor} /></p>
        <Entry row={t.before}>Arc target · {amount(t.lower)}–{amount(t.upper)} USDC</Entry>
        <Entry row={t.moved}>Pilot sent the transfer</Entry>
        {t.landed && <Entry row={t.landed}>Stellar recorded the arrival</Entry>}
      </Proofs>
      <div className="demo-more">
        {t.after !== undefined && <details className="demo-explain">
          <summary>Why did {amount(t.amount)} USDC help?<ChevronDown size={16} aria-hidden="true" /></summary>
          <p>Stellar held {amount(t.stellar)} USDC against a maximum target of {amount(t.maximum)}. The transfer reduced that excess by {amount(t.amount)} USDC.</p>
          <p>It also covered the {amount(t.lower - t.balance)} USDC shortfall on Arc. The new balance stayed below Arc’s upper target of {amount(t.upper)} USDC. <Tx hash={t.before.txHash}>See the starting balances</Tx>.</p>
        </details>}
        <Reserve />
      </div>
    </>
  )
}

function Reserve() {
  const r = replay.reserve.data
  if (!r) return null
  return (
    <details className="demo-explain demo-reserve">
      <summary>How does a payout change the target?<ChevronDown size={16} aria-hidden="true" /></summary>
      <p>In a separate test, the owner <Tx hash={r.approval.txHash}>approved {amount(r.sum)} USDC</Tx>. The target on Stellar rose to 13 USDC to cover the payment and the club’s usual reserve.</p>
      <p>A test account <Tx hash={r.move.moved.txHash}>brought back {amount(r.move.amount)} USDC</Tx> from a simulated yield account. Pilot <Tx hash={r.paid.txHash}>sent the payment</Tx> {r.delay} seconds after it was due.</p>
    </details>
  )
}

function Challenge() {
  const [accepted, showAccepted] = useState(false)
  const c = replay.challenge.data
  if (!c) return <Unavailable />
  const claimed = !!c.claim && c.reward !== undefined
  return (
    <>
      <Story title={<>Same account. <br />Different result.</>} icon="shield" actor="Stellar checks each request."
        action={<>All {c.attempts} attempts failed. {c.submitted} have transaction links. The other {c.attempts - c.submitted} stopped before submission.</>}>
        A test account tried to take the club’s money. Then it helped move funds to Base. Compare the two requests.
      </Story>
      <Ticket label={accepted ? 'Within the treasury' : 'Outside the treasury'} destination={accepted ? 'base' : 'outside'}
        sum={accepted ? c.amount : c.requested} seconds={accepted ? c.seconds : undefined}
        result={!accepted ? 'Refused · 101' : claimed ? 'Reward claimed' : c.landed ? 'Transfer confirmed' : 'Transfer sent'}
        note={!accepted ? 'The club had not registered that address. No money moved.'
          : c.claim && c.reward !== undefined ? <>The transfer helped meet the targets. The helper claimed <span className="nowrap">{amount(c.reward)} USDC.</span></>
          : c.landed ? 'The reward claim is missing.' : 'No confirmation recorded.'}>
        <div role="group" aria-label="Compare recorded requests" className="demo-compare">
          <button type="button" aria-pressed={!accepted} onClick={() => showAccepted(false)}>To itself</button>
          <button type="button" aria-pressed={accepted} onClick={() => showAccepted(true)}>To the club’s Base account</button>
        </div>
      </Ticket>
      <Proofs links={<a href="#/challenge/recorded">See the latest challenge run<ArrowRight size={15} aria-hidden="true" /></a>}>
        <p>Test account<Account address={c.actor} /></p>
        <Entry row={c.refused}>Refused · 101</Entry>
        <Entry row={c.moved}>Transfer accepted</Entry>
        {c.landed && <p>Arrival on Base Sepolia<Tx hash={c.spokeTx} pocket="base" /></p>}
        {c.landed && <Entry row={c.landed}>Arrival confirmed on Stellar</Entry>}
        {c.claim && <Entry row={c.claim}>Reward claimed</Entry>}
      </Proofs>
      <div className="demo-follow">
        <a href="#/challenge">Try the challenge<ArrowRight size={16} aria-hidden="true" /></a>
        <a href="#/challenge/injection">What if an AI agent is tricked?<ArrowRight size={16} aria-hidden="true" /></a>
      </div>
    </>
  )
}
