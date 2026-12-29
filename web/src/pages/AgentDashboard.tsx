import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, ArrowRightLeft, BadgeCheck, ChevronDown, ChevronsUpDown, CirclePlay, Clock3, CodeXml, Coins, FlaskConical, Radio, RefreshCw } from 'lucide-react'
import { Account, Tx } from '../components/Bits.tsx'
import { Icon3D } from '../components/Icon3D.tsx'
import { PageHead } from '../components/Shell.tsx'
import { agentActivity, readOperations, roles, type Agent, type AgentAction } from '../data/agentActivity.ts'
import type { AgentEvent } from '../data/agentProtocol.ts'
import { AGENT_ACCOUNTS, HUB, isExample, stellar } from '../data/config.ts'
import { clockUtc, dateUtc, short, when } from '../data/format.ts'
import { describe } from '../data/history.ts'
import type { ChainEvent, HubState } from '../data/model.ts'
import { dashboardHref } from '../data/personalAgent.ts'
import { queryOf, treasuryHref } from '../data/route.ts'
import { refresh, useFreshReading } from '../data/store.ts'
import { useVisit } from '../data/visit.ts'
import { GlassWindow } from '../lumen/components/Glass.tsx'
import { PersonalAgent } from './HostedAgent.tsx'
import { AgentSetup, TreasuryPicker, TreasuryPlan } from './AgentSetup.tsx'
import { usePersonalAgent } from './usePersonalAgent.ts'
import { AgentSimulator } from './AgentSimulator.tsx'
import '../styles/agentDashboard.css'

const names = { pilot: 'Pilot', relayer: 'Relayer', personal: 'My agent' }
const club = HUB.contractId

// Check the accounts when an event arrives. Horizon can trail the event feed,
// so retry even during quiet periods. Keep earlier matches on a failed read.
function useOperations(account: string | undefined, latest: string | undefined, retry: number) {
  const [result, setResult] = useState<{ account: string; hashes?: Set<string>; error?: boolean; retry: number }>()
  useEffect(() => {
    if (!account || !stellar.horizon) return
    const horizon = stellar.horizon
    let pending: AbortController | undefined
    let timer: number
    async function read() {
      window.clearTimeout(timer)
      pending?.abort()
      if (document.hidden || !account) return
      pending = new AbortController()
      const { signal } = pending
      try {
        const hashes = await readOperations(horizon, account, AbortSignal.any([signal, AbortSignal.timeout(12_000)]))
        if (!signal.aborted) setResult({ account, hashes, retry })
      } catch {
        if (!signal.aborted) setResult(old => ({ account, hashes: old?.account === account ? old.hashes : undefined, error: true, retry }))
      }
      if (!signal.aborted) timer = window.setTimeout(read, 60_000)
    }
    document.addEventListener('visibilitychange', read)
    void read()
    return () => {
      pending?.abort()
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', read)
    }
  }, [account, latest, retry])
  if (!account || !stellar.horizon) return { error: true, hashes: undefined, retry }
  return result?.account === account ? result : undefined
}

type Panel = 'treasuries' | 'setup' | 'switch' | 'switchMcp' | 'developer' | 'simulator'

