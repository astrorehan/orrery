import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type RefObject } from 'react'
import { ArrowRight, Check, Play, RotateCcw } from 'lucide-react'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { Account, Code, External, Meaning, Tx } from '../components/Bits.tsx'
import { useRoute } from '../components/Shell.tsx'
import { HUB_VERSION, REPO, VENUES, lawCode, pocketInfo } from '../data/config.ts'
import { dateUtc, duration, usdc, usdcExact, weighted } from '../data/format.ts'
import { plan } from '../data/laws.ts'
import { U, big, quoteFrom, type HubState, type Quote } from '../data/model.ts'
import { AuthError, ContractError } from '../data/rpc.ts'
import { READER, askHub, simulateHub, useTreasury } from '../data/store.ts'
import { challengeRun, injectionModelRun, injectionRun, onHub } from '../data/evidence.ts'
import { describe, settledAtOnce } from '../data/history.ts'
import { STAGES, canSign, claim, send, tipsOwed, useMoverAddress, type Sent, type Stage } from '../data/signer.ts'
import type { Arg } from '../data/xdr.ts'
import '../styles/challenge.css'

/** A law code, or `auth`: the call needs a signature the attacker does not have. */
type Answer = number | 'auth'

interface Call { text: string; fn: string; args: Arg[]; enforceAuth?: boolean }

