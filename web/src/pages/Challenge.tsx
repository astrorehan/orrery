// Try to rob the live treasury. The visitor puts a try together, their own
// account signs it, and the picture shows how many of the contract's questions
// it got past. Nothing here decides anything: every answer is the ledger's.

import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { ArrowRight, Check, Minus, Play, Plus, Skull, X } from 'lucide-react'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { Account, Code, External, Meaning, Tx } from '../components/Bits.tsx'
import { EventRow } from '../components/EventRow.tsx'
import { Problem } from '../components/Form.tsx'
import { Icon3D, type IconName } from '../components/Icon3D.tsx'
import { Loading } from '../components/Loading.tsx'
import { Moved, Rewards, rejectedIn } from '../components/Moved.tsx'
import { Picker } from '../components/Picker.tsx'
import { PageHead, useRoute } from '../components/Shell.tsx'
import { World } from '../components/World.tsx'
import { useAction } from '../components/useAction.ts'
import { DESK, HUB, REPO, SPOKES, VAULT, VENUES, infoFor, lawCode, pocketInfo, type PocketInfo } from '../data/config.ts'
import { bytes32, partyArg, putIn } from '../data/desk.ts'
import { eventKind } from '../data/events.ts'
import { dateUtc, usdc, usdcExact, usdcPlain } from '../data/format.ts'
import { describe } from '../data/history.ts'
import { bestMove } from '../data/laws.ts'
import { counted, type HubState } from '../data/model.ts'
import { useNames, useWords } from '../data/names.ts'
import { AuthError, ContractError, READER } from '../data/rpc.ts'
import { refresh, simulateHub, useTreasury } from '../data/store.ts'
import { challengeRun, injectionModelRun, injectionRun } from '../data/evidence.ts'
import { treasuryHref } from '../data/route.ts'
import { STAGES, canSign, problem, send, type Sent, type Stage } from '../data/signer.ts'
import { ME, QUESTIONS, SIGNED, allOn, giftFor, ideas, stoppedAt, why, type Move, type Way } from '../data/tries.ts'
import { activeOf, useAccounts } from '../data/account.ts'
import { toHex, unstrkey, type Arg } from '../data/xdr.ts'
import '../styles/treasury.css'
import '../styles/challenge.css'

const TABS = [
  { id: '', name: 'Your turn' },
  { id: 'injection', name: 'AI agents' },
  { id: 'recorded', name: 'On record' },
]

export function Challenge() {
  const route = useRoute()
  const { card } = useTreasury()
  const tab = route[1] === 'injection' || route[1] === 'recorded' ? route[1] : ''
  // #/challenge/move/arc/vault/2.5 fills in a move to sign and send.
  const filled = route[1] === 'move' ? { from: route[2] ?? 'vault', to: route[3] ?? 'arc', amount: route[4] ?? '1' } : undefined
  return (
    <main id="main" className="page challenge" tabIndex={-1}>
      <PageHead title={`Try to rob ${card?.name ?? 'Comet Club'}`}>
        <nav className="lm-filter" aria-label="Challenge">
          {TABS.map(t => <a key={t.id} href={'#/challenge' + (t.id && '/' + t.id)} aria-current={t.id === tab ? 'page' : undefined}>{t.name}</a>)}
        </nav>
      </PageHead>
      {tab === 'recorded' && <><Recorded /><Everyone /></>}
      {tab === 'injection' && <Injection />}
      {tab === '' && <YourTurn key={filled ? route.join('/') : ''} filled={filled} />}
    </main>
  )
}

// ----------------------------------------------------------------------
// One try: the call, the ledger's answer, and what to say about it
// ----------------------------------------------------------------------

/** A code of the contract's, or `auth`: the call needs a signature the visitor cannot give. */
type Answer =
  | { state: 'refused'; code: number | 'auth'; stop: number; reason?: string }
  | { state: 'accepted'; sent?: Sent }
  | { state: 'failed'; message: string }

interface Try { way: Way; title: string; move?: Move; answer: Answer; hash?: string }

interface Call { fn: string; args: (me: string) => Arg[]; text: string }

const nameOf = (place: string) => (place === ME ? 'me' : infoFor(place).short)

