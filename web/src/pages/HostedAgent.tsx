import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Check, ChevronDown, CirclePlay, Eye, KeyRound, Pause, Play, Plus, Send, Settings2, ShieldCheck, Wallet } from 'lucide-react'
import { AccountWindow } from '../components/AccountWindow.tsx'
import { Account, Tx } from '../components/Bits.tsx'
import { Choice, Field, Problem, Submit } from '../components/Form.tsx'
import { Icon3D } from '../components/Icon3D.tsx'
import { canSign } from '../data/account.ts'
import { CHECK_MS, limitOf, policyOf, type AgentOperation, type AgentPolicy, type AgentView } from '../data/agentProtocol.ts'
import { chainLabel, infoFor, isExample, SPOKES, VAULT } from '../data/config.ts'
import { dateUtc, usdcExact as money, when } from '../data/format.ts'
import { remember } from '../data/mine.ts'
import { counted, type HubState } from '../data/model.ts'
import { checkPlan } from '../data/personalAgent.ts'
import { treasuryHref } from '../data/route.ts'
import type { Personal } from './usePersonalAgent.ts'

const modeLabel = { watch: 'Watch only', review: 'Ask me first', auto: 'Automatic' }
const networks = [VAULT, ...SPOKES]
const networkNames = (ids: number[]) => networks.filter(n => ids.includes(n.domain)).map(n => n.short).join(', ')

function Operation({ op }: { op: AgentOperation }) {
  const fee = BigInt(op.fee)
  if (op.kind === 'transfer') return <p><b>Transfer {money(BigInt(op.total))} USDC</b> from {infoFor(op.from).short} to {infoFor(op.to).short}. Delivery costs up to {money(fee)} USDC.</p>
  return <>
    <p><b>Send {money(BigInt(op.total) - fee)} USDC</b> on {chainLabel(op.domain)}. Delivery costs up to {money(fee)} USDC.</p>
    <p>Payout #{op.id} · Due {when(Number(op.due))}</p>
    <code>{op.recipient}</code>
  </>
}

function Review({ personal, view }: { personal: Personal; view: AgentView }) {
  const pending = view.pending
  if (!pending) return null
  const answer = (action: 'allow' | 'decline') => personal.run({ action, revision: view.revision, proposal: pending.id })
  return (
    <div className="agent-review">
      <h3>{pending.authorized ? 'Checking your approval' : 'Review this action'}</h3>
      <Operation op={pending.operation} />
      <p>Muse · {pending.reason}</p>
      {!pending.authorized && <>
        <p>Expires {when(pending.expires / 1000)}. Other helpers can still act.</p>
        <div className="personal-actions">
          <button type="button" className="agent-primary" disabled={!!personal.busy || personal.offline} onClick={() => void answer('allow')}>Allow once</button>
          <button type="button" disabled={!!personal.busy} onClick={() => void answer('decline')}>Skip this action</button>
        </div>
      </>}
    </div>
  )
}

function History({ view }: { view: AgentView }) {
  const [limit, setLimit] = useState(5)
  return <details className="agent-private-log">
    <summary>Private activity<ChevronDown size={16} aria-hidden="true" /></summary>
    <ol>{view.history.slice(0, limit).map((entry, index) =>
      <li key={entry.at + '-' + index} data-kind={entry.kind}>
        <time title={dateUtc(entry.at / 1000)}>{when(entry.at / 1000)}</time>
        <span>{entry.message} {entry.hash && <Tx hash={entry.hash} />}</span>
      </li>)}</ol>
    {limit < view.history.length && <button type="button" onClick={() => setLimit(limit + 10)}>Show earlier activity</button>}
  </details>
}

