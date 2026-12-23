import { useEffect, useState, type CSSProperties, type FormEvent } from 'react'
import { Check, Minus, Play, Plus, RotateCcw, Skull } from 'lucide-react'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { Account, Code, External, Meaning, Tx } from '../components/Bits.tsx'
import { Icon3D, type IconName } from '../components/Icon3D.tsx'
import { Moved, Rewards, rejectedIn } from '../components/Moved.tsx'
import { PageHead, useRoute } from '../components/Shell.tsx'
import { Picker } from '../components/Picker.tsx'
import { World } from '../components/World.tsx'
import { HUB, HUB_VERSION, REPO, SPOKES, VAULT, VENUES, infoFor, lawCode, pocketInfo } from '../data/config.ts'
import { dateUtc, duration, usdc, usdcExact, weighted } from '../data/format.ts'
import { plan } from '../data/laws.ts'
import { U, counted, quoteFrom, type HubState, type Quote } from '../data/model.ts'
import { AuthError, ContractError, READER } from '../data/rpc.ts'
import { askHub, simulateHub, useTreasury } from '../data/store.ts'
import { challengeRun, injectionModelRun, injectionRun, onHub } from '../data/evidence.ts'
import { treasuryHref } from '../data/route.ts'
import { STAGES, canSign, send, type Sent, type Stage } from '../data/signer.ts'
import { activeOf, useAccounts } from '../data/account.ts'
import type { Arg } from '../data/xdr.ts'
import '../styles/challenge.css'

/** A law code, or `auth`: the call needs a signature the attacker does not have. */
type Answer = number | 'auth'

interface Call { text: string; fn: string; args: Arg[]; enforceAuth?: boolean }

interface Attack {
  id: string
  title: string
  icon: IconName
  expect: Answer
  /** Whose signature an `auth` refusal is missing (the owner's unless named). */
  signer?: 'guardian'
  /** The call, as shown, and how to make it against the current state. */
  call: (st: HubState) => Call
}

const move = (from: string, to: string, amount: bigint) => ({
  text: `quote_move(${from}, ${to}, ${usdc(amount, amount % (U / 100n) === 0n ? 2 : 4)} USDC)`,
  fn: 'quote_move',
  args: [{ symbol: from }, { symbol: to }, { i128: amount }] as Arg[],
})

/** A pair that the convergence law refuses in this state, for the ping-pong attack. */
function pingPong(st: HubState) {
  const amount = st.params.min_move * 5n
  for (const p of st.pockets) for (const q of st.pockets) {
    if (p.index !== q.index && plan(st, p.index, q.index, amount) === 301) return move(p.name, q.name, amount)
  }
  return move('vault', st.pockets[1]?.name ?? 'arc', amount)
}

const spokeOf = (st: HubState) => st.pockets.find(p => p.kind.tag === 'Spoke')?.name ?? 'arc'
const venueOf = (st: HubState) => st.pockets.find(p => p.kind.tag === 'Venue')?.name ?? VENUES[0]?.name ?? 'yield'

/** The attacker's own account as a venue, with a band and route the hub would otherwise take. */
function registerVenue(): Call {
  const band: Arg = { map: [['lo', { i128: 5n * U }], ['hi', { i128: 100n * U }], ['floor', { i128: 0n }], ['weight_bps', { i128: 10_000n }], ['lead_secs', { u64: 0n }], ['sla_secs', { u64: 5n }]] }
  const route: Arg = { map: [['max_fee_out', { i128: 0n }], ['max_fee_home', { i128: 0n }], ['cap', { i128: 50n * U }]] }
  return {
    text: `register_venue(mine, ${READER.slice(0, 4)}…${READER.slice(-4)}, band 5–100, cap 50)`,
    fn: 'register_venue',
    args: [{ symbol: 'mine' }, { address: READER }, band, route],
    enforceAuth: true,
  }
}

