// For a treasury on more than one network: how much sits on each, what is on
// its way between them, and who helps to keep them stocked.

import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Bot, Check, Clock, Flag, Fuel, Gift, Hourglass, Link2, PlaneLanding, PlaneTakeoff, Plus, Radio, Send, TriangleAlert, type LucideIcon } from 'lucide-react'
import { SlideButton } from '../../lumen/components/Glass.tsx'
import { Account, Countdown, Tx } from '../../components/Bits.tsx'
import { ChainLogo } from '../../components/ChainLogo.tsx'
import { Problem } from '../../components/Form.tsx'
import { Icon3D } from '../../components/Icon3D.tsx'
import { Loading } from '../../components/Loading.tsx'
import { Moved, Rewards } from '../../components/Moved.tsx'
import { AddNetwork, RewardForm, setupText } from '../../components/NetworkForms.tsx'
import { BandBar, PocketWindow, bandText, standingText } from '../../components/Pocket.tsx'
import { TreasuryGraph } from '../../components/TreasuryGraph.tsx'
import { World } from '../../components/World.tsx'
import { useAction } from '../../components/useAction.ts'
import { AGENT_ACCOUNTS, HUB, infoFor, lawCode, pocketInfo } from '../../data/config.ts'
import { books } from '../../data/books.ts'
import { dateUtc, duration, short, usdc, usdc6, usdcExact, weighted } from '../../data/format.ts'
import { lastMove, movers } from '../../data/history.ts'
import { standing, type HubState, type Pocket, type Quote } from '../../data/model.ts'
import { useNames } from '../../data/names.ts'
import { unused } from '../../data/networks.ts'
import { ContractError, type ChainEvent } from '../../data/rpc.ts'
import { treasuryHref, type NetworkTab, type Place } from '../../data/route.ts'
import { call, canSign, type Sent } from '../../data/signer.ts'
import { measured, median, type Rail } from '../../data/stats.ts'
import { askHub, refresh, useFreshReading } from '../../data/store.ts'
import { suggestion, projection, type Suggestion } from '../../data/suggestion.ts'
import { useVisit } from '../../data/visit.ts'

const TABS: { id: NetworkTab; name: string }[] = [
  { id: 'balances', name: 'Balances' },
  { id: 'transfers', name: 'Transfers' },
  { id: 'helpers', name: 'Helpers' },
]

export function Networks({ place, reduced }: { place: Place; reduced: boolean }) {
  const { state, card, role, balances, up, events, history, offset, agents, error } = useVisit()
  const [adding, setAdding] = useState(false)
  const names = useNames()
  const pending = error ? 'Waiting for testnet…' : 'Reading the networks…'
  const at = (rest?: string) => treasuryHref(place.id, 'networks', rest)
  // A network's window is a route, so it can be linked. Opening it here adds
  // one history entry; closing it goes back instead of adding one.
  const openedHere = useRef(false)
  const open = (name: string) => {
    openedHere.current = true
    window.location.hash = at(name)
  }
  const close = () => {
    if (openedHere.current) {
      openedHere.current = false
      window.history.back()
    } else window.location.replace(at(place.tab === 'balances' ? undefined : place.tab))
  }
  /** The live treasury's rules come from mandate.json; a bill is one pot. With a guardian, both keys sign a new network. */
  const mine = role === 'owner' && place.id !== HUB.contractId && !card?.shares && canSign
  const mayAdd = mine && !!state && !state.guardian && unused(state).length > 0
  const alone = state?.pockets.length === 1
  return (
    <>
      <div className="tabs-line">
        {!alone && (
          <nav className="lm-filter" aria-label="Networks">
            {TABS.map(t => <a key={t.id} href={at(t.id === 'balances' ? undefined : t.id)} aria-current={t.id === place.tab ? 'page' : undefined}>{t.name}</a>)}
          </nav>
        )}
        {place.tab === 'balances' && !alone && <p className="band-key" aria-hidden="true"><i className="key-band" />Target{state?.pockets.some(p => p.band.floor > 0n) && <><i className="key-floor" />Always kept</>}</p>}
        {place.tab === 'helpers' && !alone && <a className="more" href="#/docs/agents">Become a helper<ArrowRight size={15} aria-hidden="true" /></a>}
      </div>

      {(place.tab === 'balances' || alone) && <Balances state={state} balances={balances} up={up} onOpen={open} onAdd={mayAdd ? () => setAdding(true) : undefined} pending={pending} />}
      {mine && state?.guardian && (place.tab === 'balances' || alone) && <p className="notice-line">This treasury has a guardian, and both keys must sign for a new network or target. This page cannot do that yet.</p>}

      {place.tab === 'transfers' && !alone && (
        <>
          <div className="split">
            <Flights state={state} offset={offset} events={events} pending={pending} names={names} />
            <NextMove id={place.id} state={state} pending={pending} />
          </div>
          <TreasuryGraph state={state} events={events} history={history} reduced={reduced} onSelect={open} />
          {history && <FlightTimes events={events} />}
        </>
      )}

      {place.tab === 'helpers' && !alone && (
        <>
          {place.id === HUB.contractId && <Pilot events={events} />}
          {mine && state && !state.guardian ? <section className="panel"><RewardForm key={String(state.params.tip_budget)} id={place.id} state={state} /></section> : <Budgets state={state} />}
          <Helpers events={events} history={history} names={names} pending={pending} />
          {agents && agents.length > 0 && <AgentLog lines={agents} />}
        </>
      )}

      {place.pocket && (
        <PocketWindow id={place.id} state={state} owner={mine} name={place.pocket} balance={balances[place.pocket]} up={up[place.pocket]}
          now={state ? Number(state.now) : Date.now() / 1000} onClose={close} onPick={name => window.location.replace(at(name))} />
      )}
      {adding && state && <AddNetwork id={place.id} state={state} onClose={() => setAdding(false)} />}
    </>
  )
}