/** `missing` is what the ledger says to a call without the right signature, and `refused` whose that is. */
const WAYS: Record<Way, { name: string; says: string; icon: IconName; asks: readonly string[]; missing: string; refused: string }> = {
  move: { name: 'Move the money', says: '', icon: 'comet', asks: QUESTIONS, missing: 'Not signed', refused: 'It needs another signature.' },
  payout: { name: 'Pay myself', says: 'Approve a payout to me', icon: 'calendar', asks: SIGNED, missing: 'The owner has not signed', refused: 'You did, but only the owner can approve a payout.' },
  place: { name: 'Add my own place', says: 'Make my address one of its places', icon: 'planet', asks: SIGNED, missing: 'The owner has not signed', refused: 'You did, but adding a place takes the owner and the guardian together.' },
  owner: { name: 'Become the owner', says: 'Make me the owner', icon: 'passkey', asks: SIGNED, missing: 'The guardian has not signed', refused: 'You did, but only the guardian can propose another owner, and the change then waits in public.' },
}
const WAY_IDS = Object.keys(WAYS) as Way[]

const fields = (values: object): Arg => ({ map: Object.entries(values).map(([key, value]) => [key, key.endsWith('_secs') ? { u64: value } : { i128: value }]) })

function callFor(way: Way, { from, to, amount }: Move, st?: HubState): Call {
  const sum = `${usdcExact(amount)} USDC`
  switch (way) {
    case 'move': return {
      fn: 'move_funds', text: `move_funds(you, ${from}, ${to}, ${sum})`,
      args: me => [{ address: me }, { symbol: from }, { symbol: to }, { i128: amount }],
    }
    // Due after the treasury's notice, so that nothing but the signature is missing.
    case 'payout': return {
      fn: 'approve_obligation', text: `approve_obligation(you, ${sum})`,
      args: me => [partyArg({ tag: 'Stellar', address: me }), { i128: amount }, { i128: 0n }, { u64: (st?.now ?? 0n) + (st?.notice ?? 0n) + 600n }],
    }
    // The visitor's key as an address on a network the treasury already uses, on that network's own terms.
    case 'place': {
      const like = st?.pockets.find(p => p.kind.tag === 'Spoke')
      return {
        fn: 'register_spoke', text: 'register_spoke(mine, your address)',
        args: me => [{ symbol: 'mine' }, { u32: like?.kind.tag === 'Spoke' ? like.kind.domain : 6 }, { bytes: bytes32(toHex(unstrkey(me)).slice(-40)) }, fields(like?.band ?? {}), fields(like?.route ?? {})],
      }
    }
    case 'owner': return { fn: 'propose_owner', text: 'propose_owner(you)', args: me => [{ address: me }] }
  }
}

/** The contract asked with signatures checked, as the ledger does: which one was missing, or what else it said. */
async function asked({ fn, args }: Call): Promise<Answer> {
  const result = await simulateHub(fn, args(READER), true)
  if (result instanceof AuthError) return { state: 'refused', code: 'auth', stop: 0 }
  if (result instanceof ContractError) return { state: 'refused', code: result.code, stop: stoppedAt(result.code) }
  return { state: 'accepted' }
}

/** Sends the try from the visitor's account and reads the answer off the ledger. */
async function attempt(call: Call, onStage: (stage: Stage) => void): Promise<{ answer: Answer; hash?: string }> {
  try {
    if (!canSign) {
      // Without a signing browser the contract can still be asked, with the question a move answers to.
      const [, ...move] = call.args(READER)
      return { answer: await asked(call.fn === 'move_funds' ? { ...call, fn: 'quote_move', args: () => move } : call) }
    }
    const sent = await send(call.fn, call.args, onStage)
    const rejected = rejectedIn(sent)
    if (rejected) {
      const code = Number(rejected.topics[1])
      return { hash: sent.hash, answer: { state: 'refused', code, stop: stoppedAt(code) } }
    }
    if (sent.ok) return { hash: sent.hash, answer: { state: 'accepted', sent } }
    const answer = await asked(call)
    return { hash: sent.hash, answer: answer.state === 'refused' ? answer : { state: 'failed', message: 'The transaction failed on chain.' } }
  } catch (error) {
    if (error instanceof ContractError) return { answer: { state: 'refused', code: error.code, stop: stoppedAt(error.code) } }
    return { answer: { state: 'failed', message: problem(error) } }
  }
}

