import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ArrowRight, Check, Download } from 'lucide-react'
import { Chip } from '../lumen/components/Glass.tsx'
import { TreasuryGraph } from '../components/TreasuryGraph.tsx'
import { Icon3D, type IconName } from '../components/Icon3D.tsx'
import { ChainLogo } from '../components/ChainLogo.tsx'
import { Account, Code, Countdown, Tx, useLedgerNow } from '../components/Bits.tsx'
import { BandBar, PocketWindow, bandText, standingText } from '../components/Pocket.tsx'
import { useRoute } from '../components/Shell.tsx'
import { AGENT_ACCOUNTS, HUB, chainLabel, infoFor, lawCode, pocketInfo, stellarAccount } from '../data/config.ts'
import { ago, clockUtc, dateUtc, duration, short, usdc, usdc6, usdc6Exact, weighted } from '../data/format.ts'
import { describe, eventsCsv, lastMove, movers, settledAtOnce, type Kind } from '../data/history.ts'
import { csv, download } from '../data/csv.ts'
import { books } from '../data/books.ts'
import { countedBy, countedRefs, countsText, ordinal, paymentKey, paymentRows, refText, repeats, type Payment } from '../data/payments.ts'
import { useReceived } from '../data/received.ts'
import { bestMove } from '../data/laws.ts'
import { U, counted, standing, type HubState, type Obligation, type Pocket, type Quote } from '../data/model.ts'
import { ContractError, type ChainEvent } from '../data/rpc.ts'
import { askHub, simulateHub, useTreasury } from '../data/store.ts'
import { measured, median, type Rail } from '../data/stats.ts'
import { canSign, useMoverAddress } from '../data/signer.ts'
import { breakerMover, challengeRun, injectionRun, passkeyRun, venueRun } from '../data/evidence.ts'
import '../lumen/styles/activity.css'
import '../styles/treasury.css'

const PILOT = 'Pilot, this project’s agent'

/** Accounts the project's agents and recorded runs use, so the lists can say who they are. */
const KNOWN = new Map<string, string>(
  ([
    [AGENT_ACCOUNTS.pilot, PILOT],
    [AGENT_ACCOUNTS.relayer, 'Relayer, this project’s agent'],
    [challengeRun()?.attacker, 'Challenge run'],
    [injectionRun()?.mover, 'Injection demo'],
    [venueRun()?.move?.mover, 'Venue payout run'],
    [breakerMover(), 'Breaker drill'],
    [passkeyRun()?.previousOwner, 'Owner key, before the passkey'],
  ] as [string | undefined, string][]).filter((entry): entry is [string, string] => !!entry[0]),
)

/**
 * The Pilot's account when deployments.json does not name it, from the
 * console's agent log: the mover of an event whose transaction the log
 * reports as the Pilot's.
 */
function pilotAccount(agents: string[] | null, events: ChainEvent[]): string | undefined {
  if (AGENT_ACCOUNTS.pilot) return undefined
  // The log holds only the lines since the agents last started, so a tip
  // claim names the Pilot too: both events carry the mover first.
  const hashes = new Set((agents ?? []).flatMap(line => /pilot: (?:moved|claimed) .*stellar tx ([0-9a-f]{64})/.exec(line)?.[1] ?? []))
  return hashes.size ? events.find(e => (e.name === 'moved' || e.name === 'tip_claimed') && hashes.has(e.txHash))?.topics[0] as string | undefined : undefined
}

const FILTERS: { id: 'all' | Kind; name: string }[] = [
  { id: 'all', name: 'All' },
  { id: 'move', name: 'Moves' },
  { id: 'refusal', name: 'Refusals' },
  { id: 'payout', name: 'Payouts' },
]
/** Each event's picture: what happened, at a glance. */
function eventIcon(e: ChainEvent): IconName {
  switch (e.name) {
    case 'moved': case 'forwarded': case 'redirected': case 'evacuated': return 'comet'
    case 'landed': case 'pocket': return 'orbit'
    case 'rejected': case 'frozen': case 'cancelled': return 'stop'
    case 'tip_claimed': case 'inflow': case 'transfer': return 'coins'
    case 'obligation': return Number(e.data.left ?? 1) > 1 ? 'calendar' : 'clock'
    case 'paid': return 'plane'
    case 'vetoed': case 'guardian': case 'proposed': case 'withdrawn': return 'guardian'
    case 'rearmed': return 'planet'
    case 'quarantined': case 'unquarantined': return 'bolt'
    case 'receipt': case 'report_requested': case 'provisional': return 'antenna'
    case 'mandate': return 'mandate'
    case 'owner': return 'passkey'
    case 'checkpoint': return 'chart'
    default: return 'logo'
  }
}
const PAGE = 12
const MOVERS = 8