export function AgentDashboard({ invalid }: { invalid: boolean }) {
  const { id, role, state, error, missing, readAt, events, eventsError, eventsReadAt, agentAccounts, agentReads, labels, card } = useVisit('history')
  const [retry, setRetry] = useState(0)
  const [panel, setPanel] = useState<Panel | undefined>(() => {
    const setup = queryOf(window.location.hash).get('setup')
    return setup === null ? undefined : setup === 'mcp' ? 'developer' : 'setup'
  })
  const fresh = useFreshReading(readAt) && !error && !missing && !invalid
  const current = useFreshReading(eventsReadAt) && !eventsError
  const live = fresh ? state : undefined
  const personal = usePersonalAgent(id, role === 'owner' && !invalid && !missing ? state?.owner : undefined)
  const accounts = agentAccounts ?? AGENT_ACCOUNTS
  const latest = eventsReadAt ? events.at(-1)?.id : undefined
  const pilot = useOperations(accounts.pilot, latest, retry)
  const relayer = useOperations(accounts.relayer, latest, retry)
  const actions = useMemo(() => agentActivity(events, accounts, { pilot: pilot?.hashes, relayer: relayer?.hashes }),
    [accounts, events, pilot, relayer])
  const updating = pilot?.retry !== retry || relayer?.retry !== retry
  const offline = !!error || (!!state && !fresh)
  const partial = !!eventsError || (!!eventsReadAt && !current)
  const status = offline ? 'Balances unavailable' : fresh ? 'Stellar testnet' : 'Connecting to Stellar'
  const name = card?.name || (id === club ? 'Comet Club' : short(id, 6, 6))
  const showHelpers = id === club || (state?.pockets.length ?? 0) > 1
  const showPlan = role === 'owner' && !card?.shares
  const close = () => {
    if (queryOf(window.location.hash).has('setup')) window.history.replaceState(null, '', dashboardHref(id))
    setPanel(undefined)
  }
  function open(next: Panel) {
    setPanel(next)
  }
  if (invalid || missing) return (
    <main id="main" className="page agent-board" tabIndex={-1}>
      <PageHead title="Agents" />
      <section className="panel agent-missing">
        <h2>We could not find that treasury.</h2>
        <p>Check the contract address or select a treasury from this browser.</p>
        <button type="button" className="agent-primary" onClick={() => open('treasuries')}>Choose a treasury</button>
        <a className="more" href={dashboardHref(club)}>View Comet Club<ArrowRight size={15} aria-hidden="true" /></a>
      </section>
      {panel === 'treasuries' && <TreasuryPicker id="" close={close} />}
    </main>
  )
  return (
    <main id="main" className="page agent-board" tabIndex={-1}>
      <PageHead title="Agents">
        <span className="agent-sync" data-fresh={fresh}><i />{status}{fresh && state && <time>{clockUtc(Number(state.now))}</time>}</span>
        <button className="agent-refresh" type="button" aria-label="Refresh agent data" title="Refresh agent data"
          disabled={updating} onClick={() => { refresh(id); personal.refresh(); setRetry(n => n + 1) }}><RefreshCw size={17} aria-hidden="true" /></button>
        <button type="button" className="agent-club" onClick={() => open('treasuries')} aria-label={'Choose a treasury, current selection ' + name}>
          <Icon3D name={id === club ? 'comet' : 'vault'} size={26} /><b>{name}</b><ChevronsUpDown size={15} aria-hidden="true" />
        </button>
      </PageHead>

      {(offline || partial || pilot?.error || relayer?.error) && <div className="agent-warning" role="status">
        {offline && <p>Waiting for fresh data. Hosted agents check Stellar independently. <a className="inline" href="#/agents/payment">Replay a recorded payment</a>.</p>}
        {partial && <p>Activity updates stopped. Only previously loaded transactions are available.</p>}
        {(pilot?.error || relayer?.error) && <p>Some activity is missing. We could not check {pilot?.error && relayer?.error ? 'either account' : pilot?.error ? 'Pilot’s account' : 'the Relayer account'} on Stellar.</p>}
      </div>}

      <PersonalAgent id={id} agent={personal} state={live} open={() => open('setup')} />
      <div className="agent-bar">
        <a href={treasuryHref(id)}>{isExample(id) ? 'Example treasury' : role === 'owner' ? 'Your treasury' : 'Shared treasury'}<ArrowRight size={14} aria-hidden="true" /></a>
        <button type="button" onClick={() => open('developer')}><CodeXml size={16} aria-hidden="true" />Connect MCP</button>
        <button type="button" onClick={() => open('simulator')}><FlaskConical size={16} aria-hidden="true" />Simulator</button>
      </div>
      <div className="agent-tools">
        <Activity id={id} showHelpers={showHelpers} actions={actions} labels={labels} events={events} history={personal.agent?.history}
          loading={(!eventsReadAt && !partial) || updating} />
        <TreasuryPlan id={id} state={live} labels={labels} owner={showPlan} />
      </div>
      {showHelpers && <section aria-labelledby="helpers-heading">
        <h2 id="helpers-heading">Orrery helpers</h2>
        <div className="agent-pair">
          {roles.map(agent => <Profile key={agent} agent={agent} id={id} account={accounts[agent]} state={live}
            last={actions.find(a => a.agent === agent)?.event} read={agentReads?.[agent]}
            loading={!partial && (!eventsReadAt || !(agent === 'pilot' ? pilot : relayer))} />)}
        </div>
      </section>}
      <Examples />
      {(panel === 'setup' || panel === 'developer') && <AgentSetup id={id} name={name} state={live} agent={personal}
        developer={panel === 'developer'} close={close} change={mcp => open(mcp ? 'switchMcp' : 'switch')} />}
      {panel === 'treasuries' && <TreasuryPicker id={id} close={close} />}
      {panel === 'switch' && <TreasuryPicker id={id} setup="hosted" close={() => setPanel('setup')} />}
      {panel === 'switchMcp' && <TreasuryPicker id={id} setup="mcp" close={() => setPanel('developer')} />}
      {panel === 'simulator' && <GlassWindow title="Decision simulator" className="sim-window" onClose={close}>
        <AgentSimulator state={live} offline={offline} />
      </GlassWindow>}
    </main>
  )
}