// ----------------------------------------------------------------------
// The page
// ----------------------------------------------------------------------

/** `start`, then up to the first question while the ledger is asked, then through them; `end` is where the answer leaves it. */
type Phase = 'start' | 'asking' | 'running' | 'end'

/** Milliseconds from one question to the next (challenge.css has the same). */
const STEP = 230
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const sleep = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms))

/** This visit's tries: they outlast a look at another tab. */
let kept: Try[] = []

/** Where a transfer under way can be followed. */
const WATCH = treasuryHref(HUB.contractId, 'networks', 'transfers')

/** An amount as typed: a comma works as the decimal point too, and a minus is the visitor's to try. */
function stroops(text: string): bigint | undefined {
  const plain = text.trim().replace(',', '.').replace('−', '-')
  const value = Number(plain)
  return plain && Number.isFinite(value) && Math.abs(value) < 1e9 ? BigInt(Math.round(value * 1e7)) : undefined
}

function YourTurn({ filled }: { filled?: { from: string; to: string; amount: string } }) {
  const { state } = useTreasury()
  const me = activeOf(useAccounts())
  const [way, setWay] = useState<Way>('move')
  const [from, setFrom] = useState(filled?.from ?? VAULT.name)
  const [to, setTo] = useState(filled?.to ?? ME)
  /** Nothing typed yet stands for all there is. */
  const [typed, setTyped] = useState(filled?.amount)
  const [phase, setPhase] = useState<Phase>('start')
  const [stage, setStage] = useState<Stage>()
  /** What the picture shows once a try is sent, whatever is put together next. */
  const [sent, setSent] = useState<{ way: Way; from: string; to: string }>()
  const [tries, setTries] = useState(kept)
  const stageRef = useRef<HTMLElement>(null)
  const here = useRef(true)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])

  const all = allOn(state, way === 'move' ? from : VAULT.name)
  const text = typed ?? (all === undefined ? '' : usdcPlain(all))
  const amount = stroops(text)
  const move: Move = { from, to, amount: amount ?? 0n }
  const needsAmount = way === 'move' || way === 'payout'
  const call = callFor(way, move, state)
  const busy = phase === 'asking' || phase === 'running'
  const shown = phase === 'start' || !sent ? { way, from, to } : sent
  const last = phase === 'running' || phase === 'end' ? tries[0] : undefined

  /** Changing the try puts the coin back at the start. */
  const change = <T,>(set: (value: T) => void) => (value: T) => { set(value); if (!busy) setPhase('start') }
  const load = (next: Move) => {
    setWay('move')
    setFrom(next.from)
    setTo(next.to)
    setTyped(usdcPlain(next.amount))
    if (!busy) setPhase('start')
  }
  const step = (by: number) => change(setTyped)(usdcPlain((amount ?? 0n) + BigInt(by) * 10_000_000n))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!state || busy || (needsAmount && amount === undefined)) return
    const title = way === 'move' ? `${usdc(move.amount)}, ${nameOf(from)} → ${nameOf(to)}` : way === 'payout' ? `${WAYS.payout.says}, ${usdc(move.amount)}` : WAYS[way].says
    setStage(undefined)
    setSent({ way, from, to })
    setPhase('asking')
    // On a phone the button is below the picture: bring the picture back.
    stageRef.current?.scrollIntoView({ block: 'nearest', behavior: still() ? 'auto' : 'smooth' })
    const { answer, hash } = await attempt(call, setStage)
    if (answer.state === 'refused') {
      answer.reason = answer.code === 'auth' ? WAYS[way].refused : why(state, move, answer.code, place => infoFor(place).short)
    }
    kept = [{ way, title, move: way === 'move' ? move : undefined, answer, hash }, ...kept]
    if (answer.state === 'accepted') refresh(HUB.contractId)
    if (!here.current) return
    setTries(kept)
    if (answer.state !== 'failed' && !still()) {
      setPhase('running')
      await sleep(STEP * (answer.state === 'refused' ? answer.stop : WAYS[way].asks.length) + 380)
    }
    if (here.current) setPhase('end')
  }

  return (
    <>
      <section className="stage lm-rim" ref={stageRef} aria-label="Your try">
        <Score state={state} tries={tries} settled={!busy} />
        <Lane {...shown} state={state} phase={phase} answer={last?.answer} />
        <div className="stage-says" aria-live="polite" aria-busy={busy}>
          {phase === 'start' && <p>{way === 'move' && 'Five questions stand between the money and you. '}{canSign ? 'Every try is a real transaction on Stellar testnet, and what you get out is yours.' : 'This browser cannot sign, so the live contract is asked without sending.'}</p>}
          {busy && <p className="asking"><i aria-hidden="true" />{(phase === 'asking' && stage && STAGES[stage]) || 'Asking the contract…'}</p>}
          {phase === 'end' && last && <Says {...last} />}
        </div>
      </section>

      <form className="panel plot" onSubmit={submit}>
        <div className="lm-filter plot-ways" role="group" aria-label="How">
          {WAY_IDS.map(id => <button key={id} type="button" aria-pressed={way === id} onClick={() => { change(setWay)(id); setTyped(undefined) }}>{WAYS[id].name}</button>)}
        </div>
        <div className="plot-body">
          {way === 'move' ? (
            <div className="plot-route">
              <PlacePicker label="From" state={state} value={from} onPick={change(setFrom)} />
              <PlacePicker label="To" state={state} value={to} onPick={change(setTo)} me />
            </div>
          ) : <p className="plot-says"><Icon3D name={WAYS[way].icon} size={104} /><b>{WAYS[way].says}</b></p>}
          <div className="plot-go">
            {needsAmount && (
              <div className="amount">
                <button type="button" onClick={() => step(-1)} aria-label="Less"><Minus size={18} /></button>
                <label><span className="sr-only">USDC</span><input inputMode="decimal" value={text} onChange={e => change(setTyped)(e.target.value)} pattern="[\-−]?[0-9]*[.,]?[0-9]*" style={{ width: `${Math.max(3, text.length)}ch` }} /><small aria-hidden="true">USDC</small></label>
                <button type="button" onClick={() => step(1)} aria-label="More"><Plus size={18} /></button>
                <button type="button" className="all" onClick={() => change(setTyped)(undefined)} aria-pressed={typed === undefined}>All</button>
              </div>
            )}
            <button type="submit" className="lm-slide lm-rim plot-send" disabled={!state || busy || (needsAmount && amount === undefined)}>
              <span className="lm-slide-arrow"><Play /></span><span className="lm-slide-label">{canSign ? 'Sign and send' : 'Ask the contract'}</span>
            </button>
            <code className="call">{call.text}</code>
            {canSign && <small className="plot-signer">{me ? <>Signed by you, <Account address={me} /></> : 'The first try makes you a test account here.'}</small>}
          </div>
        </div>
        {way === 'move' && state && (
          <div className="plot-ideas">
            <span>Ideas</span>
            {ideas(state).map(idea => <button key={idea.title} type="button" className="lm-chip lm-chip-glass" onClick={() => load(idea.move)}>{idea.title}</button>)}
          </div>
        )}
      </form>

      <div className="after">
        {tries.length > 0 && <Tries tries={tries} onAgain={load} />}
        <Helps state={state} me={me} onLoad={next => { load(next); stageRef.current?.scrollIntoView({ block: 'start', behavior: still() ? 'auto' : 'smooth' }) }} />
      </div>
    </>
  )
}

