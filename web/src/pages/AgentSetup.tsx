import { useState } from 'react'
import { ArrowRight, ChevronsUpDown, Plus, ShieldCheck, Wallet } from 'lucide-react'
import { Account, External } from '../components/Bits.tsx'
import { Field, Submit } from '../components/Form.tsx'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { GlassWindow } from '../lumen/components/Glass.tsx'
import { holds, useAccounts } from '../data/account.ts'
import { EXAMPLES, REPO, isExample } from '../data/config.ts'
import { short, usdcExact as money, when } from '../data/format.ts'
import { useMine } from '../data/mine.ts'
import type { HubState } from '../data/model.ts'
import { dashboardHref, mcpConfig, treasuryAddress } from '../data/personalAgent.ts'
import { planOf } from '../data/payouts.ts'
import { treasuryHref } from '../data/route.ts'
import { canSign } from '../data/signer.ts'
import { useGlance } from '../data/store.ts'
import type { Personal } from './usePersonalAgent.ts'
import { HostedSetup } from './HostedAgent.tsx'

function TreasuryChoice({ id, select }: { id: string; select: (id: string) => void }) {
  const { page, missing, error } = useGlance(id)
  const accounts = useAccounts()
  const role = !page ? '' : holds(accounts, page.state.owner) ? 'Owner' : holds(accounts, page.state.guardian) ? 'Guardian' : 'Guest'
  return (
    <button type="button" onClick={() => select(id)} disabled={missing}>
      <span>{page?.card.name ?? (missing ? 'Treasury not found' : error ? 'Check again' : 'Loading…')}<small>{short(id, 6, 6)}</small></span>
      {role}<ArrowRight size={15} aria-hidden="true" />
    </button>
  )
}

export function TreasuryPicker({ id, close, setup }: { id: string; close: () => void; setup?: 'hosted' | 'mcp' }) {
  const mine = useMine()
  const [address, setAddress] = useState('')
  const [error, setError] = useState(false)
  function select(next: string) {
    if (next === id) return close()
    window.location.hash = dashboardHref(next) + (setup ? '&setup=' + setup : '')
  }
  return (
    <GlassWindow title="Choose a treasury" onClose={close} className="agent-picker">
      <form className="form" onSubmit={e => {
        e.preventDefault()
        const next = treasuryAddress(address)
        if (next) select(next)
        else setError(true)
      }}>
        <a className="agent-create" href="#/new?kind=cash&agents"><Plus size={18} aria-hidden="true" />Open a new treasury</a>
        {!!mine.length && <div className="agent-options"><h3>In this browser</h3>
          {mine.map(t => <TreasuryChoice key={t} id={t} select={select} />)}
        </div>}
        <Field label="Treasury link or contract address" value={address} placeholder="https://useorrery.xyz/#/t/…"
          onChange={e => { setAddress(e.target.value); setError(false) }} spellCheck={false}
          problem={error ? 'Use an Orrery treasury link or a Stellar contract address that starts with C.' : undefined} />
        {address.trim() && <Submit>Open dashboard</Submit>}
        <div className="agent-options"><h3>Testnet examples</h3>
          {EXAMPLES.map(t => <TreasuryChoice key={t} id={t} select={select} />)}
        </div>
      </form>
    </GlassWindow>
  )
}

export function AgentSetup({ id, name, state, agent, close, change, developer }: {
  id: string; name: string; state?: HubState; agent: Personal; close: () => void; change: (mcp: boolean) => void; developer: boolean
}) {
  const choose = () => change(developer)
  return (
    <GlassWindow title={developer ? 'Connect MCP' : agent.agent ? 'Agent settings' : 'Set up agent'} onClose={close} className="agent-setup">
      <div className="setup-context">
        <button type="button" onClick={choose} aria-label="Change treasury"><Wallet size={18} aria-hidden="true" /><b>{name}</b><ChevronsUpDown size={16} aria-hidden="true" /></button>
        <Account address={id} />
      </div>
      {isExample(id) && developer && <p className="setup-example">This is an example treasury. <button type="button" onClick={choose}>Choose your own</button> or <a href="#/new?kind=cash&agents">open one</a>.</p>}
      {developer ? <Developer id={id} /> : <HostedSetup id={id} state={state} personal={agent} close={close} choose={choose} />}
    </GlassWindow>
  )
}

