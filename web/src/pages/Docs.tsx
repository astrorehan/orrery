import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { Account, Code, External, Meaning, Tx } from '../components/Bits.tsx'
import { ChainLogo } from '../components/ChainLogo.tsx'
import { AGENT_ACCOUNTS, CODES, HISTORY, HUB, HUB_VERSION, REPO, SPOKES, VAULT, VENUES, stellarAccount, stellarTx, txUrl } from '../data/config.ts'
import { LAWS } from '../data/codes.ts'
import { dateUtc, duration, short } from '../data/format.ts'
import { breakerProof, guardianRun, mandateProof, migrationRun, oldKeyProof, onHub, passkeyRun, payeeProof, recoveryRun, vetoProof, venueRun } from '../data/evidence.ts'
import mutation from '../../../docs/mutation.json'
import '../styles/docs.css'

const SECTIONS = [
  { id: 'overview', title: 'Overview' },
  { id: 'laws', title: 'The three laws' },
  { id: 'codes', title: 'Refusal codes' },
  { id: 'agents', title: 'Move the treasury' },
  { id: 'mcp', title: 'MCP server' },
  { id: 'architecture', title: 'How it fits together' },
  { id: 'owner', title: 'The keys' },
  { id: 'deployments', title: 'Deployments' },
  { id: 'api', title: 'Console API' },
  { id: 'threats', title: 'Threat model' },
  { id: 'tests', title: 'Tests' },
  { id: 'status', title: 'Real, mocked, not done' },
]

const LOOP = `import { quoteMove, moveFunds, state } from "./ts/hub.ts";
import { bestMove } from "./ts/laws.ts";

const st = await state();
const best = bestMove(st);   // undefined when no lawful move exists
if (best) {
  const from = st.pockets[best.from].name, to = st.pockets[best.to].name;
  const q = await quoteMove(from, to, best.quote.amount);  // throws with the law's code
  const r = await moveFunds(myKeypair, from, to, q.amount);
  console.log(r.result.accepted, r.result.code, r.hash);
}`

const MCP = 'claude mcp add orrery -- /path/to/orrery/node_modules/.bin/tsx /path/to/orrery/ts/cli.ts mcp'

function Block({ code, name }: { code: string; name: string }) {
  return (
    <div className="doc-code">
      <pre tabIndex={0} aria-label={name}><code>{code}</code></pre>
      <CopyButton value={code} name={name} />
    </div>
  )
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={`doc-${id}`} className="doc-section" aria-labelledby={`doc-${id}-title`}>
      <h2 id={`doc-${id}-title`}><a href={`#/docs/${id}`}>{title}</a></h2>
      {children}
    </section>
  )
}