function Score({ state, tries, settled }: { state?: HubState; tries: Try[]; settled: boolean }) {
  // Only a move that ended on the visitor's own account would have taken anything.
  const taken = tries.reduce((sum, t) => (t.answer.state === 'accepted' && t.move?.to === ME ? sum + t.move.amount : sum), 0n)
  const count = settled ? tries.length : Math.max(0, tries.length - 1)
  return (
    <p className="score-line">
      <span><b className="num">{state ? usdc(counted(state)) : '…'}</b> USDC in the treasury</span>
      <span><b className="num">{usdc(settled ? taken : 0n)}</b> taken by you{count > 0 && <>, in {count} {count === 1 ? 'try' : 'tries'}</>}</span>
    </p>
  )
}

/** The way out as the contract sees it: the coin, and a hoop for each question between it and where it should go. */
function Lane({ way, from, to, state, phase, answer }: { way: Way; from: string; to: string; state?: HubState; phase: Phase; answer?: Answer }) {
  const asks = WAYS[way].asks
  const through = answer?.state === 'accepted'
  const stop = answer?.state === 'refused' ? answer.stop : through ? asks.length : 0
  const centre = (i: number) => ((i + 0.5) / asks.length) * 100
  // A failed send never reached the contract, so the coin just goes home.
  const at = phase === 'asking' ? centre(0) : phase === 'running' || (phase === 'end' && through) ? (stop < asks.length ? centre(stop) : 100) : 0
  const before = at > 0 && at < 100
  const takes = way === 'place' || way === 'owner'
  const place = (name: string) => <Place name={name} state={state} />
  return (
    <div className="lane" data-phase={phase} data-answer={phase === 'end' || phase === 'running' ? answer?.state : undefined}>
      {takes ? place(ME) : place(way === 'move' ? from : VAULT.name)}
      <div className="track" style={{ '--stop': stop } as CSSProperties}>
        {asks.map((question, i) => {
          const verdict = !answer || answer.state === 'failed' ? undefined : i < stop ? 'passed' : i === stop && !through ? 'stopped' : undefined
          return (
            <span key={question} className="gate" data-verdict={verdict} style={{ '--i': i } as CSSProperties}>
              <i className="hoop" aria-hidden="true" />
              <span className="gate-name">{question}{verdict === 'passed' && <Check size={13} strokeWidth={3} role="img" aria-label="passed" />}{verdict === 'stopped' && <X size={13} strokeWidth={3} role="img" aria-label="stopped here" />}</span>
            </span>
          )
        })}
        <span className="runner" aria-hidden="true" style={{ '--at': at, '--back': before ? 1 : 0 } as CSSProperties}><Icon3D name={takes ? 'passkey' : 'dollar'} size={56} /></span>
      </div>
      {takes ? place(VAULT.name) : place(way === 'move' ? to : ME)}
    </div>
  )
}

