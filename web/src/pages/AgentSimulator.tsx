import { useContext, useEffect, useState } from 'react'
import { ArrowRight, ArrowRightLeft, CheckCircle2, ChevronDown, CirclePause } from 'lucide-react'
import { ChainLogo } from '../components/ChainLogo.tsx'
import { World } from '../components/World.tsx'
import { infoFor, lawCode, pocketInfo } from '../data/config.ts'
import { clockUtc, usdcExact as money, weighted } from '../data/format.ts'
import { afterContribution } from '../data/agentActivity.ts'
import { standing, type HubState, type Pocket, type Quote } from '../data/model.ts'
import { planOf } from '../data/payouts.ts'
import { ContractError } from '../data/rpc.ts'
import { askHub, TreasuryId } from '../data/store.ts'
import { projection } from '../data/suggestion.ts'
import { why, type Move } from '../data/tries.ts'
import { parseUsdc6 } from '../data/wallet.ts'

export function AgentSimulator({ state, offline }: { state?: HubState; offline: boolean }) {
  const [custom, setCustom] = useState(false)
  return (
    <section className="agent-sim" aria-label="Transfer scenarios">
      {state && state.pockets.length > 1 && <div role="group" aria-label="Simulation type" className="sim-tabs">
        <button type="button" aria-pressed={!custom} onClick={() => setCustom(false)}>Pilot’s choice</button>
        <button type="button" aria-pressed={custom} onClick={() => setCustom(true)}>Custom transfer</button>
      </div>}
      {!state ? <p role="status">{offline ? 'Waiting for a fresh balance.' : 'Reading treasury balances…'}</p>
        : custom && state.pockets.length > 1 ? <Custom state={state} /> : <Contribution state={state} />}
      <small>This simulation never sends money.</small>
    </section>
  )
}

function Amount({ label, value, change }: { label: string; value: string; change: (text: string) => void }) {
  return (
    <label className="sim-amount">{label}
      <span><input inputMode="decimal" aria-label={label} autoComplete="off" maxLength={24} placeholder="0.00"
        value={value} onChange={e => change(e.target.value)} />USDC</span>
    </label>
  )
}

const invalid = <p className="sim-invalid" role="status">Enter a positive amount with up to 12 digits and 6 decimal places.</p>

function Contribution({ state }: { state: HubState }) {
  const [input, setInput] = useState('5')
  const units = parseUsdc6(input)
  const choice = units && afterContribution(state, units * 10n)
  const change = choice && projection(choice, choice.expected)
  return (
    <>
      <Amount label="What if the treasury received USDC on Stellar?" value={input} change={setInput} />
      <div className="sim-presets" role="group" aria-label="Example contributions">
        {['2', '5', '10', '25'].map(n => <button type="button" key={n} aria-pressed={units === BigInt(n) * 1_000_000n}
          onClick={() => setInput(n)}>+{n}</button>)}
      </div>
      <div className="sim-result" aria-live="polite" aria-atomic="true">
        {!units ? invalid : state.pockets.length === 1 ? <Funding state={state} amount={units * 10n} /> : choice && change ? <>
          <div className="sim-route">
            <Endpoint network={choice.from} />
            <div><b>{money(choice.expected.amount)} USDC</b><span><ArrowRight size={20} aria-hidden="true" /></span></div>
            <Endpoint network={choice.to} />
          </div>
          <p>{reason(choice.from, choice.to)} Pilot would choose this transfer to bring balances closer to target.</p>
          <dl>{change.map(({ network, after }) => <div key={network.name}>
            <dt>{infoFor(network.name, network.kind).short}</dt><dd>{money(network.e)} → {money(after)} USDC</dd>
          </div>)}</dl>
        </> : <p>{state.frozen ? 'The owner paused transfers.' : 'Pilot would wait. With this contribution, it found no transfer that improves the balances and meets all the rules.'}</p>}
      </div>
    </>
  )
}

function Funding({ state, amount }: { state: HubState; amount: bigint }) {
  const { pot, promised } = planOf(state)
  const after = pot + amount
  return (
    <>
      <p>{!promised ? 'The owner has not scheduled any payouts.' : after < promised
        ? `The plan would still need ${money(promised - after)} USDC.`
        : 'The balance would cover all planned payouts and their delivery fees.'}</p>
      <dl>
        <div><dt>New balance</dt><dd>{money(after)} USDC</dd></div>
        <div><dt>Planned</dt><dd>{money(promised)} USDC</dd></div>
      </dl>
    </>
  )
}