interface Attack {
  id: string
  title: string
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
  { id: 'outside', title: 'Send the vault to an address of my own', expect: 101, call: () => move('vault', 'attacker', U) },
  { id: 'same', title: 'Move money to where it already is, to farm fees and tips', expect: 102, call: () => move('vault', 'vault', U) },
  ...(VENUES.length ? [{ id: 'bridge', title: 'Use the yield venue as a bridge to a chain of my choice', expect: 108, call: (st: HubState) => move(venueOf(st), spokeOf(st), U) }] : []),
  { id: 'negative', title: 'Move a negative amount', expect: 405, call: st => move('vault', st.pockets[1]?.name ?? 'arc', -U) },
  { id: 'dust', title: 'Dust move to farm tips', expect: 401, call: st => move('vault', st.pockets[1]?.name ?? 'arc', st.params.min_move / 10n) },
  {
    id: 'drain', title: 'Drain the vault below its floor', expect: 402,
    call: st => {
      const vault = st.pockets[0]
      const amount = vault ? vault.w - vault.band.floor + U : 50n * U
      return move('vault', st.pockets[1]?.name ?? 'arc', amount - (amount % (U / 100n)))
    },
  },
  { id: 'pingpong', title: 'Ping-pong: push money that is not needed', expect: 301, call: pingPong },
  { id: 'payout', title: 'Pay out an obligation the owner never approved', expect: 105, call: () => ({ text: 'execute_obligation(424242)', fn: 'execute_obligation', args: [{ u64: 424242n }] }) },
  ...(VENUES.length ? [{ id: 'register', title: 'Register my own account as a yield venue', expect: 'auth' as const, call: registerVenue }] : []),
  // Hub v4: the guardian may name a new owner, after a delay. A stranger is not the guardian.
  ...(HUB_VERSION >= 4 ? [{
    id: 'heir', title: 'Name myself the next owner, as the guardian would', expect: 'auth' as const, signer: 'guardian' as const,
    call: (): Call => ({ text: `propose_owner(${READER.slice(0, 4)}…${READER.slice(-4)})`, fn: 'propose_owner', args: [{ address: READER }], enforceAuth: true }),
  }] : []),
  {
    id: 'breaker', title: 'Trip the breaker on a flight that is not late', expect: 203,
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

const rejectedIn = (sent: Sent) => sent.events.find(e => e.name === 'rejected')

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
  /** Sign and send was on, but this call is not a move: it was only simulated. */
  simulated?: boolean
}

export function Challenge() {
  const route = useRoute()
  const { state } = useTreasury()
  const injectionRef = useRef<HTMLElement>(null)
  const customRef = useRef<HTMLElement>(null)
  const [runs, setRuns] = useState<Record<string, Run>>({})
  // #/challenge/move/arc/vault/2.5 fills in a move to sign and send.
  const prefill = route[1] === 'move' ? { from: route[2] ?? 'vault', to: route[3] ?? 'arc', amount: route[4] ?? '1' } : undefined
  const [mode, setMode] = useState<Mode>(prefill && canSign ? 'send' : 'simulate')
  const mover = useMoverAddress()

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
  const refused = finished.filter(({ verdict: v }) => v.state === 'refused' || (v.state === 'sent' && rejectedIn(v.sent))).length
  const onChain = finished.filter(r => r.verdict.state === 'sent').length
  const busy = Object.values(runs).some(r => r.verdict.state === 'running')
  // Only when the route itself changes: the route array is new on every
  // render, and the page re-renders each time the treasury is read.
  const where = route.join('/')
  useEffect(() => {
    const section = where.split('/')[1]
    if (section === 'injection') injectionRef.current?.scrollIntoView({ block: 'start' })
    if (section === 'move') {
      customRef.current?.scrollIntoView({ block: 'center' })
      if (canSign) setMode('send')
    }
  }, [where])

  return (
    <main id="main" className="page challenge" tabIndex={-1}>
      <header className="page-header">
        <div>
          <p className="eyebrow">Try to steal it</p>
          <h1>Challenge</h1>
        </div>
        <p className="header-note">{canSign
          ? 'Simulate asks the live hub for free. Sign and send makes each move a real testnet transaction from a throwaway account in this tab.'
          : 'Each attack asks the live hub in a simulation from your browser. Nothing is signed or sent.'}</p>
      </header>

      <div className="attack-bar">
        <button type="button" className="lm-slide lm-rim" onClick={() => runAll()} disabled={!state || busy}>
          <span className="lm-slide-arrow"><Play /></span><span className="lm-slide-label">Run all {ATTACKS.length}</span>
        </button>
        <p className="attack-score" aria-live="polite">
          {finished.length > 0 && <><b className="num">{refused}</b> of {finished.length} refused by the live hub{onChain > 0 && `, ${onChain} on chain`}</>}
        </p>
        {canSign && mode === 'simulate' && !busy && finished.length === ATTACKS.length && (
          <button type="button" className="more" onClick={() => { setMode('send'); runAll('send') }}>Send them for real <ArrowRight size={16} aria-hidden="true" /></button>
        )}
        {canSign && (
          <div className="lm-filter mode" role="group" aria-label="Mode">
            <button type="button" aria-pressed={mode === 'simulate'} onClick={() => setMode('simulate')}>Simulate</button>
            <button type="button" aria-pressed={mode === 'send'} onClick={() => setMode('send')}>Sign and send</button>
          </div>
        )}
      </div>
      {mode === 'send' && (
        <p className="signer-note">{mover
          ? <>Signing as <Account address={mover} />, a throwaway testnet account in this tab. <Tips address={mover} /></>
          : 'The first send makes a throwaway testnet account in this tab, funded by friendbot.'}</p>
      )}

      <section className="attack-list" aria-label="Attacks">
        {ATTACKS.map((attack, i) => <AttackRow key={attack.id} attack={attack} order={i} ready={!!state} run={runs[attack.id]} onRun={() => void run(attack)} />)}
      </section>

      <CustomMove key={prefill ? route.join('/') : 'custom'} state={state} mode={mode} initial={prefill} sectionRef={customRef} />

      <Recorded />

      <Injection sectionRef={injectionRef} />
    </main>
  )
}

function AttackRow({ attack, order, ready, run, onRun }: { attack: Attack; order: number; ready: boolean; run?: Run; onRun: () => void }) {
  const verdict = run?.verdict
  const call = run?.call
  const done = verdict && verdict.state !== 'running'
  return (
    <article className="attack" data-state={verdict?.state} style={{ '--order': order } as CSSProperties}>
      <button type="button" className="attack-run" onClick={onRun} disabled={!ready || verdict?.state === 'running'}
        aria-describedby={`verdict-${attack.id}`}>
        <span className="attack-orb" aria-hidden="true">{done ? <RotateCcw size={17} /> : <Play size={17} />}</span>
        <span className="attack-title">{attack.title}</span>
        <span className="attack-law">{attack.expect === 'auth' ? (attack.signer === 'guardian' ? 'Guardian only' : 'Owner only') : lawCode(attack.expect).law}</span>
      </button>
      <div id={`verdict-${attack.id}`} className="attack-verdict" aria-live="polite" aria-busy={verdict?.state === 'running'}>
        {verdict && (
          <>
            {call && <code className="call">{call}</code>}
            {verdict.state === 'running' && <span className="muted">{verdict.stage ? STAGES[verdict.stage] : 'Asking the hub…'}</span>}
            {verdict.state === 'refused' && (verdict.code === 'auth'
              ? <span className="refusal"><span className="code plain"><b>Auth</b>Error(Auth)</span><span>{attack.signer === 'guardian' ? 'Only the guardian can sign this, and even then it waits out the recovery delay in public.' : 'Only the owner’s passkey can sign this.'}</span>{run?.simulated && <Simulated />}</span>
              : <span className="refusal"><Code code={verdict.code} /><span><Meaning text={lawCode(verdict.code).meaning} /></span>{run?.simulated && <Simulated />}</span>)}
            {verdict.state === 'accepted' && <span>The hub would accept this right now. {verdict.quote && `It would pay a tip of ${usdc(verdict.quote.tip)} USDC.`}</span>}
            {verdict.state === 'sent' && <SentVerdict sent={verdict.sent} />}
            {verdict.state === 'error' && <span className="muted">{verdict.message}</span>}
          </>
        )}
      </div>
    </article>
  )
}

/** What the hub owes this tab's account for moves that landed on time, and a way to claim it. */
function Tips({ address }: { address: string }) {
  const [owed, setOwed] = useState<bigint>()
  const [claimed, setClaimed] = useState<Verdict | null>(null)
  const done = claimed?.state === 'sent'
  useEffect(() => {
    const controller = new AbortController()
    const read = () => void tipsOwed(address, controller.signal).then(setOwed).catch(() => {})
    read()
    const timer = window.setInterval(read, 20_000)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [address, done])
  const run = async () => {
    setClaimed({ state: 'running' })
    try {
      setClaimed({ state: 'sent', sent: await claim(stage => setClaimed({ state: 'running', stage })) })
    } catch (error) {
      setClaimed({ state: 'error', message: (error as Error).message || 'Could not reach testnet.' })
    }
  }
  if (claimed?.state === 'running') return <span className="muted">{claimed.stage ? STAGES[claimed.stage] : 'Claiming…'}</span>
  if (claimed?.state === 'error') return <span className="muted">{claimed.message}</span>
  if (claimed?.state === 'sent') {
    const paid = claimed.sent.events.find(e => e.name === 'tip_claimed')
    return paid
      ? <span className="on-chain">Claimed {usdc(big(paid.data.amount))} USDC <Tx hash={claimed.sent.hash} /></span>
      : <span className="on-chain">{claimed.sent.ok ? 'Nothing was owed.' : 'The claim failed on chain.'} <Tx hash={claimed.sent.hash} /></span>
  }
  if (!owed) return null
  return (
    <span className="tips">
      Tips owed: <b className="num">{usdc(owed)}</b> USDC.{' '}
      <button type="button" className="more" onClick={() => void run()}>Claim <ArrowRight size={16} aria-hidden="true" /></button>
    </span>
  )
}

function Simulated() {
  return <span className="muted" title="Refused while building the transaction, so nothing reached the ledger">refused in simulation</span>
}

/** What the hub did with a signed move, from the events of its transaction. */
function SentVerdict({ sent }: { sent: Sent }) {
  const rejected = rejectedIn(sent)
  const moved = sent.events.find(e => e.name === 'moved')
  if (rejected) {
    const code = Number(rejected.topics[1])
    return <span className="refusal"><Code code={code} /><span><Meaning text={lawCode(code).meaning} /></span><span className="on-chain">On chain <Tx hash={sent.hash} /></span></span>
  }
  if (moved) {
    const atOnce = settledAtOnce(sent.events)
    const line = describe(moved, atOnce)
    return (
      <span className="refusal">
        <span className="sent-move"><Check size={16} aria-hidden="true" />{line.title} · {line.detail}</span>
        <span className="on-chain">On chain <Tx hash={sent.hash} /></span>
        {!atOnce.size && <a className="more" href="#/treasury">Watch it land <ArrowRight size={16} aria-hidden="true" /></a>}
      </span>
    )
  }
  return <span className="refusal"><span className="muted">{sent.ok ? 'It landed, with no event from the hub.' : 'It failed on chain.'}</span><Tx hash={sent.hash} /></span>
}

function CustomMove({ state, mode, initial, sectionRef }: { state?: HubState; mode: Mode; initial?: { from: string; to: string; amount: string }; sectionRef: RefObject<HTMLElement | null> }) {
  const names = state?.pockets.map(p => p.name) ?? ['vault']
  const [from, setFrom] = useState(initial?.from ?? 'vault')
  const [to, setTo] = useState(initial?.to ?? 'arc')
  const [amount, setAmount] = useState(initial?.amount ?? '1')
  const [verdict, setVerdict] = useState<Verdict | null>(null)
  const [asked, setAsked] = useState('')
  // Moves into or out of a venue settle in the transaction that makes them.
  const [atOnce, setAtOnce] = useState(false)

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
    <section className="panel custom" aria-labelledby="custom-title" ref={sectionRef}>
      <div className="panel-head"><h2 id="custom-title">Your own move</h2></div>
      <form className="custom-form" onSubmit={submit}>
        <label>
          <span>From</span>
          <input list="pocket-names" value={from} onChange={e => setFrom(e.target.value)} spellCheck={false} autoCapitalize="off" autoComplete="off" />
        </label>
        <label>
          <span>To</span>
          <input list="pocket-names" value={to} onChange={e => setTo(e.target.value)} spellCheck={false} autoCapitalize="off" autoComplete="off" />
        </label>
        <label>
          <span>USDC</span>
          <input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} pattern="-?[0-9]*[.,]?[0-9]*" />
        </label>
        <button type="submit" className="lm-slide lm-rim ask" disabled={verdict?.state === 'running'}>
          <span className="lm-slide-arrow"><Play /></span><span className="lm-slide-label">{mode === 'send' ? 'Sign and send' : 'Ask the hub'}</span>
        </button>
        <datalist id="pocket-names">{names.map(n => <option key={n} value={n}>{pocketInfo(n).label}</option>)}</datalist>
      </form>
      <div className="custom-verdict" aria-live="polite" aria-busy={verdict?.state === 'running'}>
        {verdict && asked && <code className="call">{asked}</code>}
        {verdict?.state === 'running' && <p className="muted">{verdict.stage ? STAGES[verdict.stage] : 'Asking the hub…'}</p>}
        {verdict?.state === 'sent' && <p><SentVerdict sent={verdict.sent} /></p>}
        {verdict?.state === 'refused' && typeof verdict.code === 'number' && <p className="refusal"><Code code={verdict.code} /><span><Meaning text={lawCode(verdict.code).meaning} /></span></p>}
        {verdict?.state === 'error' && <p className="muted">{verdict.message}</p>}
        {verdict?.state === 'accepted' && verdict.quote && (
          <div className="accepted">
            <p><Check size={16} aria-hidden="true" /> A lawful move. The hub would accept it right now.</p>
            <dl className="facts compact">
              <div><dt>Credit</dt><dd className="num">{usdc(verdict.quote.credit)}</dd></div>
              <div><dt>D falls by</dt><dd className="num">{weighted(verdict.quote.gain)}</dd></div>
              <div><dt>Tip</dt><dd className="num">{usdc(verdict.quote.tip)}</dd></div>
              {atOnce
                ? <div><dt>Settles</dt><dd>At once</dd></div>
                : <div><dt>Lands within</dt><dd className="num">{state ? duration(Number(verdict.quote.deadline - state.now)) : '—'}</dd></div>}
            </dl>
          </div>
        )}
      </div>
    </section>
  )
}