function Profile({ agent, id, account, state, last, read, loading }: {
  agent: Agent; id: string; account?: string; state?: HubState; last?: ChainEvent; read?: number; loading: boolean
}) {
  const pilot = agent === 'pilot'
  const due = state?.obligations.filter(o => o.due <= state.now).length
  const pending = state?.flights.length
  const late = state?.flights.some(f => f.deadline < state.now)
  const work = !state ? 'Status unavailable' : pilot && id !== club ? 'View targets' : pilot
    ? due ? `${due} payout${due === 1 ? '' : 's'} due` : 'No payouts due'
    : late ? 'Transfer overdue' : pending ? `${pending} in transit` : 'No transfers in transit'
  const link = pilot ? treasuryHref(id, id === club ? 'payouts' : 'networks') : treasuryHref(id, 'networks', 'transfers')
  return (
    <section className="agent-profile lm-rim" data-agent={agent}>
      <div className="agent-orbit"><Icon3D name={pilot ? 'robot' : 'antenna'} size={110} /></div>
      <div className="agent-bio">
        <h2>{names[agent]}{account && <Account address={account} />}</h2>
        <p>{pilot ? id === club ? 'Sends funded payments when due and moves funds toward the owner’s targets.' : 'Moves funds between supported networks to meet the owner’s targets.'
          : 'Delivers transfer messages and brings receipts back to Stellar.'}</p>
      </div>
      <div className="agent-work">
        <a href={link} data-alert={!!state && (pilot ? !!due : late)}>{work}<ArrowRight size={14} aria-hidden="true" /></a>
        {read ? <span title={dateUtc(read / 1000)}>Last check {when(read / 1000)}</span>
          : loading ? <span>Checking activity…</span>
          : last ? <span>Last action <Tx hash={last.txHash}>{when(Date.parse(last.closedAt) / 1000)}</Tx></span>
          : <span>No action found</span>}
      </div>
    </section>
  )
}