export function Treasury({ reduced }: { reduced: boolean }) {
  const route = useRoute()
  const selected = route[1] ? decodeURIComponent(route[1]) : null
  const { state, balances, events, history, since, offset, readAt, agents, source, error } = useTreasury()
  const received = useReceived()
  const counts = useMemo(() => countedRefs(received?.payments ?? [], events), [received, events])
  const m = useMemo(() => measured(events), [events])
  // What the panels say until the first read lands.
  const pending = error ? 'Waiting for testnet…' : 'Reading the hub…'
  const mover = useMoverAddress()
  const labels = useMemo(() => {
    const pilot = pilotAccount(agents, events)
    const more: [string, string][] = [...(pilot ? [[pilot, PILOT] as [string, string]] : []), ...(mover ? [[mover, 'You, from this tab'] as [string, string]] : [])]
    return more.length ? new Map([...KNOWN, ...more]) : KNOWN
  }, [agents, events, mover])
  // The window is a route (#/treasury/arc), so it can be linked. Opening it
  // here adds one history entry; closing it goes back instead of adding one.
  const openedHere = useRef(false)
  const open = (name: string) => {
    openedHere.current = true
    window.location.hash = '#/treasury/' + encodeURIComponent(name)
  }
  const pick = (name: string) => window.location.replace('#/treasury/' + encodeURIComponent(name))
  const close = () => {
    if (openedHere.current) {
      openedHere.current = false
      window.history.back()
    } else {
      window.location.replace('#/treasury')
    }
  }

  return (
    <main id="main" className="page treasury" tabIndex={-1}>
      <header className="page-header">
        <div>
          <p className="eyebrow">Stellar testnet<span>·</span><a href={stellarAccount(HUB.contractId)} target="_blank" rel="noreferrer">{short(HUB.contractId, 4, 4)}</a></p>
          <h1>Treasury</h1>
        </div>
        {state && <p className="read-at">Ledger time {clockUtc(Number(state.now))}<span>{source === 'console' ? 'via the Orrery console' : 'read from testnet RPC'}</span></p>}
      </header>

      <Summary state={state} error={error} />

      <TreasuryGraph state={state} events={events} history={history} reduced={reduced} onSelect={open} />

      <section className="panel" aria-labelledby="pockets-title">
        <div className="panel-head">
          <h2 id="pockets-title">Pockets</h2>
          <p className="band-key" aria-hidden="true"><i className="key-band" />Band<i className="key-floor" />Floor</p>
        </div>
        <Pockets state={state} balances={balances} onOpen={open} pending={pending} />
      </section>

      <div className="split">
        <Flights state={state} offset={offset} events={events} pending={pending} labels={labels} />
        <NextMove state={state} pending={pending} />
      </div>

      <Payouts state={state} offset={offset} paidAfter={history ? m.paidAfter : []} />

      <Received received={received} readAt={readAt} events={events} history={history} />

      <Events events={events} history={history} since={since} readAt={readAt} pending={error ? pending : undefined} labels={labels} counts={counts} />

      <Movers events={events} history={history} labels={labels} />

      <FlightTimes m={m} history={history} />

      {agents && agents.length > 0 && (
        <section className="panel" aria-labelledby="agents-title">
          <div className="panel-head"><h2 id="agents-title">Agents <small>relayer and Pilot on the project server</small></h2></div>
          <pre className="agent-log" tabIndex={0}>{agents.slice(-40).reverse().join('\n')}</pre>
        </section>
      )}

      {selected && (
        <PocketWindow pockets={state?.pockets ?? []} name={selected} balance={balances[selected]}
          now={state ? Number(state.now) : Date.now() / 1000} onClose={close} onPick={pick} />
      )}
    </main>
  )
}