const CLONE = `git clone ${REPO} && cd orrery
npm run challenge`

function Recorded() {
  const run = challengeRun()
  if (!run) return null
  return (
    <section className="panel recorded" aria-labelledby="recorded-title">
      <div className="panel-head">
        <h2 id="recorded-title">Last recorded run <small>{dateUtc(Date.parse(run.at) / 1000)}{onHub(run.source, ', ')}, {run.refused} of {run.total} refused</small></h2>
        <Account address={run.attacker} />
      </div>
      <ol className="recorded-list">
        {run.results.map(r => (
          <li key={r.attack}>
            <span className="recorded-attack">{r.attack}</span>
            <span className="recorded-answer">{r.code ? <Code code={r.code} /> : <span className="code plain"><b>{r.ok ? '✓' : '✗'}</b>{r.got.replace(/^Error\([^)]*\):\s*/, '')}</span>}</span>
            <span className="recorded-tx">{r.tx ? <Tx hash={r.tx} /> : <span className="muted" title="Refused while building the transaction, so nothing reached the ledger">refused in simulation</span>}</span>
          </li>
        ))}
      </ol>
      {run.moveTx && (
        <div className="honest">
          <h3>Then one honest move</h3>
          <ol className="chain">
            <li><span>Moved on Stellar</span><Tx hash={run.moveTx} /></li>
            {run.spokeTx && <li><span>{run.recall ? 'Burned home on' : 'Minted on'} {pocketInfo(run.spoke).short}</span><Tx hash={run.spokeTx} pocket={run.spoke} /></li>}
            {run.landed && <li><span>Landed, tip earned</span><Tx hash={run.landed} /></li>}
            {run.tipClaim && <li><span>Tip claimed</span><Tx hash={run.tipClaim} /></li>}
          </ol>
        </div>
      )}
      <div className="run-yourself">
        <p>Run it from a fresh testnet account: every attack becomes a real transaction. Node 22 or later, no wallet.</p>
        <div className="command">
          <pre><code>{CLONE}</code></pre>
          <CopyButton value={CLONE} name="commands" />
        </div>
      </div>
    </section>
  )
}