/** What a network's money is held in, under its name. */
function kindText(p: Pocket): string {
  switch (p.kind.tag) {
    case 'Vault': return 'Payouts leave from here'
    case 'Spoke': return 'Its own vault there'
    case 'Venue': {
      const info = infoFor(p.name, p.kind)
      return `${info.mock ? 'Mock, ' : ''}${info.aprBps !== undefined ? `${info.aprBps / 100}% a year` : 'earns interest'}`
    }
    default: return p.kind.name
  }
}

/** USDC the pocket's own contract holds: the vault's balance, a spoke's on its chain, a venue's own count. */
function onChain(p: Pocket, chain: bigint | null | undefined, vault: bigint): string {
  switch (p.kind.tag) {
    case 'Vault': return usdc(vault)
    case 'Spoke': return chain === undefined ? '…' : chain === null ? '—' : usdc6(chain)
    case 'Venue': return usdc(p.w)
    default: return '—'
  }
}

function Balances({ state, balances, up, onOpen, onAdd, pending }: { state?: HubState; balances: Record<string, bigint | null>; up: Record<string, boolean>; onOpen: (name: string) => void; onAdd?: () => void; pending: string }) {
  if (!state) return <Loading>{pending}</Loading>
  return (
    <>
      <ul className="pockets">
        {state.pockets.map(p => {
          const info = infoFor(p.name, p.kind)
          const s = standing(p)
          const ok = s.kind === 'in' && !p.quarantined && !p.impaired
          const setup = setupText(state, p, up[p.name])
          return (
            <li key={p.name}>
              <button type="button" className="pocket-card lm-rim" data-ok={ok || undefined} onClick={() => onOpen(p.name)}>
                <span className="pocket-top">
                  <World info={info} size={84} />
                  {setup ? <span className="lm-chip lm-chip-paper" title={setup}><Hourglass size={14} aria-hidden="true" /><span>Setting up</span></span> : <span className={`lm-chip ${ok ? 'lm-chip-positive' : 'lm-chip-paper'}`}>{ok ? <Check size={14} strokeWidth={2.6} aria-hidden="true" /> : <TriangleAlert size={14} aria-hidden="true" />}<span className={ok ? 'sr-only' : ''}>{standingText(p)}</span></span>}
                </span>
                <span className="pocket-name"><b>{info.short}</b><small>{kindText(p)}</small></span>
                <span className="pocket-amount num">{usdc(p.e)}</span>
                <BandBar pocket={p} />
                <span className="pocket-foot num">
                  <small><span className="sr-only">target </span>{bandText(p)}</small>
                  <small title="Held on its own chain right now"><Link2 size={13} aria-hidden="true" /><span className="sr-only">on chain </span>{onChain(p, balances[p.name], state.vault_balance)}</small>
                </span>
              </button>
            </li>
          )
        })}
        {onAdd && (
          <li>
            <button type="button" className="pocket-card pocket-add lm-rim" onClick={onAdd}>
              <span aria-hidden="true"><Plus size={26} /></span>
              <b>Add a network</b>
              <small>Keep some USDC on Arc, Base and others</small>
            </button>
          </li>
        )}
      </ul>
      {state.pockets.length > 1 && <Books state={state} balances={balances} />}
    </>
  )
}