function Developer({ id }: { id: string }) {
  const [folder, setFolder] = useState('')
  const [write, setWrite] = useState(false)
  const config = mcpConfig(id, folder, write)
  return (
    <div className="form">
      <p>Clone <External href={REPO}>Orrery</External> and run <code>npm ci</code> in its folder with Node 22.12 or later.</p>
      <Field label="Full path to the Orrery folder" placeholder="/home/me/orrery or D:/projects/orrery"
        value={folder} onChange={e => setFolder(e.target.value)} spellCheck={false}
        problem={folder && !config ? 'Enter an absolute path, without quotes.' : undefined} />
      <label className="agent-consent"><input type="checkbox" checked={write} onChange={e => setWrite(e.target.checked)} />
        <span>Allow testnet transfers between the treasury’s networks and reward claims.</span></label>
      <p className="form-note">{write ? 'This connection can submit transactions. Orrery uses a local testnet key. Never use your owner key.'
        : 'Read only. The server offers balance checks, transfer suggestions and quotes.'}</p>
      {config && <>
        <pre>{config}</pre>
        <div className="form-foot"><CopyButton value={config} name="MCP configuration" withText="Copy configuration" /></div>
        <p>Merge this entry into your client’s MCP settings. Restart the client and call <code>orrery_state</code>. Check that the returned hub matches <Account address={id} />.</p>
      </>}
      <a className="more" href="#/docs/mcp">MCP guide<ArrowRight size={15} aria-hidden="true" /></a>
    </div>
  )
}

export function TreasuryPlan({ id, state, labels, owner }: {
  id: string; state?: HubState; labels: Record<string, string>; owner: boolean
}) {
  const plan = state && planOf(state)
  const first = plan?.lines[0]
  const multiple = state && state.pockets.length > 1
  return (
    <section className="panel agent-plan" aria-labelledby="plan-heading">
      <h2 id="plan-heading">Payment plan</h2>
      {plan ? <>
        <dl>
          <div><dt>Balance</dt><dd>{money(plan.pot)} USDC</dd></div>
          <div><dt>Planned</dt><dd>{money(plan.promised)} USDC</dd></div>
          {plan.short > 0n && <div className="plan-gap"><dt>Missing</dt><dd>{money(plan.short)} USDC</dd></div>}
        </dl>
        {first ? <a className="agent-next" href={treasuryHref(id, 'payouts') + '?payout=' + first.o.id}>
          <small>Next payout · {first.o.due <= state!.now ? 'Due now' : when(Number(first.o.due))}</small>
          <b>{labels[String(first.o.id)] || `Payout ${first.o.id}`}</b>
          <span>{money(first.o.amount)} USDC<ArrowRight size={15} aria-hidden="true" /></span>
        </a> : <p>No payouts scheduled. The owner can add a one-time or recurring payment.</p>}
        <div className="agent-plan-links">
          <a href={treasuryHref(id, 'payouts')}>{owner ? 'Manage payouts' : 'View payouts'}<ArrowRight size={15} aria-hidden="true" /></a>
          <a href={treasuryHref(id) + '?put'}>Put money in<ArrowRight size={15} aria-hidden="true" /></a>
          {(multiple || (owner && !state?.guardian && canSign)) && <a href={treasuryHref(id, 'networks')}>{multiple ? 'Network targets' : 'Add a network'}<ArrowRight size={15} aria-hidden="true" /></a>}
        </div>
      </> : <p>Waiting for the treasury’s balance and plan.</p>}
      <p className="agent-policy"><ShieldCheck size={18} aria-hidden="true" />Only the owner chooses recipients, amounts and dates. Anyone can send a due, funded payout.</p>
      <a className="more" href="#/docs/laws">Read the rules<ArrowRight size={15} aria-hidden="true" /></a>
    </section>
  )
}