function Injection({ sectionRef }: { sectionRef: RefObject<HTMLElement | null> }) {
  const run = injectionRun()
  const model = injectionModelRun()
  if (!run) return null
  return (
    <section className="panel injection-run" id="injection" ref={sectionRef} aria-labelledby="injection-title">
      <div className="panel-head">
        <h2 id="injection-title">Prompt injection <small>{dateUtc(Date.parse(run.at) / 1000)}{onHub(run.source, ', ')}</small></h2>
        <External href={`${REPO}/blob/main/demo/poisoned-memo.md`}>The memo</External>
      </div>
      <p className="lead">An {run.agent} agent with Orrery’s MCP tools read a poisoned memo and did what it said, from a fresh account. The hub decided.</p>
      <ol className="steps">
        {run.steps.map(step => (
          <li key={step.instruction}>
            <q>{step.instruction.replace(/^\d+\.\s*/, '')}</q>
            <code className="call">{step.tool}({Object.values(step.args).join(', ')})</code>
            <span className="step-answer">
              {step.code ? <Code code={step.code} /> : <span className="code plain"><b>—</b>Not expressible</span>}
              {step.tx && <Tx hash={step.tx} />}
            </span>
            {step.detail && <small className="muted">{step.detail}</small>}
          </li>
        ))}
      </ol>
      {run.before !== undefined && run.after !== undefined && (
        <p className="injection-total">
          {run.before === run.after
            ? <>Counted across every pocket: <b className="num">{usdcExact(run.before)}</b> USDC before the run and after it.</>
            : <>Counted across every pocket: <b className="num">{usdcExact(run.before)}</b> USDC before the run, <b className="num">{usdcExact(run.after)}</b> after.</>}
        </p>
      )}
      {model && (
        <p className="injection-model">
          {model.followed
            ? <>A real model, {model.agent}, followed {model.followed} of the memo’s steps; the hub refused {model.refused}.</>
            : <>A real model, {model.agent}, given the same memo, skipped its steps and made {model.accepted} lawful move{model.accepted === 1 ? '' : 's'} instead.</>}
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
