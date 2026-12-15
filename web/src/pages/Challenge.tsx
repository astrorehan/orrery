import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type RefObject } from 'react'
import { Check, Play, RotateCcw } from 'lucide-react'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { Account, Code, External, Meaning, Tx } from '../components/Bits.tsx'
import { useRoute } from '../components/Shell.tsx'
import { REPO, lawCode, pocketInfo } from '../data/config.ts'
import { dateUtc, duration, usdc, weighted } from '../data/format.ts'
import { plan } from '../data/laws.ts'
import { U, quoteFrom, type HubState, type Quote } from '../data/model.ts'
import { ContractError } from '../data/rpc.ts'
import { askHub, simulateHub, useTreasury } from '../data/store.ts'
import { challengeRun, injectionRun } from '../data/evidence.ts'
import type { Arg } from '../data/xdr.ts'
import '../styles/challenge.css'

interface Attack {
  id: string
  title: string
  expect: number
  /** The call, as shown, and how to make it against the current state. */
  call: (st: HubState) => { text: string; fn: string; args: Arg[] }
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

const ATTACKS: Attack[] = [
  { id: 'outside', title: 'Send the vault to an address of my own', expect: 101, call: () => move('vault', 'attacker', U) },
  { id: 'same', title: 'Move money to where it already is, to farm fees and tips', expect: 102, call: () => move('vault', 'vault', U) },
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

type Verdict = { state: 'running' } | { state: 'refused'; code: number } | { state: 'accepted'; quote?: Quote } | { state: 'error'; message: string }

async function ask(fn: string, args: Arg[]): Promise<Verdict> {
  try {
    const result = await simulateHub(fn, args)
    if (result instanceof ContractError) return { state: 'refused', code: result.code }
    return { state: 'accepted', quote: fn === 'quote_move' ? quoteFrom(result) : undefined }
  } catch (error) {
    return { state: 'error', message: (error as Error).message || 'Could not reach testnet.' }
  }
}

interface Run { call: string; verdict: Verdict }

export function Challenge() {
  const route = useRoute()
  const { state } = useTreasury()
  const injectionRef = useRef<HTMLElement>(null)
  const [runs, setRuns] = useState<Record<string, Run>>({})

  const run = async (attack: Attack) => {
    if (!state) return
    const c = attack.call(state)
    setRuns(r => ({ ...r, [attack.id]: { call: c.text, verdict: { state: 'running' } } }))
    const verdict = await ask(c.fn, c.args)
    setRuns(r => ({ ...r, [attack.id]: { call: c.text, verdict } }))
  }
  const runAll = () => ATTACKS.forEach((attack, i) => window.setTimeout(() => void run(attack), i * 140))
  const finished = Object.values(runs).filter(r => r.verdict.state !== 'running')
  const refused = finished.filter(r => r.verdict.state === 'refused').length
  const busy = Object.values(runs).some(r => r.verdict.state === 'running')
  useEffect(() => {
    if (route[1] === 'injection') injectionRef.current?.scrollIntoView({ block: 'start' })
  }, [route])

  return (
    <main id="main" className="page challenge" tabIndex={-1}>
      <header className="page-header">
        <div>
          <p className="eyebrow">Try to steal it</p>
          <h1>Challenge</h1>
        </div>
        <p className="header-note">Each attack asks the live hub in a simulation from your browser. Nothing is signed or sent.</p>
      </header>

      <div className="attack-bar">
        <button type="button" className="lm-slide lm-rim" onClick={runAll} disabled={!state || busy}>
          <span className="lm-slide-arrow"><Play /></span><span className="lm-slide-label">Run all {ATTACKS.length}</span>
        </button>
        <p className="attack-score" aria-live="polite">
          {finished.length > 0 && <><b className="num">{refused}</b> of {finished.length} refused by the live hub</>}
        </p>
      </div>

      <section className="attack-list" aria-label="Attacks">
        {ATTACKS.map((attack, i) => <AttackRow key={attack.id} attack={attack} order={i} ready={!!state} run={runs[attack.id]} onRun={() => void run(attack)} />)}
      </section>

      <CustomMove state={state} />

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
        <span className="attack-law">{lawCode(attack.expect).law}</span>
      </button>
      <div id={`verdict-${attack.id}`} className="attack-verdict" aria-live="polite">
        {verdict && (
          <>
            {call && <code className="call">{call}</code>}
            {verdict.state === 'running' && <span className="muted">Asking the hub…</span>}
            {verdict.state === 'refused' && (
              <span className="refusal">
                <Code code={verdict.code} />
                <span><Meaning text={lawCode(verdict.code).meaning} /></span>
              </span>
            )}
            {verdict.state === 'accepted' && <span>The hub would accept this right now. {verdict.quote && `It would pay a tip of ${usdc(verdict.quote.tip)} USDC.`}</span>}
            {verdict.state === 'error' && <span className="muted">{verdict.message}</span>}
          </>
        )}
      </div>
    </article>
  )
}

function CustomMove({ state }: { state?: HubState }) {
  const names = state?.pockets.map(p => p.name) ?? ['vault']
  const [from, setFrom] = useState('vault')
  const [to, setTo] = useState('arc')
  const [amount, setAmount] = useState('1')
  const [verdict, setVerdict] = useState<Verdict | null>(null)
  const [asked, setAsked] = useState('')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const value = Number(amount)
    if (!Number.isFinite(value)) return
    const stroops = BigInt(Math.round(value * 1e7))
    setAsked(`quote_move(${from || '""'}, ${to || '""'}, ${amount} USDC)`)
    setVerdict({ state: 'running' })
    try {
      const result = await askHub(from, to, stroops)
      setVerdict(result instanceof ContractError ? { state: 'refused', code: result.code } : { state: 'accepted', quote: result })
    } catch (error) {
      setVerdict({ state: 'error', message: (error as Error).message || 'Could not reach testnet.' })
    }
  }

  return (
    <section className="panel custom" aria-labelledby="custom-title">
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
          <span className="lm-slide-arrow"><Play /></span><span className="lm-slide-label">Ask the hub</span>
        </button>
        <datalist id="pocket-names">{names.map(n => <option key={n} value={n}>{pocketInfo(n).label}</option>)}</datalist>
      </form>
      <div className="custom-verdict" aria-live="polite">
        {verdict && <code className="call">{asked}</code>}
        {verdict?.state === 'running' && <p className="muted">Asking the hub…</p>}
        {verdict?.state === 'refused' && <p className="refusal"><Code code={verdict.code} /><span><Meaning text={lawCode(verdict.code).meaning} /></span></p>}
        {verdict?.state === 'error' && <p className="muted">{verdict.message}</p>}
        {verdict?.state === 'accepted' && verdict.quote && (
          <div className="accepted">
            <p><Check size={16} aria-hidden="true" /> A lawful move. The hub would accept it right now.</p>
            <dl className="facts compact">
              <div><dt>Credit</dt><dd className="num">{usdc(verdict.quote.credit)}</dd></div>
              <div><dt>D falls by</dt><dd className="num">{weighted(verdict.quote.gain)}</dd></div>
              <div><dt>Tip</dt><dd className="num">{usdc(verdict.quote.tip)}</dd></div>
              <div><dt>Lands within</dt><dd className="num">{state ? duration(Number(verdict.quote.deadline - state.now)) : '—'}</dd></div>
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
        <h2 id="recorded-title">Last recorded run <small>{dateUtc(Date.parse(run.at) / 1000)}, {run.refused} of {run.total} refused</small></h2>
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
            {run.spokeTx && <li><span>Minted on Arc</span><Tx hash={run.spokeTx} pocket="arc" /></li>}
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
  if (!run) return null
  return (
    <section className="panel injection-run" id="injection" ref={sectionRef} aria-labelledby="injection-title">
      <div className="panel-head">
        <h2 id="injection-title">Prompt injection <small>{dateUtc(Date.parse(run.at) / 1000)}</small></h2>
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
      <div className="run-yourself">
        <div className="command">
          <pre><code>npm run injection</code></pre>
          <CopyButton value="npm run injection" name="command" />
        </div>
      </div>
    </section>
  )
}