export function PersonalAgent({ id, agent: personal, state, open }: { id: string; agent: Personal; state?: HubState; open: () => void }) {
  const { agent, owner, busy, offline, error } = personal
  const policy = agent?.policy
  const last = agent?.checked
  const current = last && Date.now() - last < CHECK_MS * 3
  const status = offline ? 'Status unavailable' : !agent?.active ? 'Paused' : agent.issue ? 'Check needed' :
    !last ? 'Starting' : !current ? 'Check delayed' : agent.pending && !agent.pending.authorized ? 'Needs review' : 'Running'
  const lastChoice = agent?.history.find(event => (event.kind === 'decision' && !event.hash) || event.kind === 'sent' || event.kind === 'review')
  const guest = !agent && !!state && !owner
  const empty = !!agent && !!owner && !!state && (counted(state) === 0n || !state.obligations.length)
  return (
    <section className="personal-agent" aria-labelledby="personal-title">
      <Icon3D name="robot" size={74} />
      <div>
        <h2 id="personal-title">{policy?.name ?? 'Your payment agent'}
          {agent && <small data-running={status === 'Running'}>{status}</small>}
        </h2>
        {agent && policy ? <>
          <p>{modeLabel[policy.mode]} · {networkNames(policy.networks)} · {policy.mode === 'watch'
            ? 'Warn below ' + policy.minimum + ' USDC' : 'Up to ' + policy.maximum + ' USDC per action'}</p>
          <p>{last ? <>Last server check <time title={dateUtc(last / 1000)}>{when(last / 1000)}</time></> : agent.active ? 'Waiting for a server check' : 'Checks stopped'}
            {personal.model && <span className="agent-model"> · {personal.model === 'muse-ember-1.1' ? 'Muse Ember 1.1' : personal.model}</span>}</p>
        </> : <>
          <p>Check balances, send approved payouts or balance networks. Your agent runs on Orrery even when you close your browser.</p>
          {guest && <p>Only the treasury owner can manage an agent here. Open your own treasury to start one, or watch the 90-second replay.</p>}
        </>}
        <div role="status">
          {agent && <p>{offline ? 'Cannot reach the server. Showing the last update.' : agent.issue ?? agent.message}</p>}
          {(busy || error) && <p>{busy || error}</p>}
        </div>
      </div>
      <div className="personal-actions">
        {guest ? <>
          <a className="agent-primary" href="#/new?kind=cash&agents"><Plus size={18} aria-hidden="true" />Start my agent</a>
          <a className="agent-secondary" href="#/agents/payment"><CirclePlay size={16} aria-hidden="true" />Watch replay</a>
          <button type="button" disabled={!!busy} onClick={open}>Owner access</button>
        </> : <>
          {agent && <button type="button" disabled={!!busy || (!agent.active && !state)}
            onClick={() => void personal.run({ action: agent.active ? 'pause' : 'resume', revision: agent.revision })}>
            {agent.active ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}{agent.active ? 'Pause' : 'Resume'}
          </button>}
          <button type="button" className="agent-primary" disabled={!!busy} onClick={open}>
            {agent ? <Settings2 size={17} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}
            {agent ? 'Edit setup' : owner && !personal.unlocked ? 'Open my agent' : 'Set up agent'}
          </button>
        </>}
      </div>
      {agent && <div className="personal-log">
        {empty && <div className="personal-next">
          <span>{counted(state) === 0n
            ? 'Next: add free test USDC and schedule a payout (for example in 2 min) so your agent has live work.'
            : 'Next: schedule a payout (for example in 2 min) to watch your agent run while this tab is closed.'}</span>
          <div>
            {counted(state) === 0n && <a href={treasuryHref(id) + '?put'}>Put test USDC in<ArrowRight size={14} aria-hidden="true" /></a>}
            {!state.obligations.length && <a href={treasuryHref(id, 'payouts')}>Plan a payout<ArrowRight size={14} aria-hidden="true" /></a>}
          </div>
        </div>}
        <Review personal={personal} view={agent} />
        {!agent.pending && lastChoice && <p><b>Latest decision</b> · {lastChoice.message} {lastChoice.hash && <Tx hash={lastChoice.hash} />}</p>}
        <History view={agent} />
      </div>}
    </section>
  )
}