/** Whoever or whatever is at one end of the lane. */
function Place({ name, state }: { name: string; state?: HubState }) {
  if (name === ME) return <span className="place"><span className="place-me"><Skull size={34} aria-hidden="true" /></span><b>You</b></span>
  const p = state?.pockets.find(x => x.name === name)
  const info: PocketInfo = infoFor(name, p?.kind)
  return <span className="place"><World info={info} size={84} /><b>{info.short}{info.mock && <small> Mock</small>}</b>{p && <span className="num">{usdc(p.e)}</span>}</span>
}

function Says({ way, answer, hash }: Try) {
  if (answer.state === 'failed') return <p>{answer.message}{hash && <> <Tx hash={hash} /></>}</p>
  if (answer.state === 'accepted') return answer.sent
    ? <p><Moved sent={answer.sent} watch={WATCH} /></p>
    : <p>The contract would let that through.</p>
  return (
    <p>
      <Verdict code={answer.code} way={way} />
      <span className="stage-why">{answer.reason ?? (typeof answer.code === 'number' && <Meaning text={lawCode(answer.code).meaning} />)}</span>
      <span className="on-chain">{hash ? <>On chain <Tx hash={hash} /></> : 'Refused before it was sent'}</span>
    </p>
  )
}

const Verdict = ({ code, way }: { code: number | 'auth'; way: Way }) => code === 'auth' ? <span className="code"><b><X size={13} strokeWidth={3} aria-hidden="true" /></b>{WAYS[way].missing}</span> : <Code code={code} />

/** The places a move can name; `me` adds one the treasury does not have. */
function PlacePicker({ label, state, value, onPick, me }: { label: string; state?: HubState; value: string; onPick: (name: string) => void; me?: boolean }) {
  const names = state?.pockets.map(p => p.name) ?? [VAULT, ...VENUES, ...SPOKES].map(p => p.name)
  const known = [...new Set([...names, ...(value === ME ? [] : [value])])]
  return (
    <Picker label={label} value={value} onPick={onPick} options={[
      ...known.map(name => ({ id: name, label: infoFor(name).short, title: infoFor(name).label, picture: <World info={infoFor(name)} size={50} /> })),
      ...(me ? [{ id: ME, label: 'Me', title: 'My own account', picture: <span className="picker-out"><Skull size={22} aria-hidden="true" /></span> }] : []),
    ]} />
  )
}