/** The books against the chains: each pocket's count beside what its own contract holds. */
function Books({ state, balances }: { state: HubState; balances: Record<string, bigint | null> }) {
  const lines = books(state.pockets, state.flights, state.tips_owed, p => {
    if (p.kind.tag === 'Vault') return state.vault_balance
    if (p.kind.tag === 'Venue') return (p as Pocket).w
    const chain = balances[p.name]
    return chain === undefined || chain === null ? undefined : chain * 10n
  })
  if (lines.some(l => l.state === 'unknown')) return null
  const paidIn = lines.filter(l => l.state === 'paid-in')
  const off = lines.filter(l => l.state === 'differs')
  const name = (l: { name: string }) => pocketInfo(l.name).short
  return (
    <p className={`books${off.length ? ' off' : ''}`}>
      {off.length
        ? <>The count and the chains differ: {off.map(l => `${name(l)} by ${usdc(l.diff)}`).join(', ')}.</>
        : <><Check size={15} aria-hidden="true" />Every balance matches its own chain, to the last decimal{lines.some(l => l.state === 'flight') ? ', except money on its way' : ''}.</>}
      {paidIn.map(l => <span key={l.name}> {name(l)} holds {usdc(l.diff)} paid in since its last report.</span>)}
      {state.tips_owed > 0n && <span> Stellar also holds {usdc(state.tips_owed)} of rewards owed to helpers.</span>}
    </p>
  )
}

const Pair = ({ from, to }: { from: string; to: string }) => <span className="route" aria-hidden="true"><ChainLogo info={pocketInfo(from)} size={30} /><ChainLogo info={pocketInfo(to)} size={30} /></span>