export function HostedSetup({ id, state, personal, close, choose }: {
  id: string; state?: HubState; personal: Personal; close: () => void; choose: () => void
}) {
  const [account, setAccount] = useState(false)
  const [editing, setEditing] = useState(personal.unlocked)
  if (!state) return <p className="setup-example">Waiting for a current treasury reading.</p>
  if (!personal.owner) return (
    <div className="form agent-gate">
      <h3><ShieldCheck size={19} aria-hidden="true" />Owner access required</h3>
      <p>Only the owner can start, change or stop a personal agent. Sign in with the account that owns this treasury or choose one you own.</p>
      <p>Owner <Account address={state.owner} /></p>
      <button className="agent-create" type="button" onClick={choose}><ArrowRight size={18} aria-hidden="true" />Choose another treasury</button>
      <a className="agent-create" href="#/new?kind=cash&agents"><Plus size={18} aria-hidden="true" />Open a new treasury</a>
      <button className="agent-create" type="button" onClick={() => setAccount(true)}><Wallet size={18} aria-hidden="true" />Use the owner account</button>
      {account && <AccountWindow onClose={() => setAccount(false)} />}
    </div>
  )
  if (!personal.unlocked) return (
    <form className="form agent-gate" onSubmit={async e => {
      e.preventDefault()
      if (await personal.run({ action: 'view' })) setEditing(false)
    }}>
      <h3><KeyRound size={18} aria-hidden="true" />Verify ownership</h3>
      <p>Use <Account address={personal.owner} /> to open your private settings and decision history.</p>
      <p className="form-note">This signature only opens a read session. It costs no XLM and cannot approve a payment. Your key stays on your device.</p>
      <Problem>{!canSign ? 'Use HTTPS or localhost to sign.' : personal.error}</Problem>
      <Submit disabled={!canSign} busy={personal.busy}>Verify and continue</Submit>
    </form>
  )
  if (personal.agent && !editing) return <div className="form agent-gate">
    <h3>{personal.agent.policy.name}</h3>
    <p>{modeLabel[personal.agent.policy.mode]} · {personal.agent.active ? 'Enabled' : 'Paused'}</p>
    <p>{personal.agent.issue ?? personal.agent.message}</p>
    <button className="agent-create" type="button" onClick={close}><ArrowRight size={18} aria-hidden="true" />View activity and controls</button>
    <button className="agent-create" type="button" onClick={() => setEditing(true)}><Settings2 size={18} aria-hidden="true" />Edit setup</button>
  </div>
  return <PolicyForm key={personal.agent?.revision ?? 'new'} id={id} state={state} personal={personal} close={close} />
}