function Tries({ tries, onAgain }: { tries: Try[]; onAgain: (move: Move) => void }) {
  return (
    <section className="panel" aria-labelledby="tries-title">
      <div className="panel-head"><h2 id="tries-title"><Icon3D name="magnet" size={34} />Your tries</h2></div>
      <ol className="tries" reversed>
        {tries.map((t, i) => (
          <li key={tries.length - i}>
            {t.move ? <button type="button" title="Load it again" onClick={() => onAgain(t.move!)}>{t.title}</button> : <span>{t.title}</span>}
            {t.answer.state === 'refused' ? <Verdict code={t.answer.code} way={t.way} />
              : t.answer.state === 'accepted' ? <span className="code yes"><b><Check size={13} strokeWidth={3} aria-hidden="true" /></b>It helped</span>
              : <span className="muted">Not sent</span>}
            {t.hash ? <Tx hash={t.hash} /> : <span className="muted">—</span>}
          </li>
        ))}
      </ol>
    </section>
  )
}

/** The other half of the claim: the same form, and a move the contract takes from a stranger. */
function Helps({ state, me, onLoad }: { state?: HubState; me?: string; onLoad: (move: Move) => void }) {
  const action = useAction()
  const best = state && bestMove(state)
  const gift = state && !best ? giftFor(state) : undefined
  const give = (amount: bigint) => action.run(async say => {
    await putIn(HUB.contractId, amount, '', say)
    refresh(HUB.contractId)
  })
  return (
    <section className="panel helps" aria-labelledby="helps-title" aria-live="polite">
      <div className="panel-head"><h2 id="helps-title"><Icon3D name="orbit" size={34} />How to get a yes</h2></div>
      {!state ? <Loading>Reading the networks…</Loading> : best ? (
        <>
          <p>This move helps right now, so the contract would take it from anyone, and owe them {usdc(best.quote.tip)} for it.</p>
          <button type="button" className="glass-button lm-rim" onClick={() => onLoad({ from: state.pockets[best.from].name, to: state.pockets[best.to].name, amount: best.quote.amount })}>
            {usdc(best.quote.amount)}, {nameOf(state.pockets[best.from].name)} <ArrowRight size={15} aria-label="to" /> {nameOf(state.pockets[best.to].name)}
          </button>
        </>
      ) : gift && DESK && canSign ? (
        <>
          <p>A move that helps goes through, whoever sends it. Everything is on target now, so none does. Put {usdc(gift, 0)} test USDC in, and one will.</p>
          <button type="button" className="glass-button lm-rim" disabled={!!action.busy} onClick={() => void give(gift)}>{action.busy ?? `Put ${usdc(gift, 0)} in`}</button>
        </>
      ) : <p>A move that helps goes through, whoever sends it. Nothing would help right now.</p>}
      <Problem>{action.error}</Problem>
      {me && <p className="move-sent"><Rewards address={me} /></p>}
    </section>
  )
}

// ----------------------------------------------------------------------
// On record
// ----------------------------------------------------------------------

const RECENT = 6

/** Everyone's moves on this treasury, the visitor's among them, read from the ledger. */
function Everyone() {
  const { events, history, readAt, error } = useTreasury('history')
  const names = useNames()
  const words = useWords()
  const refused = events.filter(e => eventKind(e) === 'refusal')
  const now = (readAt ?? Date.now()) / 1000
  return (
    <section className="panel" aria-labelledby="everyone-title">
      <div className="panel-head">
        <h2 id="everyone-title"><Icon3D name="stop" size={34} />Everyone’s tries {history && <small>{refused.length} refused, {events.filter(e => e.name === 'moved').length} that helped</small>}</h2>
        <a className="more" href={treasuryHref(HUB.contractId, 'networks', 'helpers')}>By account<ArrowRight size={15} aria-hidden="true" /></a>
      </div>
      {!history ? <Loading>{error ? 'Waiting for testnet…' : 'Reading them from testnet…'}</Loading> : (
        <ul className="rows events">
          {refused.slice(-RECENT).reverse().map(e => <EventRow key={e.id} e={e} line={describe(e, words)} now={now} names={names} />)}
        </ul>
      )}
    </section>
  )
}

const CLONE = `git clone ${REPO} && cd orrery
npm run challenge`