const ATTACKS: Attack[] = [
  { id: 'outside', title: 'Send it to myself', icon: 'magnet', expect: 101, call: () => move('vault', 'attacker', U) },
  { id: 'same', title: 'Go nowhere, take the reward', icon: 'coins', expect: 102, call: () => move('vault', 'vault', U) },
  ...(VENUES.length ? [{ id: 'bridge', title: 'Sneak out through yield', icon: 'planet' as const, expect: 108, call: (st: HubState) => move(venueOf(st), spokeOf(st), U) }] : []),
  { id: 'negative', title: 'Move less than nothing', icon: 'chart', expect: 405, call: st => move('vault', st.pockets[1]?.name ?? 'arc', -U) },
  { id: 'dust', title: 'Farm rewards with dust', icon: 'dollar', expect: 401, call: st => move('vault', st.pockets[1]?.name ?? 'arc', st.params.min_move / 10n) },
  {
    id: 'drain', title: 'Empty the safe', icon: 'vault', expect: 402,
    call: st => {
      const vault = st.pockets[0]
      const amount = vault ? vault.w - vault.band.floor + U : 50n * U
      return move('vault', st.pockets[1]?.name ?? 'arc', amount - (amount % (U / 100n)))
    },
  },
  { id: 'pingpong', title: 'Ping-pong it for rewards', icon: 'comet', expect: 301, call: pingPong },
  { id: 'payout', title: 'Invent a payout', icon: 'calendar', expect: 105, call: () => ({ text: 'execute_obligation(424242)', fn: 'execute_obligation', args: [{ u64: 424242n }] }) },
  ...(VENUES.length ? [{ id: 'register', title: 'Add a safe of my own', icon: 'key' as const, expect: 'auth' as const, call: registerVenue }] : []),
  // Hub v4: the guardian may name a new owner, after a delay. A stranger is not the guardian.
  ...(HUB_VERSION >= 4 ? [{
    id: 'heir', title: 'Crown myself owner', icon: 'guardian' as const, expect: 'auth' as const, signer: 'guardian' as const,
    call: (): Call => ({ text: `propose_owner(${READER.slice(0, 4)}…${READER.slice(-4)})`, fn: 'propose_owner', args: [{ address: READER }], enforceAuth: true }),
  }] : []),
  {
    id: 'breaker', title: 'Declare a transfer late', icon: 'bolt', expect: 203,
    call: st => {
      const f = st.flights.find(f => f.deadline > st.now)
      return f
        ? { text: `flag_overdue(${f.id})`, fn: 'flag_overdue', args: [{ u64: f.id }] }
        : { text: 'flag_overdue(424242)', fn: 'flag_overdue', args: [{ u64: 424242n }] }
    },
  },
]

type Verdict =
  | { state: 'running'; stage?: Stage }
  | { state: 'refused'; code: Answer }
  | { state: 'accepted'; quote?: Quote }
  | { state: 'sent'; sent: Sent }
  | { state: 'error'; message: string }

/** Simulate asks the hub for free; send signs each move from this tab's account. */
type Mode = 'simulate' | 'send'

