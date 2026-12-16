import { useState } from 'react'
import { ArrowRight, CalendarClock, FingerprintPattern, KeyRound, Route, ShieldCheck, SlidersHorizontal, Sprout, type LucideIcon } from 'lucide-react'
import { Chip, Orb, SlideButton } from '../lumen/components/Glass.tsx'
import { StatCard, type Metric } from '../lumen/components/StatCard.tsx'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { Orrery } from '../components/Orrery.tsx'
import { LawArt } from '../components/LawArt.tsx'
import { Code, Tx } from '../components/Bits.tsx'
import { HUB, HUB_VERSION, SPOKES, VENUES, stellarAccount } from '../data/config.ts'
import { duration, weighted } from '../data/format.ts'
import { landings, lastMove, refusals } from '../data/history.ts'
import { useTreasury } from '../data/store.ts'
import { challengeRun, injectionRun, mandateProof, oldKeyProof, onHub, payoutProof, venueRun, type Proof } from '../data/evidence.ts'
import '../styles/home.css'

const LAWS = [
  { law: 1, name: 'Perimeter', line: 'Money moves only between registered pockets, and leaves only as payouts the owner signed.' },
  { law: 2, name: 'Conservation', line: 'Every unit is in a pocket, or in flight with a deadline.' },
  { law: 3, name: 'Convergence', line: 'Every move brings the pockets closer to their bands, by more than it costs.' },
] as const

const SNIPPETS = {
  TypeScript: `import { quoteMove, moveFunds, state } from "./ts/hub.ts";
import { bestMove } from "./ts/laws.ts";

const st = await state();
const best = bestMove(st);   // undefined when no lawful move exists
if (best) {
  const from = st.pockets[best.from].name, to = st.pockets[best.to].name;
  const q = await quoteMove(from, to, best.quote.amount);
  const r = await moveFunds(myKeypair, from, to, q.amount);
  console.log(r.result.accepted, r.result.code, r.hash);
}`,
  MCP: `# Five tools: orrery_state, orrery_best_move, orrery_quote_move,
# orrery_move_funds, orrery_claim_tips
claude mcp add orrery -- /path/to/orrery/node_modules/.bin/tsx \\
  /path/to/orrery/ts/cli.ts mcp`,
  CLI: `git clone https://github.com/astrorehan/orrery && cd orrery
npm run challenge    # attack the live treasury, then make one honest move
npm run injection    # hand an agent a poisoned memo, watch the hub refuse`,
}
type Tab = keyof typeof SNIPPETS