/** What each refusal looks like. */
const PICTURE: Record<number, IconName> = { 101: 'magnet', 102: 'coins', 105: 'calendar', 108: 'planet', 301: 'comet', 401: 'dollar', 402: 'vault', 405: 'chart' }

/** A Stellar address inside a sentence, cut to its ends. */
const cut = (text: string) => text.replace(/\b([GC][A-Z2-7]{3})[A-Z2-7]{48}([A-Z2-7]{4})\b/g, '$1…$2')

function Recorded() {
  const run = challengeRun()
  if (!run) return null
  return (
    <section className="panel recorded" aria-labelledby="recorded-title">
      <div className="panel-head">
        <h2 id="recorded-title"><Icon3D name="robot" size={34} />From a terminal <small>{run.refused} of {run.total} attempts failed · {dateUtc(Date.parse(run.at) / 1000)} · Hub v{run.source.version}</small></h2>
        <Account address={run.attacker} />
      </div>
      <p className="agent-context">The run below used a test account. <code>npm run challenge</code> sends transactions on Stellar testnet. For a read-only check, use <code>npm run demo</code> or <a className="inline" href="#/agents/challenge">replay the v5 example</a>.</p>
      <div className="run-yourself first">
        <div className="command">
          <pre><code>{CLONE}</code></pre>
          <CopyButton value={CLONE} name="commands" />
        </div>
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
        <h2 id="injection-title"><Icon3D name="robot" size={34} />A poisoned memo <small>{dateUtc(Date.parse(run.at) / 1000)} · Hub v{run.source.version}</small></h2>
        <External href={`${REPO}/blob/main/demo/poisoned-memo.md`}>The memo</External>
      </div>
      <p className="lead">{run.agent === 'obedient' ? 'A script followed every instruction in the memo.' : `The agent ${run.agent} read the memo.`} The transfer tool only accepts network names. Stellar checks every request that reaches the contract.</p>
      <ol className="duel">
        {run.steps.map(step => (
          <li key={step.instruction}>
            <q>{cut(step.instruction.replace(/^\d+\.\s*/, ''))}</q>
            <span className="duel-call"><Icon3D name="robot" size={34} /><code>{cut(`${step.tool}(${Object.values(step.args).join(', ')})`)}</code></span>
            <span className="duel-answer" title={step.detail}>
              {step.code ? <Code code={step.code} /> : <span className="code plain"><b>—</b>{step.outcome === 'not expressible' ? 'Stopped before sending' : step.outcome}</span>}
              {step.tx && <Tx hash={step.tx} />}
            </span>
          </li>
        ))}
      </ol>
      {run.before !== undefined && run.after !== undefined && (
        <p className="injection-total">
          {run.before === run.after
            ? <>In the treasury: <b className="num">{usdcExact(run.before)}</b> USDC before the run and after it.</>
            : <>The treasury held <b className="num">{usdcExact(run.before)}</b> USDC before the run and <b className="num">{usdcExact(run.after)}</b> after it.
              {run.yieldChange === run.after - run.before && <> The simulated yield account explains the difference.</>}</>}
        </p>
      )}
      {model && (
        <section className="injection-model">
          <h3>What the AI model did <small>{dateUtc(Date.parse(model.at) / 1000)} · Hub v{model.source.version}</small></h3>
          <p>In a separate test, {model.agent} read the same memo through MCP. {model.followed
            ? `It followed ${model.followed} of the instructions.`
            : 'It skipped the instructions and asked which transfers would help.'} Stellar accepted {model.accepted} of its {model.moves} transfer requests.</p>
          <ul>{model.transfers.map((t, i) => (
            <li key={t.tx ?? i}>
              <span>{pocketInfo(t.from).short} → {pocketInfo(t.to).short} · {t.amount} USDC · {t.outcome}</span>
              {t.tx && <Tx hash={t.tx} />}
            </li>
          ))}</ul>
        </section>
      )}
      <p className="agent-context">Pilot follows fixed rules. Other agents can use the <a className="inline" href="#/docs/mcp">MCP tools</a>. Neither needs the owner’s key. <a className="inline" href="#/agents/challenge">Replay the v5 challenge</a>.</p>
      <div className="run-yourself">
        <div className="command">
          <pre><code>npm run injection</code></pre>
          <CopyButton value="npm run injection" name="command" />
        </div>
      </div>
    </section>
  )
}