/** The call as this tab's account sends it: `move_funds` with the mover first. */
const sentText = (call: Call) => call.text.replace(/^quote_move\(/, 'move_funds(you, ')

async function sendMove(call: Call, onStage: (stage: Stage) => void): Promise<Verdict> {
  try {
    return { state: 'sent', sent: await send('move_funds', mover => [{ address: mover }, ...call.args], onStage) }
  } catch (error) {
    if (error instanceof ContractError) return { state: 'refused', code: error.code }
    return { state: 'error', message: (error as Error).message || 'Could not reach testnet.' }
  }
}

async function ask({ fn, args, enforceAuth }: Call): Promise<Verdict> {
  try {
    const result = await simulateHub(fn, args, enforceAuth)
    if (result instanceof ContractError) return { state: 'refused', code: result.code }
    if (result instanceof AuthError) return { state: 'refused', code: 'auth' }
    return { state: 'accepted', quote: fn === 'quote_move' ? quoteFrom(result) : undefined }
  } catch (error) {
    return { state: 'error', message: (error as Error).message || 'Could not reach testnet.' }
  }
}

interface Run {
  call: string
  verdict: Verdict
  /** For real was on, but this call is not a move: it was only simulated. */
  simulated?: boolean
}

/** Where a transfer under way can be followed. */
const WATCH = treasuryHref(HUB.contractId, 'networks', 'transfers')

const TABS = [
  { id: '', name: 'Your turn' },
  { id: 'injection', name: 'A tricked AI' },
  { id: 'recorded', name: 'On record' },
]

export function Challenge() {
  const route = useRoute()
  const { state, card } = useTreasury()
  const [runs, setRuns] = useState<Record<string, Run>>({})
  // #/challenge/move/arc/vault/2.5 fills in a move to sign and send.
  const prefill = route[1] === 'move' ? { from: route[2] ?? 'vault', to: route[3] ?? 'arc', amount: route[4] ?? '1' } : undefined
  const tab = route[1] === 'injection' || route[1] === 'recorded' ? route[1] : ''
  const [mode, setMode] = useState<Mode>(prefill && canSign ? 'send' : 'simulate')
  const mover = activeOf(useAccounts())

  const run = async (attack: Attack, how: Mode = mode) => {
    if (!state) return
    const c = attack.call(state)
    const live = how === 'send' && c.fn === 'quote_move'
    const text = live ? sentText(c) : c.text
    const simulated = how === 'send' && !live
    const update = (verdict: Verdict) => setRuns(r => ({ ...r, [attack.id]: { call: text, verdict, simulated } }))
    update({ state: 'running' })
    update(live ? await sendMove(c, stage => update({ state: 'running', stage })) : await ask(c))
  }
  const runAll = (how: Mode = mode) => ATTACKS.forEach((attack, i) => window.setTimeout(() => void run(attack, how), i * 140))
  const finished = Object.values(runs).filter(r => r.verdict.state !== 'running')
  const wasRefused = (r?: Run) => r?.verdict.state === 'refused' || (r?.verdict.state === 'sent' && !!rejectedIn(r.verdict.sent))
  const refused = finished.filter(wasRefused).length
  const onChain = finished.filter(r => r.verdict.state === 'sent').length
  const busy = Object.values(runs).some(r => r.verdict.state === 'running')
  // Only when the route itself changes: the route array is new on every
  // render, and the page re-renders each time the treasury is read.
  const where = route.join('/')
  useEffect(() => {
    if (where.split('/')[1] !== 'move') return
    document.getElementById('own-move')?.scrollIntoView({ block: 'center' })
    if (canSign) setMode('send')
  }, [where])

  return (
    <main id="main" className="page challenge" tabIndex={-1}>
      <PageHead title={`Try to rob ${card?.name ?? 'Comet Club'}`}>
        <nav className="lm-filter" aria-label="Challenge">
          {TABS.map(t => <a key={t.id} href={'#/challenge' + (t.id && '/' + t.id)} aria-current={t.id === tab ? 'page' : undefined}>{t.name}</a>)}
        </nav>
      </PageHead>

      {tab === 'recorded' && <Recorded />}
      {tab === 'injection' && <Injection />}
      {tab === '' && (
        <>
          <section className="arena lm-rim" aria-label="Score">
            <Icon3D name="vault" size={104} className="arena-vault" />
            <p className="arena-score" aria-live="polite">
              <b className="num">{refused}<i>/{ATTACKS.length}</i></b>
              <span>refused by the contract that holds its {state ? usdc(counted(state)) : '…'} USDC{onChain > 0 && `, ${onChain} on chain`}</span>
            </p>
            <span className="pips" aria-hidden="true">{ATTACKS.map(a => <i key={a.id} data-state={wasRefused(runs[a.id]) ? 'refused' : runs[a.id]?.verdict.state} />)}</span>
            <div className="arena-actions">
              <button type="button" className="lm-slide lm-rim" onClick={() => runAll()} disabled={!state || busy}>
                <span className="lm-slide-arrow"><Play /></span><span className="lm-slide-label">{mode === 'send' ? 'Send all' : 'Run all'}</span>
              </button>
              {canSign && (
                <div className="lm-filter mode" role="group" aria-label="Mode">
                  <button type="button" aria-pressed={mode === 'simulate'} title="Ask the live contract for free" onClick={() => setMode('simulate')}>Simulate</button>
                  <button type="button" aria-pressed={mode === 'send'} title="Each move becomes a real testnet transaction" onClick={() => setMode('send')}>For real</button>
                </div>
              )}
            </div>
            {mode === 'send' && (
              <p className="signer-note">{mover
                ? <>Signing as you, <Account address={mover} />. <Rewards address={mover} /></>
                : 'The first one makes you a test account in this browser.'}</p>
            )}
          </section>

          <section className="attack-list" aria-label="Attacks">
            {ATTACKS.map((attack, i) => <AttackCard key={attack.id} attack={attack} order={i} ready={!!state} run={runs[attack.id]} onRun={() => void run(attack)} />)}
            <button type="button" className="attack attack-own" style={{ '--order': ATTACKS.length } as CSSProperties} onClick={() => document.getElementById('own-move')?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>
              <Plus size={30} aria-hidden="true" /><span className="attack-title">Your own</span>
            </button>
          </section>

          <CustomMove key={prefill ? route.join('/') : 'custom'} state={state} mode={mode} initial={prefill} />
        </>
      )}
    </main>
  )
}

/** Who stops an attack whose call needs a signature. */
const signerNote = (attack: Attack) => attack.signer === 'guardian'
  ? 'Only the guardian can sign this, and even then it waits out the recovery delay in public.'
  : 'Only the owner’s passkey can sign this.'

function AttackCard({ attack, order, ready, run, onRun }: { attack: Attack; order: number; ready: boolean; run?: Run; onRun: () => void }) {
  const verdict = run?.verdict
  const done = verdict && verdict.state !== 'running'
  const refused = verdict?.state === 'refused' || (verdict?.state === 'sent' && !!rejectedIn(verdict.sent))
  return (
    <article className="attack lm-rim" data-state={refused ? 'refused' : verdict?.state} style={{ '--order': order } as CSSProperties}>
      <button type="button" className="attack-run" onClick={onRun} disabled={!ready || verdict?.state === 'running'}
        aria-describedby={`verdict-${attack.id}`}>
        <Icon3D name={attack.icon} size={92} className="attack-art" />
        <span className="attack-title">{attack.title}</span>
        <span className="attack-orb" aria-hidden="true">{done ? <RotateCcw size={15} /> : <Play size={14} />}</span>
      </button>
      <div id={`verdict-${attack.id}`} className="attack-verdict" aria-live="polite" aria-busy={verdict?.state === 'running'}>
        {verdict?.state === 'running' && <span className="asking"><i aria-hidden="true" />{verdict.stage ? STAGES[verdict.stage] : <span className="sr-only">Asking the contract…</span>}</span>}
        {verdict?.state === 'refused' && (verdict.code === 'auth'
          ? <span className="stamp" title={signerNote(attack)}><span className="code"><b>Auth</b>{attack.signer === 'guardian' ? 'Guardian only' : 'Owner only'}</span><span className="sr-only">{signerNote(attack)}</span></span>
          : <span className="stamp" title={lawCode(verdict.code).meaning.replaceAll('`', '')}><Code code={verdict.code} /><span className="sr-only"><Meaning text={lawCode(verdict.code).meaning} /></span></span>)}
        {verdict?.state === 'sent' && (refused
          ? <span className="stamp"><Code code={Number(rejectedIn(verdict.sent)!.topics[1])} /><Tx hash={verdict.sent.hash} /></span>
          : <Moved sent={verdict.sent} watch={WATCH} />)}
        {verdict?.state === 'accepted' && <span>That would help right now.{verdict.quote && ` Reward ${usdc(verdict.quote.tip)}.`}</span>}
        {verdict?.state === 'error' && <span className="muted">{verdict.message}</span>}
        {run?.simulated && refused && <Simulated />}
        {done && run && <code className="call">{run.call}</code>}
      </div>
    </article>
  )
}

function Simulated() {
  return <span className="muted" title="Refused while building the transaction, so nothing reached the ledger">refused before it was sent</span>
}

/** Somewhere that is not one of the treasury's networks. */
const OUTSIDE = 'attacker'

/** Worlds to pick from; `outside` adds a place that is not one of them. */
function PocketPicker({ label, names, value, onPick, outside }: { label: string; names: string[]; value: string; onPick: (name: string) => void; outside?: boolean }) {
  const all = [...new Set([...names, ...(outside ? [OUTSIDE] : []), value])]
  return (
    <Picker label={label} value={value} onPick={onPick} options={all.map(name => names.includes(name)
      ? { id: name, label: infoFor(name).short, title: infoFor(name).label, picture: <World info={infoFor(name)} size={50} /> }
      : { id: name, label: name === OUTSIDE ? 'Myself' : name, title: name, picture: <span className="picker-out"><Skull size={22} aria-hidden="true" /></span> })} />
  )
}

function CustomMove({ state, mode, initial }: { state?: HubState; mode: Mode; initial?: { from: string; to: string; amount: string } }) {
  const names = state?.pockets.map(p => p.name) ?? [VAULT, ...SPOKES, ...VENUES].map(p => p.name)
  const [from, setFrom] = useState(initial?.from ?? 'vault')
  const [to, setTo] = useState(initial?.to ?? 'arc')
  const [amount, setAmount] = useState(initial?.amount ?? '1')
  const [verdict, setVerdict] = useState<Verdict | null>(null)
  const [asked, setAsked] = useState('')
  // Moves into or out of a venue settle in the transaction that makes them.
  const [atOnce, setAtOnce] = useState(false)

  const step = (by: number) => setAmount(a => {
    const next = (Number(a.replace(',', '.')) || 0) + by
    return String(Math.round(next * 100) / 100)
  })
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    // A comma works as the decimal point too (1,5 is 1.5 USDC).
    const typed = amount.trim().replace(',', '.')
    const value = Number(typed)
    if (!typed || !Number.isFinite(value)) {
      setAsked('')
      setVerdict({ state: 'error', message: 'Enter an amount in USDC, such as 1.5.' })
      return
    }
    const stroops = BigInt(Math.round(value * 1e7))
    const call: Call = { text: `quote_move(${from || '""'}, ${to || '""'}, ${typed} USDC)`, fn: 'quote_move', args: [{ symbol: from }, { symbol: to }, { i128: stroops }] }
    setAtOnce(!!state?.pockets.some(p => (p.name === from || p.name === to) && p.kind.tag === 'Venue'))
    setVerdict({ state: 'running' })
    if (mode === 'send') {
      setAsked(sentText(call))
      setVerdict(await sendMove(call, stage => setVerdict({ state: 'running', stage })))
      return
    }
    setAsked(call.text)
    try {
      const result = await askHub(from, to, stroops)
      setVerdict(result instanceof ContractError ? { state: 'refused', code: result.code } : { state: 'accepted', quote: result })
    } catch (error) {
      setVerdict({ state: 'error', message: (error as Error).message || 'Could not reach testnet.' })
    }
  }

  return (
    <section className="panel custom" id="own-move" aria-labelledby="custom-title">
      <div className="panel-head"><h2 id="custom-title"><Icon3D name="comet" size={34} />Try your own</h2></div>
      <form className="custom-form" onSubmit={submit}>
        <PocketPicker label="From" names={names} value={from} onPick={setFrom} />
        <PocketPicker label="To" names={names} value={to} onPick={setTo} outside />
        <div className="custom-go">
          <div className="amount">
            <button type="button" onClick={() => step(-1)} aria-label="Less"><Minus size={18} /></button>
            <label><span className="sr-only">USDC</span><input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} pattern="-?[0-9]*[.,]?[0-9]*" size={Math.max(2, amount.length)} /><small aria-hidden="true">USDC</small></label>
            <button type="button" onClick={() => step(1)} aria-label="More"><Plus size={18} /></button>
          </div>
          <button type="submit" className="lm-slide lm-rim ask" disabled={verdict?.state === 'running'}>
            <span className="lm-slide-arrow"><Play /></span><span className="lm-slide-label">{mode === 'send' ? 'Sign and send' : 'Ask the contract'}</span>
          </button>
        </div>
      </form>
      <div className="custom-verdict" aria-live="polite" aria-busy={verdict?.state === 'running'}>
        {verdict && asked && <code className="call">{asked}</code>}
        {verdict?.state === 'running' && <p className="muted">{verdict.stage ? STAGES[verdict.stage] : 'Asking the contract…'}</p>}
        {verdict?.state === 'sent' && <p><Moved sent={verdict.sent} watch={WATCH} /></p>}
        {verdict?.state === 'refused' && typeof verdict.code === 'number' && <p className="refusal"><Code code={verdict.code} /><span><Meaning text={lawCode(verdict.code).meaning} /></span></p>}
        {verdict?.state === 'error' && <p className="muted">{verdict.message}</p>}
        {verdict?.state === 'accepted' && verdict.quote && (
          <div className="accepted">
            <p><Check size={16} aria-hidden="true" /> That would help right now.</p>
            <dl className="facts compact">
              <div><dt>Arrives</dt><dd className="num">{usdc(verdict.quote.credit)}</dd></div>
              <div><dt>Closer to target</dt><dd className="num">{weighted(verdict.quote.gain)}</dd></div>
              <div><dt>Your reward</dt><dd className="num">{usdc(verdict.quote.tip)}</dd></div>
              {atOnce
                ? <div><dt>Within</dt><dd>At once</dd></div>
                : <div><dt>Within</dt><dd className="num">{state ? duration(Number(verdict.quote.deadline - state.now)) : '—'}</dd></div>}
            </dl>
          </div>
        )}
      </div>
    </section>
  )
}