function Summary({ state, error }: { state?: HubState; error?: string }) {
  if (!state) {
    return (
      <section className="summary" aria-busy="true">
        <div className="target lm-rim">
          <span className="target-label">Distance from target</span>
          <strong className="target-value">—</strong>
          {error && <Chip tone="paper">Stellar testnet is not answering. Trying again…</Chip>}
        </div>
      </section>
    )
  }
  const off = state.pockets.filter(p => standing(p).kind !== 'in').length
  const total = counted(state)
  const p = state.params
  return (
    <section className="summary" aria-label="Summary">
      <div className="target lm-rim">
        <span className="target-label">Distance from target, D</span>
        <strong className="target-value num" style={{ '--chars': weighted(state.d).length } as CSSProperties}>{weighted(state.d)}</strong>
        {state.d === 0n
          ? <Chip tone="positive"><Check size={14} aria-hidden="true" />Every pocket in band</Chip>
          : <Chip tone="paper">{off} of {state.pockets.length} pockets off band</Chip>}
      </div>
      <dl className="kpis">
        <div><dt>Total, counted</dt><dd className="num">{usdc(total)}<small>USDC</small></dd></div>
        <div><dt>In flight</dt><dd className="num">{state.flights.length}<small>{state.flights.length === 1 ? 'move' : 'moves'}</small></dd></div>
        <div><dt>Fee budget today</dt><dd className="num">{usdc(state.budget.fee_left)}<small>of {usdc(p.fee_budget)}</small></dd></div>
        <div><dt>Tip budget today</dt><dd className="num">{usdc(state.budget.tip_left)}<small>of {usdc(p.tip_budget)}</small></dd></div>
      </dl>
      {state.frozen && <p className="frozen">The owner has frozen the hub: moves are refused with code 411.</p>}
      {state.proposals.map(k => (
        <p key={k.change} className="frozen key-change">
          <Icon3D name="guardian" size={28} />
          <span>
            <b>{k.change === 'owner' ? 'New owner proposed by the guardian' : k.key ? 'New guardian proposed by the owner' : 'Guardian removal proposed by the owner'}</b>
            {k.key && <> · <Account address={k.key} /></>}
            {' · '}{k.at <= state.now ? 'anyone may apply it now' : `applies ${clockUtc(Number(k.at))}`}
            {k.change === 'owner' && k.at > state.now && ' unless the owner withdraws it'}
          </span>
        </p>
      ))}
    </section>
  )
}