const pageSize = 5
function Activity({ id, events, actions, labels, loading, showHelpers, history }: {
  id: string; events: ChainEvent[]; actions: AgentAction[]; labels: Record<string, string>; loading: boolean; showHelpers: boolean
  history?: AgentEvent[]
}) {
  const [selected, setFilter] = useState<Agent | 'personal' | 'all' | 'paid'>('all')
  const personal = useMemo(() => new Set(history?.flatMap(entry => entry.kind === 'sent' && entry.hash ? [entry.hash] : [])), [history])
  const filter = selected === 'personal' && !personal.size ? 'all' : selected
  const [limit, setLimit] = useState(pageSize)
  const rows = useMemo(() => {
    const known = new Map<string, Agent | 'personal'>(actions.map(a => [a.event.id, a.agent]))
    for (const event of events) {
      if (personal.has(event.txHash) && (event.name === 'paid' || event.name === 'moved')) known.set(event.id, 'personal')
    }
    return events.filter(e => filter === 'paid' ? e.name === 'paid'
      : filter === 'all' ? known.has(e.id) || e.name === 'paid' : known.get(e.id) === filter)
      .slice(-limit - 1).reverse().map(event => ({ event, agent: known.get(event.id) }))
  }, [actions, events, filter, limit, personal])
  return (
    <section className="panel agent-activity" aria-labelledby="activity-heading">
      <div className="panel-head">
        <h2 id="activity-heading">Recent activity</h2>
        {(showHelpers || personal.size > 0) && <div className="lm-filter" role="group" aria-label="Filter by agent">
          {(['all', 'paid', ...(personal.size ? ['personal' as const] : []), ...(showHelpers ? roles : [])] as const).map(key => <button type="button" key={key} aria-pressed={filter === key}
            onClick={() => { setFilter(key); setLimit(pageSize) }}>{key === 'all' ? 'All' : key === 'paid' ? 'Payouts' : names[key]}</button>)}
        </div>}
      </div>
      {loading ? <p className="empty" role="status">Matching Stellar transactions…</p>
        : !rows.length && <p className="empty">{showHelpers ? 'No matching activity in the available records.' : 'No payments in the available records. Sent payments will appear here.'}</p>}
      <ol>
        {rows.slice(0, limit).map(({ agent, event }) => {
          const { name, txHash, closedAt } = event
          const at = Date.parse(closedAt) / 1000
          const Icon = name === 'checkpoint' ? Clock3 : name === 'tip_claimed' ? Coins
            : name === 'landed' ? BadgeCheck : agent === 'relayer' ? Radio : ArrowRightLeft
          return (
            <li key={event.id} data-agent={agent}>
              <span><Icon size={19} aria-hidden="true" /></span>
              <div>
                <b>{describe(event, { labels }).title}</b>
                <small>{agent ? names[agent] : 'Treasury payout'}<time dateTime={closedAt} title={dateUtc(at)}>{when(at)}</time></small>
              </div>
              <Tx hash={txHash} />
            </li>
          )
        })}
      </ol>
      <div className="agent-list-end">
        {rows.length > limit && <button type="button" onClick={() => setLimit(n => n + pageSize)}>Show more<ChevronDown size={15} aria-hidden="true" /></button>}
        <a href={treasuryHref(id, 'activity')}>Treasury history<ArrowRight size={15} aria-hidden="true" /></a>
      </div>
      <details>
        <summary>How we identify agents</summary>
        <p>We use the account named in each transfer or reward. For other actions, we match the treasury’s transactions to each account’s latest 50 Stellar operations. After owner verification, “My agent” matches confirmed transactions in your private history. We show only the latest balance snapshot per agent. “Treasury payout” means we could not match the sender.</p>
        <p>Last action shows a recorded transaction in your time zone. A hosted console can also report when an agent last checked Stellar. Quiet periods can occur while agents are running.</p>
      </details>
    </section>
  )
}

function Examples() {
  return (
    <section className="agent-examples" aria-labelledby="examples-heading">
      <h2 id="examples-heading">Recorded examples</h2>
      <nav aria-label="Recorded examples">
        <a href="#/agents/payment"><Icon3D name="calendar" />Scheduled payment<CirclePlay aria-hidden="true" /></a>
        <a href="#/agents/transfer"><Icon3D name="orbit" />Transfer to Arc<CirclePlay aria-hidden="true" /></a>
        <a href="#/agents/challenge"><Icon3D name="shield" />A refused request<CirclePlay aria-hidden="true" /></a>
      </nav>
    </section>
  )
}