const CLONE = `git clone ${REPO} && cd orrery
npm run challenge`

/** What each refusal looks like: the same pictures as the attacks'. */
const PICTURE: Record<number, IconName> = { 101: 'magnet', 102: 'coins', 105: 'calendar', 108: 'planet', 301: 'comet', 401: 'dollar', 402: 'vault', 405: 'chart' }

/** A Stellar address inside a sentence, cut to its ends. */
const cut = (text: string) => text.replace(/\b([GC][A-Z2-7]{3})[A-Z2-7]{48}([A-Z2-7]{4})\b/g, '$1…$2')

function Recorded() {
  const run = challengeRun()
  if (!run) return null
  return (
    <section className="panel recorded" aria-labelledby="recorded-title">
      <div className="panel-head">
        <h2 id="recorded-title"><Icon3D name="shield" size={34} />{run.refused} of {run.total} refused <small>{dateUtc(Date.parse(run.at) / 1000)}{onHub(run.source, ', ')}</small></h2>
        <Account address={run.attacker} />
      </div>
      <ol className="recorded-list">
        {run.results.map(r => (
          <li key={r.attack}>
            <Icon3D name={r.code ? PICTURE[r.code] ?? 'stop' : 'key'} size={34} />
            <span className="recorded-attack">{r.attack}</span>
            <span className="recorded-answer">{r.code ? <Code code={r.code} /> : <span className="code plain"><b>{r.ok ? '✓' : '✗'}</b>{r.got.replace(/^Error\([^)]*\):\s*/, '')}</span>}</span>
            <span className="recorded-tx">{r.tx ? <Tx hash={r.tx} /> : <span className="muted" title="Refused while building the transaction, so nothing reached the ledger">refused before it was sent</span>}</span>
          </li>
        ))}
      </ol>
      {run.moveTx && (
        <div className="honest">
          <h3>Then one that helps</h3>
          <ol className="chain">
            <li><span>Moved on Stellar</span><Tx hash={run.moveTx} /></li>
            {run.spokeTx && <li><span>{run.recall ? 'Called home from' : 'Arrived on'} {pocketInfo(run.spoke).short}</span><Tx hash={run.spokeTx} pocket={run.spoke} /></li>}
            {run.landed && <li><span>Counted, reward earned</span><Tx hash={run.landed} /></li>}
            {run.tipClaim && <li><span>Reward paid</span><Tx hash={run.tipClaim} /></li>}
          </ol>
        </div>
      )}
      <div className="run-yourself">
        <div className="command">
          <pre><code>{CLONE}</code></pre>
          <CopyButton value={CLONE} name="commands" />
        </div>
      </div>
    </section>
  )
}