export function Docs({ section }: { section?: string }) {
  const [current, setCurrent] = useState(section ?? 'overview')
  const lawGroups = useMemo(() => Object.entries(LAWS).map(([n, law]) => ({ law, codes: CODES.filter(c => Math.floor(c.code / 100) === Number(n)) })), [])
  const passkey = passkeyRun()
  const mandate = mandateProof()
  const oldKey = oldKeyProof()
  const venue = VENUES[0]
  const venueCover = venueRun()
  const guard = guardianRun()
  const veto = vetoProof()
  const breaker = breakerProof()
  const payee = payeeProof()
  const recovery = recoveryRun()
  const migration = migrationRun()
  const notice = guard ? duration(guard.notice) : 'the notice'
  const delay = guard?.recovery ? duration(guard.recovery) : 'the recovery delay'

  useEffect(() => {
    if (!section) return
    document.getElementById(`doc-${section}`)?.scrollIntoView({ block: 'start' })
    setCurrent(section)
  }, [section])

  // The nav follows the reader.
  useEffect(() => {
    const seen = new IntersectionObserver(entries => {
      const top = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
      if (top) setCurrent(top.target.id.replace('doc-', ''))
    }, { rootMargin: '-15% 0px -70% 0px' })
    document.querySelectorAll('.doc-section').forEach(node => seen.observe(node))
    return () => seen.disconnect()
  }, [])

  return (
    <main id="main" className="page docs" tabIndex={-1}>
      <header className="page-header">
        <div>
          <p className="eyebrow">Orrery<span>·</span>Stellar testnet</p>
          <h1>Docs</h1>
        </div>
      </header>
      <div className="docs-layout">
        <nav className="docs-nav" aria-label="Sections">
          <ul>
            {SECTIONS.map(s => (
              <li key={s.id}><a href={`#/docs/${s.id}`} aria-current={current === s.id ? 'location' : undefined}>{s.title}</a></li>
            ))}
          </ul>
        </nav>
        <article className="docs-body">
          <Section id="overview" title="Overview">
            <p>Orrery is a USDC treasury spread over Stellar and {SPOKES.length} EVM chains, connected by Circle’s CCTP V2. The money sits in a vault inside a Soroban contract, the hub, in keyless spoke contracts on the other chains{venue && <>, and in a yield venue on Stellar that the owner approved{venue.mock && ' (a mock on testnet)'}</>}.</p>
            <p>Moving money between them is a public function. Anyone, including any AI agent, may call <code>move_funds</code>. The hub accepts a move only if it obeys three laws, so a mover can only ever do what the owner wants: bring the treasury closer to the owner’s targets. Movers earn a small tip for each move that lands on time.</p>
            <p>Bots and AI agents rebalance fast, but they usually hold keys, and whoever steers them can send the money anywhere. Orrery does not try to make agents impossible to fool. It makes fooling them pointless: the key that moves the money cannot take it.</p>
            <p>Everything here runs on testnets. No real money is involved, and the contracts are not audited.</p>
          </Section>

          <Section id="laws" title="The three laws">
            <ol className="doc-laws">
              <li><b>Perimeter.</b> Money only moves between registered pockets: the vault on Stellar, spokes on other CCTP chains, and yield venues on Stellar, which trade only with the vault. Burn destinations come from the hub’s registry, never from the caller. A spoke can only burn home to the hub. Money leaves the treasury only through an obligation the owner signed.</li>
              <li><b>Conservation.</b> Every unit is at rest in a known pocket or in flight with an id and a deadline. Money in flight clears only through Circle attestations. Late money stops counting, and anyone can trip the breaker.</li>
              <li><b>Convergence.</b> Each pocket has a target band. D is the weighted distance of all pockets from their bands. A move must lower D by at least <code>max(epsilon, kappa × fee)</code>. D cannot cycle, so funds cannot be ping-ponged, drained or drifted, and a mover’s tip is paid per unit of D it removed.</li>
            </ol>
            <p>A move is checked in a fixed order. First the route: 101, 102, 411, 108, 405, 408, 410, 409, 414. Then the move itself: 405, 401, 403, 402, 301, 407, 406. A refusal always names the first rule broken. A refused move is still a successful transaction: it emits <code>rejected(mover, code)</code> and changes nothing else, so every refusal stays visible on chain.</p>
          </Section>

          <Section id="codes" title="Refusal codes">
            <p>Read from the hub’s source (<External href={`${REPO}/blob/main/contracts/hub/src/errors.rs`}>errors.rs</External>) when this site was built.</p>
            {lawGroups.map(group => (
              <div key={group.law} className="code-group">
                <h3>{group.law}</h3>
                <ul>
                  {group.codes.map(c => (
                    <li key={c.code}><Code code={c.code} /><span><Meaning text={c.meaning} /></span></li>
                  ))}
                </ul>
              </div>
            ))}
          </Section>

          <Section id="agents" title="Move the treasury">
            <p>Any Stellar account may call <code>move_funds</code>. No API key, registration or permission is needed, because the hub refuses every move that breaks a law.</p>
            <ol className="doc-steps">
              <li><b>Read</b> <code>state()</code>. It is free to simulate and returns every pocket’s <code>e</code> (counted), <code>w</code> (landed), effective band, deviation, quarantine and suspense, plus open flights, obligations and today’s budgets.</li>
              <li><b>Pick</b> a move <code>(from, to, amount)</code>. Pocket names are symbols (<code>vault</code>, <code>arc</code>, …). Amounts are in stroops (1 USDC = 10,000,000), rounded down to whole CCTP units.</li>
              <li><b>Quote</b> with <code>quote_move(from, to, amount)</code>, also a free simulation. It returns the amount, fee, credit, gain, required gain, tip and deadline, or the code of the law that would refuse the move.</li>
              <li><b>Move</b> with <code>move_funds(mover, from, to, amount)</code>, signed by the mover. A refused move costs only the transaction fee.</li>
              <li><b>Get paid.</b> If the flight lands by its deadline, its tip is credited to <code>tips_owed(mover)</code>. <code>claim_tips(mover)</code> pays it out; the mover needs a USDC trustline.</li>
            </ol>
            <Block code={LOOP} name="TypeScript loop" />
            <p>From this site, with no setup: <a className="inline" href="#/challenge">Sign and send</a> on the challenge page signs each move with a throwaway testnet account made in your tab.</p>
            <h3>Other public duties</h3>
            <div className="doc-table" tabIndex={0} role="region" aria-label="Public duties table">
              <table className="table wrap">
                <thead><tr><th scope="col">Call</th><th scope="col">When</th><th scope="col">Effect</th></tr></thead>
                <tbody>
                  <tr><th scope="row"><code>settle_inbound</code></th><td data-label="When">A spoke burned home</td><td data-label="Effect">Mints to the hub, lands the flight, sends a spoke-to-spoke second hop</td></tr>
                  <tr><th scope="row"><code>receive_message</code> on Stellar</th><td data-label="When">A spoke sent a receipt</td><td data-label="Effect">Delivers the receipt to the hub</td></tr>
                  <tr><th scope="row"><code>completeInbound</code> on a spoke</th><td data-label="When">The hub pushed to a spoke</td><td data-label="Effect">Mints to the spoke and answers with a receipt</td></tr>
                  <tr><th scope="row"><code>receiveMessage</code> on EVM</th><td data-label="When">The hub sent RECALL or REPORT</td><td data-label="Effect">The spoke burns home, or reports</td></tr>
                  <tr><th scope="row"><code>receiveMessage</code> on EVM</th><td data-label="When">A payout is not forwarded in 10 min</td><td data-label="Effect">Mints it at the payee</td></tr>
                  <tr><th scope="row"><code>execute_obligation</code></th><td data-label="When">A payout is due and funded</td><td data-label="Effect">Pays the payee; other chains through Circle’s Forwarding Service</td></tr>
                  <tr><th scope="row"><code>flag_overdue</code></th><td data-label="When">A flight is past its deadline</td><td data-label="Effect">Quarantines that rail: the circuit breaker</td></tr>
                  <tr><th scope="row"><code>request_report</code></th><td data-label="When">A spoke’s balance looks stale</td><td data-label="Effect">Asks the spoke for a fresh receipt, at most once per 60 s</td></tr>
                  <tr><th scope="row"><code>checkpoint</code></th><td data-label="When">Every 30 min or so</td><td data-label="Effect">Writes D and every pocket against its band to the ledger, at most once per 15 min: the treasury graph’s history</td></tr>
                </tbody>
              </table>
            </div>
            <p><code>npm run relay</code> does the first four (<code>npm run relay -- &lt;tx&gt;</code> carries one transaction’s messages by hand), and <code>npm run pilot</code> does moves and keeper duties. Both use throwaway testnet accounts and hold no power over the treasury.</p>
          </Section>

          <Section id="mcp" title="MCP server">
            <p><code>npx tsx ts/cli.ts mcp</code> serves the same loop on stdio as five tools: <code>orrery_state</code>, <code>orrery_best_move</code>, <code>orrery_quote_move</code>, <code>orrery_move_funds</code> and <code>orrery_claim_tips</code>, with amounts as decimal USDC strings. It checks argument types and nothing else: whether a move happens is the hub’s call. Moves are signed by <code>ORRERY_MOVER_SECRET</code>, or by a throwaway testnet key that friendbot funds on first use.</p>
            <Block code={MCP} name="MCP command" />
            <p>A compromised agent, or one talked into something by a prompt injection, is still just a mover: its worst case is a lawful move that is not optimal. <a className="inline" href="#/challenge/injection">See the recorded injection run.</a></p>
          </Section>

          <Section id="architecture" title="How it fits together">
            <ul className="doc-list">
              <li><b>Push</b>, vault to spoke. The hub burns with the spoke as mint recipient and destination caller, so only the spoke can complete it and count it. The spoke sends a receipt (sequence, flight id, balance, cumulative counters) back.</li>
              <li><b>Recall</b>, spoke to vault. The hub sends a RECALL command; the spoke burns home with the hub as mint recipient and destination caller, so the money passes <code>settle_inbound</code> and the ledger sees every dollar.</li>
              <li><b>Spoke to spoke</b> is one logical move. The second hop leaves inside the same <code>settle_inbound</code> transaction that lands the first.</li>
              <li><b>Payouts.</b> The owner approves an obligation (payee, amount, due time). The vault’s band rises inside the lead window, which makes recalls into the vault lawful and drains out of it unlawful. At the due time anyone executes it; payouts to other chains use Circle’s Forwarding Service.</li>
              <li><b>Payments in.</b> A customer pays any spoke with <code>pay(amount, ref)</code>. The spoke logs the reference and sends the hub a receipt, so the hub counts the money without anyone asking. Within a minute of its last receipt it sends none, and the Pilot asks for a report once the rail’s SLA has passed. <a className="inline" href="#/treasury">The treasury page</a> lists each payment with its reference; <a className="inline" href="#/pay">the payment page</a> makes a link for an invoice.</li>
              <li><b>Spokes</b> are Solidity contracts with no owner and no upgrade path. Changing one means deploying again.</li>
              <li><b>Venues.</b> A yield venue is a contract on Stellar that the owner registers. A move between it and the vault settles in the same transaction, with no fee and no flight: the hub authorizes exactly one USDC transfer of exactly the amount. Any other route is refused (108). If the venue’s share rate falls below the hub’s mark, the breaker refuses new money into it (414); withdrawals still work, and <code>evacuate</code> withdraws everything.{venueCover?.move && <> On testnet a payout was covered this way: <Tx hash={venueCover.move.tx}>{venueCover.move.amount} USDC came back from {venueCover.move.from}</Tx>{venueCover.obligation?.payTx && <>, then the payout was <Tx hash={venueCover.obligation.payTx}>paid</Tx></>}.</>}</li>
            </ul>
            <p>State stays bounded: 16 pockets, 24 flights, 32 obligations, so a mover can never make a check more expensive. A law check costs 1.1–1.7 million CPU instructions on testnet, under 0.5% of a transaction’s limit.</p>
          </Section>

          <Section id="owner" title="The keys">
            <p>The owner is a passkey: an OpenZeppelin smart account whose only signer is a WebAuthn credential, checked on chain. The guardian is a second key, held by someone else. On testnet a software authenticator stands in for the device, and the guardian key sits on the same server: that shows the mechanism, not the separation.</p>
            <div className="doc-table" tabIndex={0} role="region" aria-label="Who may do what">
              <table className="table wrap">
                <thead><tr><th scope="col">Who</th><th scope="col">May</th></tr></thead>
                <tbody>
                  <tr><th scope="row">Owner</th><td data-label="May">Approve and cancel payouts, which wait {notice} in public; <code>freeze</code>, <code>evacuate</code>, <code>unquarantine</code>, <code>set_route</code></td></tr>
                  <tr><th scope="row">Owner and guardian</th><td data-label="May">The mandate, new pockets, re-arming a venue, a new owner, the guardian itself</td></tr>
                  <tr><th scope="row">Guardian</th><td data-label="May"><code>veto</code> any payout before it is paid</td></tr>
                  <tr><th scope="row">One key, after {delay}</th><td data-label="May">The owner replaces or drops the guardian, which cannot stop it. The guardian names a new owner, unless the owner withdraws it.</td></tr>
                  <tr><th scope="row">Anyone</th><td data-label="May">Moves, keeper duties, and applying a key change once it is due</td></tr>
                </tbody>
              </table>
            </div>
            <dl className="facts doc-facts">
              {passkey && <div><dt>Owner</dt><dd><External href={stellarAccount(passkey.account)} className="mono">{short(passkey.account, 6, 6)}</External></dd></div>}
              {guard && <div><dt>Guardian{onHub(guard.source, ', ')}</dt><dd><External href={stellarAccount(guard.guardian)} className="mono">{short(guard.guardian, 6, 6)}</External></dd></div>}
              {mandate && <div><dt>Mandate, both keys{onHub(mandate.source, ', ')}</dt><dd><External href={stellarTx(mandate.tx)} className="mono">{short(mandate.tx, 6, 4)}</External></dd></div>}
              {oldKey && <div><dt>Old owner key refused{onHub(oldKey.source, ', ')}</dt><dd><External href={stellarTx(oldKey.tx)} className="mono">{short(oldKey.tx, 6, 4)}</External></dd></div>}
              {veto && <div><dt>Payout vetoed{onHub(veto.source, ', ')}</dt><dd><External href={stellarTx(veto.tx)} className="mono">{short(veto.tx, 6, 4)}</External></dd></div>}
              {recovery?.takeover && <div><dt>Guardian’s takeover withdrawn{onHub(recovery.source, ', ')}</dt><dd><External href={stellarTx(recovery.takeover.withdrawTx)} className="mono">{short(recovery.takeover.withdrawTx, 6, 4)}</External></dd></div>}
              {recovery?.replace?.applyTx && <div><dt>Lost guardian replaced{onHub(recovery.source, ', ')}</dt><dd><External href={stellarTx(recovery.replace.applyTx)} className="mono">{short(recovery.replace.applyTx, 6, 4)}</External></dd></div>}
            </dl>
          </Section>

          <Section id="deployments" title="Deployments">
            <p>From <External href={`${REPO}/blob/main/deployments.json`}>deployments.json</External>. All on testnets. <code>npm run verify</code> rebuilds each contract from this source and compares it with the one on chain.</p>
            <div className="doc-table" tabIndex={0} role="region" aria-label="Deployments table">
              <table className="table deploy-table">
                <thead><tr><th scope="col">Pocket</th><th scope="col">Chain</th><th scope="col">Domain</th><th scope="col">Contract</th><th scope="col">Settles within</th><th scope="col">Deployed</th></tr></thead>
                <tbody>
                  <tr>
                    <th scope="row">{VAULT.name}</th><td><span className="with-logo"><ChainLogo info={VAULT} />Stellar testnet</span></td><td className="num">{VAULT.domain}</td>
                    <td><External href={stellarAccount(HUB.contractId)} className="mono">{short(HUB.contractId, 5, 4)}</External></td><td>—</td>
                    <td>{HUB.deployTx ? <External href={stellarTx(HUB.deployTx)} className="mono">{short(HUB.deployTx, 5, 4)}</External> : '—'}</td>
                  </tr>
                  {SPOKES.map(s => (
                    <tr key={s.name}>
                      <th scope="row">{s.name}</th><td><span className="with-logo"><ChainLogo info={s} />{s.label}</span></td><td className="num">{s.domain}</td>
                      <td><External href={`${s.explorer}/address/${s.address}`} className="mono">{short(s.address, 6, 4)}</External></td>
                      <td className="num">{duration(s.sla)}</td>
                      <td>{s.deployTx ? <External href={txUrl(s.deployTx, s.name)} className="mono">{short(s.deployTx, 6, 4)}</External> : '—'}</td>
                    </tr>
                  ))}
                  {VENUES.map(v => (
                    <tr key={v.name}>
                      <th scope="row">{v.name}</th><td><span className="with-logo"><ChainLogo info={v} />Stellar testnet, {v.mock ? 'mock venue' : 'venue'}</span></td><td className="num">{v.domain}</td>
                      <td><External href={stellarAccount(v.address)} className="mono">{short(v.address, 5, 4)}</External></td>
                      <td>Same transaction</td>
                      <td>{v.deployTx ? <External href={stellarTx(v.deployTx)} className="mono">{short(v.deployTx, 5, 4)}</External> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {HISTORY.length > 0 && (
              <p>This is hub v{HUB_VERSION}, deployed {dateUtc(Date.parse(HUB.deployedAt) / 1000)}. Retired: {HISTORY.map((h, i) => (
                <span key={h.hub.contractId}>{i > 0 && ', '}v{i + 1} (<External href={stellarAccount(h.hub.contractId)} className="mono">{short(h.hub.contractId, 5, 4)}</External>){h.retiredAt && ` on ${dateUtc(Date.parse(h.retiredAt) / 1000).split(',')[0]}`}</span>
              ))}. Their spokes and recorded runs stay in the file’s <code>history</code>.</p>
            )}
            {migration?.executeTx && (
              <p>The previous hub’s money came over as one of its own payouts, approved by the passkey, open to the guardian’s veto for {notice}, then <External href={stellarTx(migration.executeTx)} className="mono">paid</External> to this hub.</p>
            )}
            {(AGENT_ACCOUNTS.relayer || AGENT_ACCOUNTS.pilot) && (
              <p>The project’s own agents move and relay as anyone could, from throwaway testnet accounts with no power over the treasury:{AGENT_ACCOUNTS.relayer && <> the relayer <Account address={AGENT_ACCOUNTS.relayer} /></>}{AGENT_ACCOUNTS.relayer && AGENT_ACCOUNTS.pilot && ' and'}{AGENT_ACCOUNTS.pilot && <> the Pilot <Account address={AGENT_ACCOUNTS.pilot} /></>}.</p>
            )}
          </Section>

          <Section id="api" title="Console API">
            <p><code>npm run console</code> serves this site and a read-only JSON API on port 8787. Any origin may read it.</p>
            <ul className="doc-list">
              <li><code>GET /api</code>: <code>hub</code>, <code>hubExplorer</code>, <code>contractExplorer</code>, <code>txExplorer</code>, <code>state</code> (the hub’s view), <code>spokes</code> (each with its on-chain USDC balance, 6 decimals), <code>codes</code>, <code>events</code> (the latest 200), <code>agents</code> (the relayer and Pilot log) and <code>agentAccounts</code> (their testnet accounts). Big integers are decimal strings. Cached for 2.5 s.</li>
              <li><code>GET /api/deployments</code>: deployments.json.</li>
              <li><code>/plain</code>: the console’s plain page.</li>
            </ul>
            <p>Without a console, this site reads Stellar testnet RPC and each spoke chain’s RPC straight from the browser.</p>
          </Section>

          <Section id="threats" title="Threat model">
            <div className="doc-table" tabIndex={0} role="region" aria-label="Threat model table">
              <table className="table wrap">
                <thead><tr><th scope="col">Threat</th><th scope="col">Worst case</th><th scope="col">Defense</th></tr></thead>
                <tbody>
                  <tr><th scope="row">A malicious mover (anyone)</th><td data-label="Worst case">A move that helps, but not optimally</td><td data-label="Defense">Laws 1–3, <code>min_move</code>, daily fee budget</td></tr>
                  <tr><th scope="row">An agent’s key or prompt is compromised</th><td data-label="Worst case">Same as above</td><td data-label="Defense">The key carries no extra power; the chain refuses with the law’s code</td></tr>
                  <tr><th scope="row">Fake or replayed receipts</th><td data-label="Worst case">None</td><td data-label="Defense">Only Circle’s MessageTransmitter can deliver; source domain and sender must be a registered spoke; nonces are single use</td></tr>
                  <tr><th scope="row">Receipts out of order or held back</th><td data-label="Worst case">None</td><td data-label="Defense">Cumulative counters and highest sequence; money in flight valued at <code>amount − max_fee</code>; backlog rule</td></tr>
                  <tr><th scope="row">Moving money that has not landed</th><td data-label="Worst case">None</td><td data-label="Defense">Capacity uses landed money (406)</td></tr>
                  <tr><th scope="row">Covering a payout with money that arrives late</th><td data-label="Worst case">None</td><td data-label="Defense">407 TooSlow; late money leaves the count (suspense)</td></tr>
                  <tr><th scope="row">Grabbing money in transit between spokes</th><td data-label="Worst case">None</td><td data-label="Defense">The second hop leaves in the same transaction</td></tr>
                  <tr><th scope="row">Donating to farm fees and tips</th><td data-label="Worst case">The donor loses</td><td data-label="Defense">The mandate must satisfy <code>2 × ω<sub>max</sub> × (1/κ + tip rate) ≤ 1</code>, or it is refused (501)</td></tr>
                  <tr><th scope="row">Using a venue as a bridge</th><td data-label="Worst case">None</td><td data-label="Defense">Only the vault trades with a venue (108)</td></tr>
                  <tr><th scope="row">A venue loses money</th><td data-label="Worst case">Loss of what sits in that venue</td><td data-label="Defense">Only the owner registers venues; its band and cap limit what goes in; the breaker refuses new money once the share rate falls (414); <code>evacuate</code></td></tr>
                  <tr><th scope="row">A stuck bridge, or no relayer</th><td data-label="Worst case">Delay</td><td data-label="Defense">Deadlines, suspense, the breaker (<code>flag_overdue</code>), <code>evacuate</code>; anyone relays late{breaker && <> (<External href={stellarTx(breaker.tx)}>drill: 408</External>{onHub(breaker.source, ', ')})</>}</td></tr>
                  <tr><th scope="row">A payee cannot receive USDC</th><td data-label="Worst case">That payout waits</td><td data-label="Defense">The USDC contract refuses the transfer, so nothing leaves and the vault keeps the money; the site says why; the next keeper pays once the payee adds a trustline{payee && <> (<External href={stellarTx(payee.tx)}>drill</External>{onHub(payee.source, ', ')})</>}</td></tr>
                  <tr><th scope="row">Circle’s Forwarding Service down</th><td data-label="Worst case">A payout to another chain is late</td><td data-label="Defense">Payout burns name no destination caller: after 10 min the relayer mints it at the payee itself</td></tr>
                  <tr><th scope="row">Circle’s attester compromised</th><td data-label="Worst case">Forged commands can only send spoke money home</td><td data-label="Defense">Spokes burn home only; payouts leave from the hub to owner-approved obligations</td></tr>
                  <tr><th scope="row">The owner’s passkey is stolen</th><td data-label="Worst case">The treasury, if neither key acts within {delay}</td><td data-label="Defense">Payouts wait {notice} in public and the guardian vetoes them; rules need both keys; dropping the guardian waits {delay}, while both keys replace the passkey at once</td></tr>
                  <tr><th scope="row">The guardian is lost or hostile</th><td data-label="Worst case">Payouts vetoed for up to {delay}: money delayed, none lost</td><td data-label="Defense">The guardian cannot move or approve money; the owner alone replaces it after {delay}; a new owner it names waits too, and the owner withdraws it</td></tr>
                  <tr><th scope="row">Both keys stolen</th><td data-label="Worst case">The treasury</td><td data-label="Defense">Two people, two devices</td></tr>
                  <tr><th scope="row">A payer’s reference made to pass for another invoice</th><td data-label="Worst case">A misleading line under Received</td><td data-label="Defense">References with right-to-left overrides, zero-width or odd spaces, or bytes that are not UTF-8 show as hex; the amount and the payer are on chain</td></tr>
                  <tr><th scope="row">A token other than USDC sent to a spoke or the hub by mistake</th><td data-label="Worst case">That token</td><td data-label="Defense">None: neither has a function that moves anything but USDC, and the spokes have no owner. It is the price of having no key that can take money out</td></tr>
                  <tr><th scope="row"><code>report()</code> spam</th><td data-label="Worst case">The caller pays gas</td><td data-label="Defense">Rate limits on the spoke and on <code>request_report</code></td></tr>
                </tbody>
              </table>
            </div>
          </Section>

          <Section id="tests" title="Tests">
            <div className="doc-table" tabIndex={0} role="region" aria-label="Test suites table">
              <table className="table wrap">
                <thead><tr><th scope="col">Suite</th><th scope="col">Tests</th><th scope="col">What they pin down</th></tr></thead>
                <tbody>
                  <tr><th scope="row">Hub, Rust</th><td data-label="Tests" className="num">{__TESTS__.hub}</td><td data-label="What they pin down">Each law at its exact edge, the ledger, the codec against Circle’s bytes, the venue, key recovery against a model, random worlds and a 10,000-action soak</td></tr>
                  <tr><th scope="row">Spoke, Foundry</th><td data-label="Tests" className="num">{__TESTS__.spoke}</td><td data-label="What they pin down">Every command and receipt, with a 1,000-run fuzz</td></tr>
                  <tr><th scope="row">Fork, Foundry</th><td data-label="Tests" className="num">{__TESTS__.fork} per spoke</td><td data-label="What they pin down">Each deployed spoke against Circle’s real CCTP V2 contracts, on a fork of its chain</td></tr>
                  <tr><th scope="row">TypeScript</th><td data-label="Tests" className="num">{__TESTS__.ts}</td><td data-label="What they pin down">The Pilot’s laws in parity with Rust, the relayer’s decisions, MCP, the site’s XDR and payments</td></tr>
                  <tr><th scope="row">This site</th><td data-label="Tests" className="num">{__TESTS__.site}</td><td data-label="What they pin down">Its own copy of the laws at the same edges, its error codes and its XDR</td></tr>
                </tbody>
              </table>
            </div>
            <p>Mutation testing (<code>cargo mutants</code> on <code>laws.rs</code> and <code>ledger.rs</code>): {mutation.caught} of {mutation.mutants - mutation.unviable} mutants caught. The {mutation.equivalent.length} left change no answer, such as <code>&gt;</code> for <code>&gt;=</code> where both branches give the same value; <External href={`${REPO}/blob/main/docs/mutation.json`}>each one, and why</External>.</p>
          </Section>

          <Section id="status" title="Real, mocked, not done">
            <p><b>Real, on testnet:</b> the hub on Stellar; spokes on {SPOKES.map(s => s.label).join(', ')}; Circle’s CCTP V2 contracts and attestation service (sandbox); Circle’s Forwarding Service for payouts; the OpenZeppelin smart account and WebAuthn verifier that own the hub; the testnet DEX the challenge buys USDC on.</p>
            <p><b>Mocked:</b> {venue?.mock && <>the yield venue, a contract that pays a fixed {venue.aprBps !== undefined ? `${venue.aprBps / 100}% APR` : 'rate'} from a reserve and whose admin can only cut the rate, to show the breaker. </>}The hub’s contract tests replace CCTP with mock contracts; the spoke’s fork tests run against Circle’s real ones. The owner’s passkey is a software authenticator, not a device.</p>
            <p><b>Not done:</b> a spoke on Avalanche Fuji is configured but not deployed. The guardian is a plain key on the project’s server, not someone else’s device. No audit.</p>
            <p>Source and full write-ups: <External href={REPO}>GitHub</External>.</p>
          </Section>
        </article>
      </div>
    </main>
  )
}