export function Home({ reduced }: { reduced: boolean }) {
  const { state, balances, events, history, since, error } = useTreasury()
  const [tab, setTab] = useState<Tab>('TypeScript')
  const go = (hash: string) => { window.location.hash = hash }

  const run = challengeRun()
  const injection = injectionRun()
  const { onTime } = landings(events)
  const byLaw = refusals(events)
  const window7 = since !== undefined && since > HUB.ledger

  const metrics: (Metric & { href: string })[] = [
    {
      title: 'Attacks refused', label: `Last challenge${onHub(run?.source, ', ')}`, value: run?.refused ?? 0, unit: `of ${run?.total ?? 0}`,
      link: 'Try it', color: 'blue', icon: ShieldCheck, actionIcon: ArrowRight, href: '#/challenge',
    },
    {
      title: 'Moves landed', label: window7 ? 'Last 7 days' : 'Since deploy', value: history ? onTime : '—', unit: 'on time',
      link: 'Watch live', color: 'indigo', icon: Route, actionIcon: ArrowRight, href: '#/treasury',
    },
    {
      title: 'Admin keys', label: 'Spokes', value: 0, unit: `on ${SPOKES.length} chains`,
      link: 'How', color: 'aqua', icon: KeyRound, actionIcon: ArrowRight, href: '#/docs/architecture',
    },
  ]

  const off = state ? state.d : undefined
  const last = lastMove(events)
  const owner: { icon: LucideIcon; title: string; line: string; found?: Proof; pocket?: string; proof: string }[] = [
    { icon: SlidersHorizontal, title: 'Set bands, not trades', line: 'The owner signs a mandate: a target band for each pocket and the daily budgets. Movers do the rest.', found: mandateProof(), proof: 'Mandate' },
    { icon: CalendarClock, title: 'Payouts land before they are due', line: 'An approved payout raises the vault’s band ahead of time, and money that would arrive late is refused (407).', found: payoutProof(), pocket: 'base', proof: 'Paid on Base' },
    { icon: FingerprintPattern, title: 'A passkey, not a seed phrase', line: 'The hub’s owner is a WebAuthn smart account. After the handover, the old owner key was refused on chain.', found: oldKeyProof(), proof: 'Old key refused' },
    ...VENUES.slice(0, 1).map(venue => {
      const run = venueRun()
      return {
        icon: Sprout,
        title: 'Idle cash earns, behind a breaker',
        line: `Spare money earns in a venue the owner approved${venue.mock ? ' (a mock on testnet)' : ''}. If its rate falls, deposits stop (414). Before a payout, it comes back in one transaction.`,
        found: run?.move ? { tx: run.move.tx, source: run.source }
          : venue.registerTx ? { tx: venue.registerTx, source: { version: HUB_VERSION, current: true, hub: HUB.contractId } } : undefined,
        proof: run?.move ? 'Brought back for a payout' : 'Venue registered',
      }
    }),
  ]
  return (
    <main id="main" className="home" tabIndex={-1}>
      <section className="hero" aria-labelledby="hero-title">
        <p className="lm-edition">Live on Stellar testnet</p>
        <h1 id="hero-title"><span>Anyone can move it.</span> <span>No one can take it.</span></h1>
        <p className="hero-lead">USDC on Stellar and {SPOKES.length} EVM chains, rebalanced by anyone for a tip. A Soroban hub refuses every move that breaks its laws.</p>
        <div className="hero-actions">
          <SlideButton onActivate={() => go('#/challenge')}>Try to steal it</SlideButton>
          <a className="glass-button lm-rim" href="#/treasury">Live treasury</a>
        </div>
      </section>

      <section className="hero-stage" aria-label="The treasury right now">
        <Orrery state={state} balances={balances} reduced={reduced} onSelect={name => go('#/treasury/' + name)} />
        <div className="stage-readout">
          {off === undefined ? <Chip tone="glass">{error ? 'Testnet is not answering. Trying again…' : 'Reading testnet…'}</Chip>
            : off === 0n ? <Chip tone="positive">Every pocket in band</Chip>
            : <Chip tone="glass">{weighted(off)} off target</Chip>}
          {state && <Chip tone="glass">{state.flights.length} in flight</Chip>}
          {last?.landedAt !== undefined && <Chip tone="glass">{last.atOnce ? 'Last move settled at once' : `Last move landed in ${duration(last.landedAt - last.movedAt)}`}</Chip>}
          <p className="legend"><span>Size: USDC held</span><span>Inner orbits settle faster</span><span>Dashed: below target</span></p>
        </div>
      </section>

      <section className="lm-stat-stage proof" aria-label="On testnet">
        {metrics.map(({ href, ...metric }, i) => (
          <StatCard key={metric.title} metric={metric} order={i} onInspect={() => go(href)} />
        ))}
      </section>

      <section className="home-section" aria-labelledby="laws-title">
        <header className="section-head">
          <p className="eyebrow">Three laws</p>
          <h2 id="laws-title">Every move is checked. Every refusal is on chain.</h2>
        </header>
        <ol className="law-list">
          {LAWS.map(item => (
            <li key={item.law}>
              <div className="law lm-rim">
                <LawArt law={item.law} />
                <span className="law-foot">
                  <span className="law-text">
                    <h3><a className="stretch" href="#/docs/laws">{item.name}</a></h3>
                    <p>{item.line}</p>
                  </span>
                  <span className="law-meta">
                    <Chip tone="glass">{item.law}xx</Chip>
                    {history && <small>{byLaw.get(item.law) ?? 0} refused on chain</small>}
                  </span>
                </span>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="home-section" aria-labelledby="owner-title">
        <header className="section-head">
          <p className="eyebrow">For the owner</p>
          <h2 id="owner-title">Write the rules once. Keep the keys out of it.</h2>
          <p>For a business with USDC on several chains: cash where payouts happen, idle cash earning, and no bot key that can empty it.</p>
        </header>
        <ul className="owner-list" data-count={owner.length}>
          {owner.map(({ icon: Icon, title, line, found, pocket, proof }) => (
            <li key={title} className="owner-card lm-rim">
              <Orb tone="accent"><Icon /></Orb>
              <h3>{title}</h3>
              <p>{line}</p>
              {found && <span className="owner-proof"><Tx hash={found.tx} pocket={pocket}>{proof}{onHub(found.source)}</Tx></span>}
            </li>
          ))}
        </ul>
      </section>

      <section className="home-section agents" aria-labelledby="agents-title">
        <div className="agents-copy">
          <p className="eyebrow">For agents</p>
          <h2 id="agents-title">Move it. Get paid.</h2>
          <p>Any Stellar account can call <code>move_funds</code>. No API key, sign-up or permission: the hub decides.</p>
          <ol className="loop">
            <li><b>1</b>Read <code>state()</code></li>
            <li><b>2</b>Quote with <code>quote_move</code></li>
            <li><b>3</b>Send <code>move_funds</code></li>
            <li><b>4</b>Land on time, <code>claim_tips</code></li>
          </ol>
          <a className="more" href="#/docs/agents">Agent guide <ArrowRight size={16} aria-hidden="true" /></a>
        </div>
        <div className="code-window lm-rim">
          <div className="code-bar">
            <div className="lm-filter" role="group" aria-label="Example">
              {(Object.keys(SNIPPETS) as Tab[]).map(name => (
                <button key={name} type="button" aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>
              ))}
            </div>
            <CopyButton value={SNIPPETS[tab]} name={`${tab} example`} />
          </div>
          <pre tabIndex={0} aria-label={`${tab} example`}><code>{SNIPPETS[tab]}</code></pre>
        </div>
      </section>

      {injection && (
        <section className="home-section injection" aria-labelledby="injection-title">
          <header className="section-head">
            <p className="eyebrow">Prompt injection</p>
            <h2 id="injection-title">A hijacked agent is still just a mover.</h2>
            <p>An agent obeyed a poisoned memo through the real MCP server{onHub(injection.source, ', on ')}. No USDC left the treasury.</p>
          </header>
          <ol className="injection-steps">
            {injection.steps.map(step => (
              <li key={step.instruction} className="lm-rim">
                <q>{step.instruction.replace(/^\d+\.\s*/, '')}</q>
                <span className="verdict">
                  {step.code ? <Code code={step.code} /> : <span className="code plain"><b>—</b>Not expressible</span>}
                  {step.tx && <Tx hash={step.tx} />}
                </span>
              </li>
            ))}
          </ol>
          <a className="more" href="#/challenge/injection">The full run <ArrowRight size={16} aria-hidden="true" /></a>
        </section>
      )}

      <p className="home-coda">
        <span>Hub</span>
        <a className="mono" href={stellarAccount(HUB.contractId)} target="_blank" rel="noreferrer">{HUB.contractId}</a>
        <CopyButton value={HUB.contractId} name="hub contract id" />
      </p>
    </main>
  )
}