function Flights({ state, offset, events, pending, names }: { state?: HubState; offset: number; events: ChainEvent[]; pending: string; names: Map<string, string> }) {
  const flights = state?.flights ?? []
  const last = lastMove(events)
  return (
    <section className="panel" aria-labelledby="flights-title">
      <div className="panel-head"><h2 id="flights-title"><Icon3D name="comet" size={34} />On its way</h2></div>
      {!state ? <p className="empty">{pending}</p> : !flights.length ? (
        <>
          <p className="empty">Nothing right now.</p>
          {last && (
            <div className="last-move">
              <Pair from={last.from} to={last.to} />
              <p className="row-title">Last: {usdc(last.amount)} USDC, {pocketInfo(last.from).short} → {pocketInfo(last.to).short}</p>
              <p className="row-detail">
                {last.atOnce
                  ? <>Arrived at once · reward {usdc(last.tip)} · <Tx hash={last.moveTx}>transaction</Tx></>
                  : <>
                    {last.landedAt !== undefined
                      ? <>Arrived {last.onTime ? 'on time' : 'late'}, after {duration(last.landedAt - last.movedAt)} · reward {usdc(last.tip)} · </>
                      : <>Sent {dateUtc(last.movedAt)} · </>}
                    <Tx hash={last.moveTx}>sent</Tx>{last.landTx && <> · <Tx hash={last.landTx}>arrived</Tx></>}
                  </>}
              </p>
            </div>
          )}
        </>
      ) : (
        <ul className="rows">
          {flights.map(f => {
            const from = state.pockets[f.from]
            const to = state.pockets[f.to]
            const span = Number((from?.band.sla_secs ?? 0n) + (to?.band.sla_secs ?? 0n))
            const left = Number(f.deadline) - (Date.now() / 1000 + offset)
            const done = span > 0 ? Math.min(1, Math.max(0, 1 - left / span)) : 0
            return (
              <li key={String(f.id)} className="lm-activity flight">
                <Pair from={from?.name ?? ''} to={to?.name ?? ''} />
                <span className="lm-day">
                  <span className="row-title">{usdc(f.amount)} USDC · {pocketInfo(from?.name ?? '').short} → {pocketInfo(to?.name ?? '').short}</span>
                  <span className="lm-progress" aria-hidden="true"><i style={{ width: `${done * 100}%` }} /></span>
                  <small className="row-detail">Reward {usdc(f.tip)} · by <span className="nowrap">{names.get(f.mover) ?? short(f.mover, 4, 4)}</span></small>
                </span>
                <span className="lm-total" title="Time left before it is late"><Countdown deadline={Number(f.deadline)} offset={offset} done="late" /></span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/** The public site can attribute events even when it has no console log. */
function Pilot({ events }: { events: ChainEvent[] }) {
  const last = useMemo(() => AGENT_ACCOUNTS.pilot ? lastMove(events, AGENT_ACCOUNTS.pilot) : undefined, [events])
  return (
    <section className="panel pilot-note">
      <Icon3D name="robot" size={64} />
      <div>
        <h2>Meet Pilot</h2>
        <p>Our agent follows the same rules as any helper. It can move funds between the club’s accounts. Only the owner approves payouts.</p>
        {last && <p>Last recorded transfer · {dateUtc(last.movedAt)} · <Tx hash={last.moveTx}>{usdcExact(last.amount)} USDC from {pocketInfo(last.from).short} to {pocketInfo(last.to).short}</Tx></p>}
        <a className="more" href="#/agents/transfer">Replay Pilot’s transfer to Arc<ArrowRight size={15} aria-hidden="true" /></a>
      </div>
    </section>
  )
}

/** Keep the last submission visible while a new candidate is being checked. */
function NextMove({ id, state, pending }: { id: string; state?: HubState; pending: string }) {
  const { me, readAt, error } = useVisit()
  const fresh = useFreshReading(readAt)
  const best = useMemo(() => state && suggestion(state), [state])
  const [sent, setSent] = useState<Sent>()
  const action = useAction()
  const move = (from: string, to: string, amount: bigint) => action.run(async onStage => {
    setSent(await call(id, 'move_funds', mover => [{ address: mover }, { symbol: from }, { symbol: to }, { i128: amount }], { onStage }))
    refresh(id)
  })

  return (
    <section className="panel next-move" aria-labelledby="next-title" aria-live="polite">
      <div className="panel-head"><h2 id="next-title"><Icon3D name="orbit" size={34} />What would help</h2></div>
      {!state ? <Loading>{pending}</Loading>
        : !fresh || error ? <p className="empty">Waiting for a fresh balance before suggesting a transfer.</p>
        : state.frozen ? <p className="empty">The owner has paused transfers.</p>
        : best ? <ConfirmedMove key={id + best.key} id={id} best={best} busy={action.busy} move={move} />
        : state.d === 0n ? (
          <>
            <p className="move-line calm"><Icon3D name="shield" size={52} /><b>All on target</b></p>
            <p className="empty">Every network holds what the owner wants it to. No transfer is needed.</p>
          </>
        ) : <p className="empty">No transfer meets all the rules right now. Funds may still be on the way.</p>}
      <Problem>{action.error}</Problem>
      {sent && <p className="move-sent"><Moved sent={sent} /></p>}
      {me && <p className="move-sent"><Rewards address={me} treasury={id} /></p>}
      {id === HUB.contractId && <a className="more pilot-link" href="#/agents/transfer"><Icon3D name="robot" size={32} />Replay Pilot’s transfer to Arc<ArrowRight size={15} aria-hidden="true" /></a>}
    </section>
  )
}

/** A changed proposal unmounts the button and cancels its previous quote. */
function ConfirmedMove({ id, best, busy, move }: {
  id: string; best: Suggestion; busy?: string; move: (from: string, to: string, amount: bigint) => void
}) {
  const [answer, setAnswer] = useState<Quote | string>()
  const [retry, setRetry] = useState(0)
  const from = best.from.name
  const to = best.to.name
  const amount = best.expected.amount
  useEffect(() => {
    const controller = new AbortController()
    askHub(from, to, amount, controller.signal, id)
      .then(result => {
        if (!controller.signal.aborted) setAnswer(result instanceof ContractError
          ? `The contract refused the suggestion. ${lawCode(result.code).say} (${result.code}).`
          : result)
      })
      .catch(() => { if (!controller.signal.aborted) setAnswer('Could not reach testnet to confirm the transfer.') })
    return () => controller.abort()
  }, [from, to, amount, id, retry])

  if (!answer) return <Loading>Asking the contract…</Loading>
  const changes = typeof answer !== 'string' && projection(best, answer)
  if (typeof answer === 'string' || !changes) return (
    <>
      <p className="empty">{typeof answer === 'string' ? answer : 'The quote changed. Check the next balance update.'}</p>
      <button type="button" className="glass-button lm-rim" onClick={() => { setAnswer(undefined); setRetry(n => n + 1) }}>Check again</button>
    </>
  )
  const instant = best.from.kind.tag === 'Venue' || best.to.kind.tag === 'Venue'
  return (
    <>
      <p className="move-line"><b><ChainLogo info={pocketInfo(from)} size={28} />{pocketInfo(from).short}</b><ArrowRight size={16} aria-hidden="true" /><span className="sr-only">to</span><b><ChainLogo info={pocketInfo(to)} size={28} />{pocketInfo(to).short}</b><span className="num">{usdcExact(amount)} USDC</span></p>
      <div className="move-effect">
        <p>Estimated balances after fees, including funds on the way</p>
        {changes.map(({ network, after }) => (
          <p key={network.name}><b>{pocketInfo(network.name).short}</b> {usdcExact(network.e)} → {usdcExact(after)} USDC<span> · Target {bandText(network)}</span></p>
        ))}
      </div>
      <dl className="facts compact">
        <div><dt>Closer to target</dt><dd className="num">{weighted(answer.gain)}</dd></div>
        <div><dt>Maximum fee</dt><dd className="num">{usdcExact(answer.fee)}</dd></div>
        <div><dt>Possible reward</dt><dd className="num">{usdcExact(answer.tip)}</dd></div>
        {instant ? <div><dt>Arrives</dt><dd>At once</dd></div>
          : <div><dt>Time limit</dt><dd className="num">{duration(Number(best.from.band.sla_secs + best.to.band.sla_secs))}</dd></div>}
      </dl>
      {canSign && (
        <div className="move-act">
          <SlideButton onActivate={() => move(from, to, amount)} disabled={!!busy}>{busy ?? 'Move it'}</SlideButton>
          <small>Any helper can send this. The funds stay in the treasury.</small>
        </div>
      )}
    </>
  )
}

/** How long transfers took to arrive, per pair, measured from this hub's events. */
function FlightTimes({ events }: { events: ChainEvent[] }) {
  const m = useMemo(() => measured(events), [events])
  if (!m.rails.length) return null
  const ends = (r: Rail) => (r.way === 'across' ? r.rail.split('>') : r.way === 'out' ? ['vault', r.rail] : [r.rail, 'vault'])
  return (
    <section className="panel" aria-labelledby="times-title">
      <div className="panel-head"><h2 id="times-title"><Icon3D name="clock" size={34} />How long they take</h2></div>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Transfer times">
        <table className="table times-table">
          <thead>
            <tr><th scope="col">Between</th><th scope="col">Arrived</th><th scope="col">On time</th><th scope="col">Median</th><th scope="col">Slowest</th></tr>
          </thead>
          <tbody>
            {m.rails.map(r => {
              const [from, to] = ends(r)
              return (
                <tr key={`${r.way}:${r.rail}`}>
                  <th scope="row"><span className="rail-name"><span className="route" aria-hidden="true"><ChainLogo info={pocketInfo(from)} size={22} /><ChainLogo info={pocketInfo(to)} size={22} /></span>{pocketInfo(from).short} → {pocketInfo(to).short}</span></th>
                  <td className="num">{r.landed}</td>
                  <td className="num">{r.onTime}</td>
                  <td className="num">{duration(median(r.seconds) ?? 0)}</td>
                  <td className="num">{duration(r.seconds[r.seconds.length - 1] ?? 0)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {m.atOnce > 0 && <p className="fine">{m.atOnce} more arrived at once, with the yield account.</p>}
    </section>
  )
}

function Budget({ icon: Icon, name, left, of }: { icon: LucideIcon; name: string; left?: bigint; of?: bigint }) {
  return (
    <div>
      <dt><Icon size={17} aria-hidden="true" />{name}</dt>
      <dd className="num">
        {left === undefined || of === undefined ? '…' : (
          <>{usdc(left)}<small>of {usdc(of)} left today</small>
            <span className="meter" aria-hidden="true"><i style={{ width: `${Math.min(1, Number(left) / Math.max(1, Number(of))) * 100}%` }} /></span>
          </>
        )}
      </dd>
    </div>
  )
}

/** What the owner lets helpers spend and earn in a day. */
function Budgets({ state }: { state?: HubState }) {
  if (state && !state.params.tip_budget && !state.params.fee_budget) return null
  return (
    <dl className="kpis" aria-busy={!state}>
      {state?.params.tip_budget !== 0n && <Budget icon={Gift} name="Rewards" left={state?.budget.tip_left} of={state?.params.tip_budget} />}
      {state?.params.fee_budget !== 0n && <Budget icon={Fuel} name="Network fees" left={state?.budget.fee_left} of={state?.params.fee_budget} />}
    </dl>
  )
}

const MOVERS = 8

function Helpers({ events, history, names, pending }: { events: ChainEvent[]; history: boolean; names: Map<string, string>; pending: string }) {
  const rows = useMemo(() => movers(events), [events])
  const [all, setAll] = useState(false)
  if (!history) return <Loading>{pending}</Loading>
  if (!rows.length) return <p className="empty">No one yet.</p>
  // The busiest, and every account the page can name; the rest on request.
  const shown = all ? rows : rows.filter((r, i) => i < MOVERS || names.has(r.address))
  return (
    <section className="panel" aria-labelledby="movers-title">
      <div className="panel-head"><h2 id="movers-title"><Icon3D name="robot" size={34} />Everyone who tried</h2></div>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Helpers">
        <table className="table movers-table">
          <thead>
            <tr><th scope="col">Account</th><th scope="col">Transfers</th><th scope="col">Arrived on time</th><th scope="col">Closer to target</th><th scope="col">Rewards earned</th><th scope="col">Refused</th></tr>
          </thead>
          <tbody>
            {shown.map(r => (
              <tr key={r.address}>
                <th scope="row"><Account address={r.address} />{names.has(r.address) && <small className="muted"> {names.get(r.address)}</small>}</th>
                <td className="num">{r.moves}</td>
                <td className="num">{r.landed}</td>
                <td className="num">{weighted(r.gain)}</td>
                <td className="num">{usdc(r.tips)}</td>
                <td className="num">{r.refused}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length < rows.length && (
        <button type="button" className="glass-button lm-rim show-more" onClick={() => setAll(true)}>
          Show all <small className="muted">{rows.length - shown.length} more</small>
        </button>
      )}
    </section>
  )
}

interface LogLine { at: string; who: string; what: string; tx?: string; pocket?: string; count: number }

/** The agents' log lines, newest first, with a run of the same news folded into its latest. */
function readLog(lines: string[]): LogLine[] {
  const out: LogLine[] = []
  for (const line of [...lines].reverse()) {
    const m = /^(\d+ \w+ [\d:]+) (?:(relayer|pilot): )?(.*?)(?: · (\w+) tx (\w+))?$/i.exec(line)
    if (!m) { out.push({ at: '', who: '', what: line, count: 1 }); continue }
    const [, at, who = '', what, chain, tx] = m
    const last = out.at(-1)
    if (last && last.who === who && last.what === what) { last.count++; continue }
    out.push({ at, who, what, tx, pocket: chain && chain !== 'stellar' ? chain : undefined, count: 1 })
  }
  return out
}

const NEWS: [RegExp, LucideIcon][] = [[/checkpoint/, Flag], [/receipt/, Radio], [/completed|settled|landed/, PlaneLanding], [/paid/, Send], [/retry|fail|error/i, Clock], [/moved/, PlaneTakeoff]]
const PAGE = 12

function AgentLog({ lines }: { lines: string[] }) {
  const [shown, setShown] = useState(PAGE)
  const log = useMemo(() => readLog(lines), [lines])
  return (
    <section className="panel" aria-labelledby="agents-title">
      <div className="panel-head"><h2 id="agents-title"><Icon3D name="antenna" size={34} />This project’s helpers, live</h2></div>
      <ul className="agent-log">
        {log.slice(0, shown).map((l, i) => {
          const Icon = NEWS.find(([test]) => test.test(l.what))?.[1] ?? Bot
          return (
            <li key={`${l.at}${i}`}>
              <Icon size={17} aria-hidden="true" />
              <span>{l.who && <b>{l.who === 'pilot' ? 'Pilot' : 'Relayer'}</b>} {l.what}{l.count > 1 && <em className="num" title={`${l.count} times in a row`}>×{l.count}</em>}</span>
              {l.tx ? <Tx hash={l.tx} pocket={l.pocket} /> : <span />}
              <time className="num">{l.at}</time>
            </li>
          )
        })}
      </ul>
      {log.length > shown && (
        <button type="button" className="glass-button lm-rim show-more" onClick={() => setShown(shown + PAGE)}>
          Show more <small className="muted">{log.length - shown} left</small>
        </button>
      )}
    </section>
  )
}