function PolicyForm({ id, state, personal, close }: { id: string; state: HubState; personal: Personal; close: () => void }) {
  const existing = personal.agent
  const [form, setForm] = useState<AgentPolicy>(existing?.policy ?? {
    name: 'My agent', mode: 'watch', payouts: true, transfers: false,
    minimum: '5', maximum: '5', reviewAbove: '', instructions: '', networks: [VAULT.domain],
  })
  const [confirm, setConfirm] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [step, setStep] = useState(1)
  const heading = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    heading.current?.closest('.policy-body')?.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }, [step])
  const update = (changes: Partial<AgentPolicy>) => {
    setConfirm(false)
    setRemoving(false)
    setForm({ ...form, ...changes })
  }
  const watch = form.mode === 'watch'
  const auto = form.mode === 'auto'
  const valid = policyOf(form)
  const ready = valid && checkPlan(state, valid).eligible.length
  const full = !existing && personal.available === false
  const linked = state.pockets.flatMap(p => p.kind.tag === 'Spoke' ? [p.kind.domain] : p.kind.tag === 'Vault' ? [VAULT.domain] : [])
  const missingRoute = form.transfers && form.networks.filter(n => linked.includes(n)).length < 2
  const tasks = [form.payouts && 'Payouts', form.transfers && 'Transfers'].filter(Boolean).join(' and ')
  const firstReady = !full && !!form.name.trim() && (form.payouts || form.transfers)
  const canReview = !!valid && !full && !missingRoute
  const start = async (e: FormEvent) => {
    e.preventDefault()
    if (personal.busy) return
    if (step === 1) {
      if (firstReady) { setRemoving(false); setStep(2) }
      return
    }
    if (step === 2) {
      if (canReview) { setConfirm(false); setStep(3) }
      return
    }
    if (!valid || full || missingRoute || !confirm) return
    if (await personal.run({ action: 'save', policy: valid, revision: existing?.revision ?? '' })) {
      if (!isExample(id)) remember(id)
      close()
    }
  }
  return (
    <form className="form policy-form" onSubmit={start}>
      <div className="policy-body" aria-busy={!!personal.busy} inert={!!personal.busy}>
        <div className="policy-step" ref={heading} tabIndex={-1}><b>{['Tasks and permissions', 'Networks and limits', 'Review setup'][step - 1]}</b><span>Step {step} of 3</span></div>
        {step === 1 ? <>
          <Field label="Agent name" maxLength={40} value={form.name} onChange={e => update({ name: e.target.value })}
            problem={!form.name.trim() ? 'Enter a name.' : undefined} />
          <Choice label="How should it act?" value={form.mode} onPick={(mode: AgentPolicy['mode']) => update({ mode, reviewAbove: '' })}
            options={[{ id: 'watch', name: modeLabel.watch, icon: Eye }, { id: 'review', name: modeLabel.review, icon: ShieldCheck }, { id: 'auto', name: modeLabel.auto, icon: Send }]} />
          <p className="form-note">{watch ? 'Show alerts and suggestions here. Never send transactions.' : auto
            ? 'Muse can choose from actions inside your limits. You can require review above an amount.'
            : 'Review each suggestion here. Only actions you allow can go ahead. Requests expire after 15 minutes.'}</p>
          <fieldset className="policy-tasks">
            <legend>Tasks</legend>
            <label className="agent-consent"><input type="checkbox" checked={form.payouts} onChange={e => update({ payouts: e.target.checked })} />
              {watch ? 'Check scheduled payouts' : 'Send due, owner-approved payouts'}</label>
            <label className="agent-consent"><input type="checkbox" checked={form.transfers} disabled={linked.length < 2}
              onChange={e => update({ transfers: e.target.checked })} />{watch ? 'Check network targets' : 'Transfer funds toward network targets'}</label>
            {linked.length < 2 && <p className="form-note"><a className="inline" href={treasuryHref(id, 'networks')}>Add a second network</a> to enable transfers.</p>}
          </fieldset>
          <Problem>{full ? 'All testnet agent slots are in use.' : !tasks ? 'Choose at least one task.' : undefined}</Problem>
        </> : step === 2 ? <>
          <fieldset className="policy-networks">
            <legend>Allowed networks</legend>
            <div>{networks.map(n => {
              const selected = form.networks.includes(n.domain)
              return <button type="button" key={n.domain} aria-pressed={selected} onClick={() => update({
                networks: selected ? form.networks.filter(d => d !== n.domain) : [...form.networks, n.domain],
              })}>{selected && <Check size={14} aria-hidden="true" />}{n.short}</button>
            })}</div>
            <p className="form-note">Choose payout destinations and both ends of each transfer.</p>
          </fieldset>
          <Problem>{!form.networks.length ? 'Choose a network.' : missingRoute ? 'Select at least two networks linked to this treasury.' : undefined}</Problem>
          <Field label="Show an alert below" inputMode="decimal" unit="USDC" maxLength={19} value={form.minimum} onChange={e => update({ minimum: e.target.value })}
            problem={!limitOf(form.minimum) ? 'Enter a positive amount with up to 6 decimals.' : undefined} />
          <Field label={watch ? 'Show actions up to' : 'Maximum per action, including delivery'} inputMode="decimal" unit="USDC" maxLength={19} value={form.maximum}
            onChange={e => update({ maximum: e.target.value })} problem={!limitOf(form.maximum) ? 'Enter a positive amount with up to 6 decimals.' : undefined} />
          {auto && <Field label="Ask me first above" note="Optional" inputMode="decimal" placeholder="Never above the maximum" unit="USDC" maxLength={19}
            value={form.reviewAbove} onChange={e => update({ reviewAbove: e.target.value })}
            problem={form.reviewAbove && !valid ? 'Enter a positive amount up to the maximum.' : undefined} />}
        </> : <>
          <div className="policy-summary">
            <b>{form.name} · {modeLabel[form.mode]}</b>
            <p>{tasks} · {networkNames(form.networks)}</p>
            <p>{watch ? 'Show actions up to' : 'Limit per action'} {form.maximum} USDC. Alert below {form.minimum} USDC.</p>
            {form.reviewAbove && <p>Ask first above {form.reviewAbove} USDC.</p>}
          </div>
          <Field label="Instructions for Muse" note="Optional" maxLength={400} value={form.instructions} onChange={e => update({ instructions: e.target.value })}
            placeholder="Prioritize due payouts before transfers." />
          <p className="form-note">Muse receives these instructions, balances and action summaries. Keep secrets out. <a className="inline" target="_blank" rel="noopener" href="privacy.html">Privacy</a></p>
          <p className="form-note">Checks run about every 30 seconds, even offline. {watch
            ? 'Shared helpers continue to work. Alerts appear on this dashboard.'
            : 'Orrery’s shared helpers leave these tasks to this agent, even while paused or over its limit. Other people can still send approved payouts and make valid transfers.'}</p>
          <label className="agent-consent"><input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} />
            <span>{watch ? 'Enable monitoring on the Orrery server.' : auto ? 'Allow automatic actions on Stellar testnet, including future instalments.' : 'Require my review for every action.'}
              {!watch && form.payouts && ready !== undefined && <b> {ready} payout{ready === 1 ? '' : 's'} ready now.</b>}</span></label>
        </>}
      </div>
      {step === 1 ? <>
        {removing && <p className="form-note" role="alert">This deletes the settings and history. Shared helpers resume their tasks. Submitted transactions can still finish.</p>}
        <div className="form-foot">
          <Submit disabled={!!personal.busy || !firstReady}>Continue</Submit>
          {existing && <button type="button" className="more" disabled={!!personal.busy} onClick={async () => {
            if (!removing) return setRemoving(true)
            if (await personal.run({ action: 'remove', revision: existing.revision })) close()
          }}>{removing ? 'Confirm removal' : 'Remove agent'}</button>}
        </div>
      </> : (
        <div className="form-foot">
          {step === 2 ? <Submit disabled={!canReview}>Review setup</Submit> :
          <Submit icon={Check} busy={personal.busy} disabled={!canReview || !confirm || personal.offline || (!personal.model && !watch)}>
            {existing ? existing.active ? 'Save changes' : 'Save and stay paused' : watch ? 'Start watching' : 'Start agent'}
          </Submit>}
          <button type="button" className="more" disabled={!!personal.busy} onClick={() => setStep(step - 1)}>Back</button>
        </div>
      )}
      <Problem>{personal.error || (personal.offline ? 'Cannot reach the server.' : !personal.model && !watch ? 'Muse is unavailable. Only monitoring is available.' :
        step > 1 && !valid && !missingRoute && form.networks.length > 0 ? 'Check the amounts and remove any control characters.' : undefined)}</Problem>
    </form>
  )
}