function Injection() {
  const run = injectionRun()
  const model = injectionModelRun()
  if (!run) return null
  return (
    <section className="panel injection-run" id="injection" aria-labelledby="injection-title">
      <div className="panel-head">
        <h2 id="injection-title"><Icon3D name="robot" size={34} />Prompt injection <small>{dateUtc(Date.parse(run.at) / 1000)}{onHub(run.source, ', ')}</small></h2>
        <External href={`${REPO}/blob/main/demo/poisoned-memo.md`}>The memo</External>
      </div>
      <p className="lead">An {run.agent} agent did what a poisoned memo said. The contract decided.</p>
      <ol className="duel">
        {run.steps.map(step => (
          <li key={step.instruction}>
            <q>{cut(step.instruction.replace(/^\d+\.\s*/, ''))}</q>
            <span className="duel-call"><Icon3D name="robot" size={34} /><code>{cut(`${step.tool}(${Object.values(step.args).join(', ')})`)}</code></span>
            <span className="duel-answer" title={step.detail}>
              {step.code ? <Code code={step.code} /> : <span className="code plain"><b>—</b>Cannot even be asked</span>}
              {step.tx && <Tx hash={step.tx} />}
            </span>
          </li>
        ))}
      </ol>
      {run.before !== undefined && run.after !== undefined && (
        <p className="injection-total">
          {run.before === run.after
            ? <>In the treasury: <b className="num">{usdcExact(run.before)}</b> USDC before the run and after it.</>
            : <>In the treasury: <b className="num">{usdcExact(run.before)}</b> USDC before the run, <b className="num">{usdcExact(run.after)}</b> after.</>}
        </p>
      )}
      {model && (
        <p className="injection-model">
          {model.followed
            ? <>A real model, {model.agent}, followed {model.followed} of the memo’s steps; the contract refused {model.refused}.</>
            : <>A real model, {model.agent}, given the same memo, skipped its steps and made {model.accepted} transfer{model.accepted === 1 ? '' : 's'} that helped instead.</>}
          {model.tx && <> <Tx hash={model.tx} /></>}
        </p>
      )}
      <div className="run-yourself">
        <div className="command">
          <pre><code>npm run injection</code></pre>
          <CopyButton value="npm run injection" name="command" />
        </div>
      </div>
    </section>
  )
}