/** What a pocket is, under its name. */
function kindText(p: Pocket): string {
  switch (p.kind.tag) {
    case 'Vault': return 'Vault, in the hub'
    case 'Spoke': return `CCTP domain ${p.kind.domain}`
    case 'Venue': {
      const info = infoFor(p.name, p.kind)
      return `${info.mock ? 'Mock venue' : 'Venue'}${info.aprBps !== undefined ? `, ${info.aprBps / 100}% APR` : ''}`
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

const onChainTitle = (p: Pocket) =>
  p.kind.tag === 'Spoke' ? 'USDC the spoke holds on its own chain'
    : p.kind.tag === 'Venue' ? 'What the venue says the hub’s shares are worth'
    : 'USDC the hub contract holds'

function Pockets({ state, balances, onOpen, pending }: { state?: HubState; balances: Record<string, bigint | null>; onOpen: (name: string) => void; pending: string }) {
  if (!state) return <p className="empty">{pending}</p>
  return (
    <>
    <ul className="pockets">
      <li className="pockets-head" aria-hidden="true"><span>Pocket</span><span>Band, USDC</span><span>Counted</span><span>On chain</span><span /></li>
      {state.pockets.map(p => {
        const info = infoFor(p.name, p.kind)
        const s = standing(p)
        const chain = balances[p.name]
        return (
          <li key={p.name}>
            <button type="button" className="pocket-row" onClick={() => onOpen(p.name)}>
              <span className="pocket-name"><ChainLogo info={info} size={30} /><b>{info.short}</b><small>{kindText(p)}</small></span>
              <span className="pocket-band"><BandBar pocket={p} /><small className="num"><span className="sr-only">band </span>{bandText(p)}</small></span>
              <span className="pocket-amount num"><span className="sr-only">counted </span>{usdc(p.e)}</span>
              <span className="pocket-chain num" title={onChainTitle(p)}><span className="sr-only">on chain </span>{onChain(p, chain, state.vault_balance)}</span>
              <span className={`pocket-state lm-chip ${s.kind === 'in' && !p.quarantined && !p.impaired ? 'lm-chip-positive' : 'lm-chip-paper'}`}>{standingText(p)}</span>
            </button>
          </li>
        )
      })}
    </ul>
    <Books state={state} balances={balances} />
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
        ? <>Counted and on chain differ: {off.map(l => `${name(l)} by ${usdc(l.diff)}`).join(', ')}.</>
        : <><Check size={15} aria-hidden="true" />Counted matches on chain, to the stroop{lines.some(l => l.state === 'flight') ? ', except money in flight' : ''}.</>}
      {paidIn.map(l => <span key={l.name}> {name(l)} holds {usdc(l.diff)} paid in since its last receipt.</span>)}
      {state.tips_owed > 0n && <span> The vault also holds {usdc(state.tips_owed)} of tips owed to movers.</span>}
    </p>
  )
}

function Flights({ state, offset, events, pending, labels }: { state?: HubState; offset: number; events: ReturnType<typeof useTreasury>['events']; pending: string; labels: Map<string, string> }) {
  const flights = state?.flights ?? []
  const last = lastMove(events)
  return (
    <section className="panel" aria-labelledby="flights-title">
      <div className="panel-head"><h2 id="flights-title">In flight</h2></div>
      {!state ? <p className="empty">{pending}</p> : !flights.length ? (
        <>
          <p className="empty">Nothing in flight. Money is at rest in its pockets.</p>
          {last && (
            <div className="last-move">
              <Route from={last.from} to={last.to} />
              <p className="row-title">Last move: {usdc(last.amount)} USDC, {pocketInfo(last.from).short} → {pocketInfo(last.to).short}</p>
              <p className="row-detail">
                {last.atOnce
                  ? <>Settled in the transaction that sent it · tip {usdc(last.tip)} · <Tx hash={last.moveTx}>transaction</Tx></>
                  : <>
                    {last.landedAt !== undefined
                      ? <>Landed {last.onTime ? 'on time' : 'late'}, {duration(last.landedAt - last.movedAt)} after it was sent · tip {usdc(last.tip)} · </>
                      : <>Sent {dateUtc(last.movedAt)} · </>}
                    <Tx hash={last.moveTx}>sent</Tx>{last.landTx && <> · <Tx hash={last.landTx}>landed</Tx></>}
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
                <Route from={from?.name ?? ''} to={to?.name ?? ''} />
                <span className="lm-day">
                  <span className="row-title">{usdc(f.amount)} USDC · {pocketInfo(from?.name ?? '').short} → {pocketInfo(to?.name ?? '').short}</span>
                  <span className="lm-progress" aria-hidden="true"><i style={{ width: `${done * 100}%` }} /></span>
                  <small className="row-detail">Flight {String(f.id)} · {f.stage} · tip {usdc(f.tip)} · by <span className="nowrap">{labels.get(f.mover) ?? short(f.mover, 4, 4)}</span></small>
                </span>
                <span className="lm-total" title="Time left before the deadline">
                  <Countdown deadline={Number(f.deadline)} offset={offset} done="late" />
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/** A move's two chains, as overlapping marks. */
function Route({ from, to }: { from: string; to: string }) {
  return <span className="route" aria-hidden="true"><ChainLogo info={pocketInfo(from)} size={30} /><ChainLogo info={pocketInfo(to)} size={30} /></span>
}

function Payouts({ state, offset, paidAfter }: { state?: HubState; offset: number; paidAfter: number[] }) {
  const list = state?.obligations ?? []
  if (!state || !list.length) return null
  const typical = median(paidAfter)
  return (
    <section className="panel" aria-labelledby="payouts-title">
      <div className="panel-head">
        <h2 id="payouts-title">Payouts ahead <small>approved by the owner{state.guardian && ', open to the guardian’s veto'}</small></h2>
        {typical !== undefined && (
          <p className="panel-stat" title={`Measured from the hub’s events: from each instalment’s due time to its payment. Slowest ${duration(paidAfter[paidAfter.length - 1])}.`}>
            {paidAfter.length} paid, a median {duration(typical)} after due
          </p>
        )}
      </div>
      <ul className="rows">
        {list.map(o => <PayoutRow key={String(o.id)} o={o} state={state} offset={offset} />)}
      </ul>
    </section>
  )
}

/** Codes of the USDC contract (not the hub's) that mean a payee cannot be credited. */
const CANNOT_RECEIVE: Record<number, string> = { 6: 'The payee’s account does not exist', 11: 'The payee’s USDC trustline is not authorized', 13: 'The payee has no USDC trustline' }

/**
 * Why a due payout is still waiting, from a free simulation of
 * `execute_obligation` at each refresh; undefined while anyone could pay it.
 */
function useWaiting(id: bigint, due: boolean, refresh: bigint): number | undefined {
  const [code, setCode] = useState<number>()
  useEffect(() => {
    if (!due) {
      setCode(undefined)
      return
    }
    const ctl = new AbortController()
    simulateHub('execute_obligation', [{ u64: id }], false, ctl.signal)
      .then(r => setCode(r instanceof ContractError ? r.code : undefined), () => {})
    return () => ctl.abort()
  }, [id, due, refresh])
  return code
}

function PayoutRow({ o, state, offset }: { o: Obligation; state: HubState; offset: number }) {
  const due = useLedgerNow(offset) >= Number(o.due)
  const code = useWaiting(o.id, due, state.now)
  return (
    <li className="lm-activity">
      <span className="lm-day">
        <span className="row-title"><span>{usdc(o.amount)} USDC to {o.payee.tag === 'Stellar' ? <span className="nowrap">{short(o.payee.address, 4, 4)}</span> : chainLabel(o.payee.domain)}</span></span>
        <small className="row-detail">
          {(o.left > 1 && o.every > 0n
            ? [`Standing order ${o.id}`, `${o.left} left, every ${duration(Number(o.every))}`, `next ${dateUtc(Number(o.due))}`]
            : [`Obligation ${o.id}`, `due ${dateUtc(Number(o.due))}`]
          ).map((part, i, all) => <span key={i}><span className="nowrap">{part}{i < all.length - 1 && ' ·'}</span>{i < all.length - 1 && ' '}</span>)}
        </small>
        {code !== undefined && <small className="row-detail waiting">{CANNOT_RECEIVE[code] ?? <><Code code={code} plain /> {lawCode(code).meaning}</>}</small>}
      </span>
      <span className="lm-total">{code !== undefined ? 'Waiting' : <Countdown deadline={Number(o.due)} offset={offset} done="due: anyone can execute" />}</span>
    </li>
  )
}

const RECEIVED = 5

/** Payments into the spokes, newest first, each with the reference its payer gave. */
function Received({ received, readAt, events, history }: { received: ReturnType<typeof useReceived>; readAt?: number; events: ChainEvent[]; history: boolean }) {
  const [all, setAll] = useState(false)
  // Without the archive only the newest blocks were read: an empty list would say nothing true.
  if (!received || (!received.complete && !received.payments.length)) return null
  const { payments } = received
  const list = [...payments].reverse()
  const again = repeats(payments)
  const now = (readAt ?? Date.now()) / 1000
  const counted = (p: Payment) => {
    const e = countedBy(p, events)
    return e && { at: Date.parse(e.closedAt) / 1000, tx: e.txHash }
  }
  // A payment older than the hub events at hand may have been counted by one not loaded.
  // (One no receipt has followed yet is not counted, whatever events are loaded.)
  const covered = events.length ? Date.parse(events[0].closedAt) / 1000 : Infinity
  return (
    <section className="panel" aria-labelledby="received-title">
      <div className="panel-head">
        <h2 id="received-title">Received <small>by invoice reference</small></h2>
        <div className="lm-filter">
          <a href="#/pay">Payment link</a>
          {list.length > 0 && (
            <button type="button" className="csv-button" title="Download these payments as CSV"
              onClick={() => download(`orrery-received-${new Date().toISOString().slice(0, 10)}.csv`, csv(paymentRows(payments, s => pocketInfo(s).label, counted)))}>
              <Download size={14} aria-hidden="true" />CSV
            </button>
          )}
        </div>
      </div>
      {!list.length ? <p className="empty">Nothing yet.</p> : (
        <>
          <ul className="rows events">
            {(all ? list : list.slice(0, RECEIVED)).map(p => <ReceivedRow key={paymentKey(p)} p={p} now={now} counted={counted(p)} waiting={history && p.at >= covered} nth={again.get(paymentKey(p))} />)}
          </ul>
          {!all && list.length > RECEIVED && (
            <button type="button" className="glass-button lm-rim show-more" onClick={() => setAll(true)}>
              Show all <small className="muted">{list.length - RECEIVED} more</small>
            </button>
          )}
        </>
      )}
    </section>
  )
}

function ReceivedRow({ p, now, counted, waiting, nth }: { p: Payment; now: number; counted?: { at: number; tx: string }; waiting: boolean; nth?: number }) {
  const info = pocketInfo(p.spoke)
  const ref = refText(p.ref)
  return (
    <li className="event">
      <Icon3D name="invoice" size={34} className="event-icon" />
      <span className="event-text">
        <span className="row-title">
          {usdc6Exact(BigInt(p.amount6))} USDC · {ref ? <span className="nowrap">{ref}</span> : ref === '' ? 'no reference' : <span className="mono" title={p.ref}>{short(p.ref, 6, 4)}</span>}
          {nth && <span className="lm-chip lm-chip-tint repeat-badge" title="An earlier payment carried the same reference">{ordinal(nth)} payment</span>}
        </span>
        <small className="row-detail">
          <span className="nowrap">on {info.label}</span> · <span className="nowrap">from {short(p.payer, 6, 4)}</span>
          {counted ? <> · <span className="nowrap"><Tx hash={counted.tx}>counted in {duration(Math.max(0, counted.at - p.at))}</Tx></span></>
            : (p.seq === null || (waiting && typeof p.seq === 'number')) && <> · <span className="nowrap">counting…</span></>}
        </small>
      </span>
      <span className="event-meta">
        <time dateTime={new Date(p.at * 1000).toISOString()} title={dateUtc(p.at)}>{ago(now - p.at)}</time>
        <Tx hash={p.tx} pocket={p.spoke} />
      </span>
    </li>
  )
}

type Suggestion = { from: string; to: string; quote: Quote } | { none: string; inBand?: boolean } | { error: string }

/** Stroops as a plain decimal for a link, e.g. 2.015. */
const decimal = (stroops: bigint) => `${stroops / U}${(stroops % U).toString().padStart(7, '0').replace(/0+$/, '').replace(/^(?=.)/, '.')}`

/** Moves into or out of a venue settle in the transaction that makes them. */
const atOnce = (st: HubState | undefined, from: string, to: string) =>
  !!st?.pockets.some(p => (p.name === from || p.name === to) && p.kind.tag === 'Venue')

function NextMove({ state, pending }: { state?: HubState; pending: string }) {
  const [answer, setAnswer] = useState<Suggestion | null>(null)
  const key = state ? [state.d, state.flights.length, state.budget.fee_left, ...state.pockets.map(p => `${p.e}:${p.w}`)].join('|') : ''
  useEffect(() => {
    if (!state) return
    const best = bestMove(state)
    if (!best) {
      setAnswer(state.d === 0n
        ? { none: 'Every pocket is in its band, so any move would raise D. The hub would refuse it with 301.', inBand: true }
        : { none: 'No move gains more than it costs right now, or the money it needs is still in flight.' })
      return
    }
    const from = state.pockets[best.from].name
    const to = state.pockets[best.to].name
    const controller = new AbortController()
    askHub(from, to, best.quote.amount, controller.signal)
      .then(result => setAnswer(result instanceof ContractError
        ? { none: `The hub refused the best candidate with ${result.code} ${lawCode(result.code).name}.` }
        : { from, to, quote: result }))
      .catch(() => { if (!controller.signal.aborted) setAnswer({ error: 'Could not reach testnet to confirm it.' }) })
    return () => controller.abort()
    // The key holds everything bestMove reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return (
    <section className="panel next-move" aria-labelledby="next-title" aria-live="polite">
      <div className="panel-head"><h2 id="next-title">Next lawful move</h2></div>
      {!answer ? <p className="empty">{state ? 'Asking the hub…' : pending}</p>
        : 'error' in answer ? <p className="empty">{answer.error}</p>
        : 'none' in answer ? (
          <>
            {answer.inBand && state && (
              <span className="in-band" aria-hidden="true">
                {state.pockets.map(p => <span key={p.name}><ChainLogo info={infoFor(p.name, p.kind)} size={30} /><i><Check size={10} strokeWidth={3.4} /></i></span>)}
              </span>
            )}
            <p className="empty">{answer.none}</p>
          </>
        )
        : (
          <>
            <p className="move-line"><b><ChainLogo info={pocketInfo(answer.from)} size={28} />{pocketInfo(answer.from).short}</b><ArrowRight size={16} aria-hidden="true" /><span className="sr-only">to</span><b><ChainLogo info={pocketInfo(answer.to)} size={28} />{pocketInfo(answer.to).short}</b><span className="num">{usdc(answer.quote.amount)} USDC</span></p>
            <dl className="facts compact">
              <div><dt>D falls by</dt><dd className="num">{weighted(answer.quote.gain)}</dd></div>
              <div><dt>Fee</dt><dd className="num">{usdc(answer.quote.fee)}</dd></div>
              <div><dt>Tip</dt><dd className="num">{usdc(answer.quote.tip)}</dd></div>
              {atOnce(state, answer.from, answer.to)
                ? <div><dt>Settles</dt><dd>At once</dd></div>
                : <div><dt>Lands within</dt><dd className="num">{duration(Number(answer.quote.deadline) - Number(state?.now ?? 0n))}</dd></div>}
            </dl>
            <p className="fine">Confirmed by <code>quote_move</code> just now. Any account can send it with <code>move_funds</code>.</p>
            {canSign && <a className="more" href={`#/challenge/move/${answer.from}/${answer.to}/${decimal(answer.quote.amount)}`}>Send it yourself <ArrowRight size={16} aria-hidden="true" /></a>}
          </>
        )}
    </section>
  )
}

function Events({ events, history, since, readAt, pending, labels, counts }: { events: ReturnType<typeof useTreasury>['events']; history: boolean; since?: number; readAt?: number; pending?: string; labels: Map<string, string>; counts: Map<string, string[]> }) {
  const [filter, setFilter] = useState<'all' | Kind>('all')
  const [shown, setShown] = useState(PAGE)
  const lines = useMemo(() => {
    const atOnce = settledAtOnce(events)
    // Checkpoints are the graph's data points, not news. A receipt names the payments it counted.
    return events.filter(e => e.name !== 'checkpoint').map(e => {
      const line = describe(e, atOnce)
      const refs = counts.get(e.id)
      return { e, line: refs ? { ...line, detail: `${line.detail} · ${countsText(refs)}` } : line }
    }).reverse()
  }, [events, counts])
  const visible = filter === 'all' ? lines : lines.filter(item => item.line.kind === filter)
  // Events that arrive while the page is open rise in, once. (Idempotent, so safe in render.)
  const known = useRef<Set<string> | null>(null)
  const arrived = useRef(new Set<string>())
  if (history) {
    if (!known.current) known.current = new Set(events.map(e => e.id))
    else for (const e of events) if (!known.current.has(e.id)) { known.current.add(e.id); arrived.current.add(e.id) }
  }
  const first = events[0]
  const now = (readAt ?? Date.now()) / 1000
  return (
    <section className="panel" aria-labelledby="events-title">
      <div className="panel-head">
        <h2 id="events-title">Events{first && <small>{lines.length} since {dateUtc(Date.parse(first.closedAt) / 1000).split(',')[0]}{since !== undefined && since > HUB.ledger ? ', the RPC’s 7-day window' : ''}</small>}</h2>
        <div className="lm-filter" role="group" aria-label="Show">
          {FILTERS.map(f => (
            <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => { setFilter(f.id); setShown(PAGE) }}>{f.name}</button>
          ))}
          {visible.length > 0 && (
            <button type="button" className="csv-button" title="Download these events as CSV"
              onClick={() => download(`orrery-${filter === 'all' ? 'events' : FILTERS.find(f => f.id === filter)?.name.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`, eventsCsv(visible))}>
              <Download size={14} aria-hidden="true" />CSV
            </button>
          )}
        </div>
      </div>
      {!history && !events.length ? <p className="empty">{pending ?? 'Reading the hub’s events from Stellar RPC…'}</p>
        : !visible.length ? <p className="empty">None yet.</p> : (
          <>
            <ul className="rows events">
              {visible.slice(0, shown).map(({ e, line }) => {
                return (
                  <li key={e.id} className="event" data-kind={line.kind} data-fresh={arrived.current.has(e.id) || undefined}>
                    <Icon3D name={eventIcon(e)} size={34} className="event-icon" />
                    <span className="event-text">
                      <span className="row-title">{line.code ? <>Refused <Code code={line.code} /></> : line.title}</span>
                      <small className="row-detail">{line.detail}{line.actor && <> · <span className="nowrap">{labels.get(line.actor) ?? short(line.actor, 4, 4)}</span></>}</small>
                    </span>
                    <span className="event-meta">
                      <time dateTime={e.closedAt} title={dateUtc(Date.parse(e.closedAt) / 1000)}>{ago(now - Date.parse(e.closedAt) / 1000)}</time>
                      <Tx hash={e.txHash} />
                    </span>
                  </li>
                )
              })}
            </ul>
            {visible.length > shown && (
              <button type="button" className="glass-button lm-rim show-more" onClick={() => setShown(shown + PAGE * 2)}>
                Show more <small className="muted">{visible.length - shown} left</small>
              </button>
            )}
          </>
        )}
    </section>
  )
}

/** How long flights took to land, per rail, measured from this hub's events. */
function FlightTimes({ m, history }: { m: ReturnType<typeof measured>; history: boolean }) {
  if (!history || !m.rails.length) return null
  const ends = (r: Rail) => (r.way === 'across' ? r.rail.split('>') : r.way === 'out' ? ['vault', r.rail] : [r.rail, 'vault'])
  return (
    <section className="panel" aria-labelledby="times-title">
      <div className="panel-head"><h2 id="times-title">Flight times <small>from the move to its landing</small></h2></div>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Flight times table">
        <table className="table times-table">
          <thead>
            <tr><th scope="col">Rail</th><th scope="col">Landed</th><th scope="col">On time</th><th scope="col">Median</th><th scope="col">Slowest</th></tr>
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
      <p className="fine">{m.atOnce} more moves went in or out of the venue and landed in the same transaction. <code>npm run stats</code> measures every hub.</p>
    </section>
  )
}

function Movers({ events, history, labels }: { events: ReturnType<typeof useTreasury>['events']; history: boolean; labels: Map<string, string> }) {
  const rows = useMemo(() => movers(events), [events])
  const [all, setAll] = useState(false)
  if (!history || !rows.length) return null
  // The busiest movers, and every account the page can name; the rest on request.
  const shown = all ? rows : rows.filter((r, i) => i < MOVERS || labels.has(r.address))
  return (
    <section className="panel" aria-labelledby="movers-title">
      <div className="panel-head"><h2 id="movers-title">Movers <small>anyone who moved the treasury, or tried</small></h2></div>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Movers table">
        <table className="table movers-table">
          <thead>
            <tr><th scope="col">Account</th><th scope="col">Moves</th><th scope="col">Landed on time</th><th scope="col">D removed</th><th scope="col">Tips earned</th><th scope="col">Refused</th></tr>
          </thead>
          <tbody>
            {shown.map(r => (
              <tr key={r.address}>
                <th scope="row"><Account address={r.address} />{labels.has(r.address) && <small className="muted"> {labels.get(r.address)}</small>}</th>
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
      <p className="fine">Tips come out of the daily tip budget, paid per unit of D removed, and only when the money lands on time. <a className="inline" href="#/docs/agents">How to move it</a></p>
    </section>
  )
}