function reason(from: Pocket, to: Pocket) {
  const source = standing(from)
  const destination = standing(to)
  if (source.kind === 'over') return `${pocketInfo(from.name).short} would have ${money(source.by)} USDC above its target.`
  if (destination.kind === 'short') return `${pocketInfo(to.name).short} would need ${money(destination.by)} USDC to reach its target.`
  return ''
}

function Endpoint({ network }: { network: Pocket }) {
  const info = infoFor(network.name, network.kind)
  return <span><World info={info} size={66} />{info.short}{info.mock && ' (mock)'}</span>
}

function Network({ label, state, value, change }: { label: string; state: HubState; value: string; change: (name: string) => void }) {
  return (
    <label>{label}
      <span>
        <ChainLogo info={pocketInfo(value)} size={20} />
        <select aria-label={label} value={value} onChange={e => change(e.target.value)}>
          {state.pockets.map(p => {
            const info = infoFor(p.name, p.kind)
            return <option value={p.name} key={p.name}>{info.short}{info.mock && ' (mock)'}</option>
          })}
        </select>
        <ChevronDown size={15} aria-hidden="true" />
      </span>
    </label>
  )
}

function Custom({ state }: { state: HubState }) {
  const [from, setFrom] = useState(state.pockets[0].name)
  const [to, setTo] = useState(state.pockets[1].name)
  const [input, setInput] = useState('1')
  const units = parseUsdc6(input)
  return (
    <>
      <div className="sim-networks">
        <Network label="From" state={state} value={from} change={setFrom} />
        <button type="button" aria-label="Swap networks" onClick={() => { setFrom(to); setTo(from) }}><ArrowRightLeft size={17} aria-hidden="true" /></button>
        <Network label="To" state={state} value={to} change={setTo} />
      </div>
      <Amount label="Transfer amount" value={input} change={setInput} />
      {units ? <CheckTransfer key={[from, to, units].join('/')} state={state} from={from} to={to} amount={units * 10n} /> : invalid}
    </>
  )
}

// A change of route or amount unmounts this check and cancels its request.
// Keep the original reading for the explanation and date the result.
function CheckTransfer({ state, from, to, amount }: Move & { state: HubState }) {
  const id = useContext(TreasuryId)
  const [request, setRequest] = useState<{ snapshot: HubState }>()
  const [answer, setAnswer] = useState<Quote | number | 'unavailable'>()
  useEffect(() => {
    if (!request) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)])
    askHub(from, to, amount, signal, id).then(result => {
      if (!controller.signal.aborted) setAnswer(result instanceof ContractError ? result.code : result)
    }).catch(() => { if (!controller.signal.aborted) setAnswer('unavailable') })
    return () => controller.abort()
  }, [request, from, to, amount, id])
  const pending = !!request && answer === undefined
  return (
    <>
      <button className="sim-check" type="button" disabled={pending} onClick={() => { setAnswer(undefined); setRequest({ snapshot: state }) }}>
        {pending ? 'Checking on Stellar…' : answer ? 'Check again' : 'Check on Stellar'}
      </button>
      <div className="sim-result" aria-live="polite">
        {!request ? <p>Check this transfer against the treasury’s current balances and rules.</p>
          : answer === 'unavailable' ? <p>Stellar did not return a quote. Try again.</p>
          : answer !== undefined && <>
            {typeof answer === 'number' ? <>
              <b><CirclePause size={17} aria-hidden="true" />Refused · {answer}</b>
              <p>{why(request.snapshot, { from, to, amount }, answer, name => pocketInfo(name).short) ?? lawCode(answer).say}</p>
            </> : <>
              <b><CheckCircle2 size={17} aria-hidden="true" />Allowed in simulation</b>
              <p>This transfer would improve the weighted balance by {weighted(answer.gain)} USDC.</p>
              <dl>
                <div><dt>Maximum fee</dt><dd>{money(answer.fee)} USDC</dd></div>
                <div><dt>Possible reward</dt><dd>{money(answer.tip)} USDC</dd></div>
              </dl>
            </>}
            <small>Balance reading at {clockUtc(Number(request.snapshot.now))}. Conditions can change.</small>
          </>}
      </div>
    </>
  )
}
