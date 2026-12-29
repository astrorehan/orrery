import { useMemo, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Check, ChevronDown, Circle, FileSearch, FlaskConical, Flag, FolderPlus, Forward, Gift, HandCoins, ListChecks, OctagonAlert, PlaneLanding, Radio, RefreshCw, Send, Share2, Signature, Tag, Undo2 } from 'lucide-react'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { Account, Code, External, Meaning, Tx } from '../components/Bits.tsx'
import { Icon3D, type IconName } from '../components/Icon3D.tsx'
import { LawScene } from '../components/Laws.tsx'
import { Route } from '../components/Route.tsx'
import { World } from '../components/World.tsx'
import { AGENT_ACCOUNTS, CODES, DEPLOYMENTS, DESK, DESK_CODES, FROM, HISTORY, HUB, HUB_VERSION, REPO, SPOKES, VAULT, VENUES, stellarAccount, stellarTx, txUrl } from '../data/config.ts'
import { LAWS } from '../data/codes.ts'
import { AT_ONCE } from '../data/desk.ts'
import { recoveryFor } from '../data/guard.ts'
import { dateUtc, duration, short } from '../data/format.ts'
import { treasuryHref } from '../data/route.ts'
import { breakerProof, guardianRun, mandateProof, migrationRun, oldKeyProof, onHub, passkeyRun, payeeProof, recoveryRun, vetoProof, venueRun } from '../data/evidence.ts'
import mutation from '../../../docs/mutation.json'
import '../styles/docs.css'

/** One chapter to a page. `hint` is all the index says about it. */
const CHAPTERS: { id: string; title: string; hint: string; icon: IconName }[] = [
  { id: 'start', title: 'Get started', hint: 'Open one, share it, pay people', icon: 'tin' },
  { id: 'owner', title: 'Who may do what', hint: 'Anyone, the owner, a guardian', icon: 'people' },
  { id: 'architecture', title: 'How money travels', hint: 'In, across and out', icon: 'comet' },
  { id: 'laws', title: 'The three laws', hint: 'What every move must obey', icon: 'shield' },
  { id: 'codes', title: 'Refusals', hint: 'Every no, by number', icon: 'stop' },
  { id: 'agents', title: 'Agents & helpers', hint: 'Personal agents, moves and rewards', icon: 'robot' },
  { id: 'mcp', title: 'For AI agents', hint: 'Five tools over MCP', icon: 'bolt' },
  { id: 'threats', title: 'What can go wrong', hint: 'And what it costs', icon: 'magnet' },
  { id: 'deployments', title: 'Contracts', hint: 'Every address, every network', icon: 'planet' },
  { id: 'tests', title: 'Tests', hint: 'What is proven, and how', icon: 'chart' },
  { id: 'api', title: 'Console API', hint: 'Read-only JSON', icon: 'antenna' },
  { id: 'status', title: 'Real, mocked, not done', hint: 'No surprises', icon: 'mandate' },
]

/** The order the hub checks a move in: its route, then the move itself. */
const ROUTE_CHECKS = [101, 102, 411, 108, 405, 408, 410, 409, 414]
const MOVE_CHECKS = [405, 401, 403, 402, 301, 407, 406]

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

const DESK_COMMANDS = `npm run desk -- open "Comet Cup" --kind prizes --goal 20
npm run desk -- put-in 10 --name "A local cafe" --to C…
npm run desk -- plan demo/plans/comet-cup.json --to C…
npm run desk -- pay C…
npm run desk -- show C…`

/** What the pages call a thing, and what the contracts call it. */
const WORDS: [string, string][] = [
  ['A treasury', 'hub'],
  ['A network it keeps money on', 'pocket, spoke'],
  ['The yield account', 'venue'],
  ['A payout', 'obligation'],
  ['A transfer', 'move, flight'],
  ['A helper, and the reward', 'mover, tip'],
  ['Target range', 'band'],
  ['Off target', 'D'],
  ['Transfers paused', 'quarantine'],
  ['Late, not counted', 'suspense'],
  ['The treasury’s rules', 'mandate'],
  ['Balance snapshot', 'checkpoint'],
]

const MCP = 'claude mcp add orrery -- /path/to/orrery/node_modules/.bin/tsx /path/to/orrery/ts/cli.ts mcp --read-only'

function Block({ code, name }: { code: string; name: string }) {
  return (
    <div className="doc-code">
      <pre tabIndex={0} aria-label={name}><code>{code}</code></pre>
      <CopyButton value={code} name={name} />
    </div>
  )
}

export function Docs({ section }: { section?: string }) {
  const at = CHAPTERS.findIndex(c => c.id === section)
  const chapter = CHAPTERS[at]
  if (!chapter) return <Index />
  const before = CHAPTERS[at - 1]
  const after = CHAPTERS[at + 1]
  const Body = BODY[chapter.id]
  return (
    <main id="main" className="page docs" tabIndex={-1}>
      <div className="docs-layout">
        <nav className="docs-nav" aria-label="Chapters">
          <a className="docs-up" href="#/docs"><ArrowLeft size={16} aria-hidden="true" />Docs</a>
          <ul>
            {CHAPTERS.map(c => (
              <li key={c.id}><a href={`#/docs/${c.id}`} aria-current={c === chapter ? 'page' : undefined}><Icon3D name={c.icon} size={26} />{c.title}</a></li>
            ))}
          </ul>
        </nav>
        <article key={chapter.id} className="docs-body doc-section">
          <header className="doc-head"><Icon3D name={chapter.icon} size={92} /><h1>{chapter.title}</h1></header>
          <Body />
          <nav className="doc-turn" aria-label="Next chapter">
            {before && <a href={`#/docs/${before.id}`} aria-label={before.title}><ArrowLeft size={18} aria-hidden="true" /><Icon3D name={before.icon} size={38} /><span>{before.title}</span></a>}
            {after && <a className="doc-next" href={`#/docs/${after.id}`}><span>{after.title}</span><Icon3D name={after.icon} size={38} /><ArrowRight size={18} aria-hidden="true" /></a>}
          </nav>
        </article>
      </div>
    </main>
  )
}

function Index() {
  return (
    <main id="main" className="page docs docs-index" tabIndex={-1}>
      <header className="docs-intro">
        <h1>Docs</h1>
        <p>Orrery lets a group collect USDC, show everyone its payout plan, and pay people on Stellar and other networks. Only the owner approves payouts.</p>
      </header>
      <ul className="docs-cards">
        {CHAPTERS.map(c => (
          <li key={c.id}><a href={`#/docs/${c.id}`}><Icon3D name={c.icon} size={76} /><b>{c.title}</b><small>{c.hint}</small></a></li>
        ))}
        <li><a href="#/challenge" className="docs-try"><Icon3D name="key" size={76} /><b>Try to rob it</b><small>Test the rules on Stellar</small></a></li>
      </ul>
    </main>
  )
}

function Start() {
  return (
    <>
      <p>Paid 24 USDC for four people? <a className="inline" href="#/split">Split a bill</a> to collect 6 from each of the other three. You approve 18 back to you. One link shows everyone what is left, then the receipt.</p>
      <ol className="doc-steps">
        <li><FolderPlus size={22} aria-hidden="true" /><div><h2>Open it</h2><p>Say what it is for, give it a name, and you are its owner. The site makes a testnet account in your browser and fills it with test money; a wallet of your own works too. <a className="inline" href="#/new">Open a treasury.</a></p></div></li>
        <li><Share2 size={22} aria-hidden="true" /><div><h2>Share the link</h2><p>Whoever has it sees the pot, the plan and every transaction. Looking needs no account. The link can also ask each of them for an amount.</p></div></li>
        <li><HandCoins size={22} aria-hidden="true" /><div><h2>Collect</h2><p>Anyone may put money in under a name, from Stellar or from {FROM.length} other networks. It is a contribution: it buys no share and no vote, and only the owner can send it back.</p></div></li>
        <li><ListChecks size={22} aria-hidden="true" /><div><h2>Plan the payouts</h2><p>Who, how much and when: one by one, pasted as a list, or repeating. One signature plans up to 16, and everyone sees them. No address for a winner? “ask them” gives you a link, and they send one line back. No wallet needed: they can be paid with a passkey.</p></div></li>
        <li><Send size={22} aria-hidden="true" /><div><h2>They get paid</h2><p>Once a payout is due and the pot covers it, anyone can press Send; the project’s keeper does if nobody has. The money goes to whom the plan names, on Stellar or, through Circle, on another network. Each payout has a link that shows it arrive, and the winner’s own link turns into it.</p></div></li>
      </ol>
      <h2>Good to know</h2>
      <ul className="doc-list">
        <li>A plan does not set money aside. When the pot falls short of it, the page says by how much, and for which payout.</li>
        <li>A payout waits while its money is not there, or while whoever it is for cannot take USDC. The page says which.</li>
        <li>Payouts sent at once take a signature for every {AT_ONCE.Stellar} on Stellar, or every {AT_ONCE.Cctp} to other networks.</li>
        <li>The owner can cancel a payout until it is paid. That stays in the history, like everything else.</li>
        <li>A treasury takes in and pays out USDC on any of the {SPOKES.length + 1} networks. It keeps its money on Stellar, until the owner adds another under <b>Networks</b>: how much to keep there takes one signature, on Stellar. Payouts still leave from Stellar, so one that needs money from elsewhere waits until it is home.</li>
      </ul>
      <h2>From a terminal</h2>
      <Block code={DESK_COMMANDS} name="Desk commands" />
      <p>The commands make their own testnet accounts, funded by friendbot. A treasury’s address (<code>C…</code>) is in its link.</p>
    </>
  )
}

function Laws() {
  const checks = (codes: number[]) => <ol className="doc-checks">{codes.map(c => <li key={c}><Code code={c} named /></li>)}</ol>
  return (
    <>
      <ul className="doc-laws">
        <li>
          <LawScene law={1} /><small>Perimeter</small><h2>Nothing gets out</h2>
          <p>Money moves only between the treasury’s own pockets. Destinations come from the hub’s registry, never from the caller.</p>
          <p>A spoke can only burn home to the hub, and a yield venue trades only with the vault. Money leaves only through a payout the owner signed.</p>
        </li>
        <li>
          <LawScene law={2} /><small>Conservation</small><h2>Nothing gets lost</h2>
          <p>Every unit is at rest in a known pocket, or in flight with an id and a deadline.</p>
          <p>Flights clear only through Circle’s attestations. Late money stops counting, and anyone can trip the breaker.</p>
        </li>
        <li>
          <LawScene law={3} /><small>Convergence</small><h2>Nothing gets wasted</h2>
          <p>Each pocket has a target band. D is the weighted distance of all pockets from their bands.</p>
          <p>A move must lower D by at least <code>max(epsilon, kappa × fee)</code>, so money cannot be ping-ponged, drained or drifted. The tip is paid per unit of D removed.</p>
        </li>
      </ul>
      <h2>Checked in this order</h2>
      <h3>The route</h3>
      {checks(ROUTE_CHECKS)}
      <h3>The move</h3>
      {checks(MOVE_CHECKS)}
      <p>The first rule broken names the refusal. A refused move is still a successful transaction: it emits <code>rejected(mover, code)</code> and changes nothing else, so every refusal stays visible on chain.</p>
    </>
  )
}

function Codes() {
  const [law, setLaw] = useState('')
  const groups = useMemo(() => Object.entries(LAWS).map(([n, name]) => ({ law: name, codes: [...CODES, ...DESK_CODES].filter(c => Math.floor(c.code / 100) === Number(n)) })), [])
  return (
    <>
      <div className="lm-filter" role="group" aria-label="Law">
        <button type="button" aria-pressed={!law} onClick={() => setLaw('')}>All</button>
        {groups.map(g => <button key={g.law} type="button" aria-pressed={law === g.law} onClick={() => setLaw(g.law)}>{g.law}</button>)}
      </div>
      {groups.filter(g => !law || g.law === law).map(g => (
        <section key={g.law} className="code-group" aria-label={g.law}>
          <h2>{g.law}</h2>
          <ul>{g.codes.map(c => <li key={c.code}><Code code={c.code} named /><span><Meaning text={c.meaning} /></span></li>)}</ul>
        </section>
      ))}
      <p className="doc-source">From the source of the <External href={`${REPO}/blob/main/contracts/hub/src/errors.rs`}>hub</External> and the <External href={`${REPO}/blob/main/contracts/desk/src/errors.rs`}>desk</External>, when this site was built.</p>
    </>
  )
}

function Agents() {
  return (
    <>
      <p>Open <a className="inline" href="#/agents">Agents</a> and choose a treasury you own. Choose <b>Open my agent</b> and verify ownership with your browser account, wallet or passkey. Guests can see public activity and use the <b>Simulator</b> without sending money.</p>
      <p>Choose the tasks, networks and limit per action, including delivery. <b>Watch only</b> shows alerts. <b>Ask me first</b> lets you review each action for 15 minutes. <b>Automatic</b> can act while you are offline. You can set a lower amount above which it must ask first.</p>
      <p>Orrery checks about every 30 seconds on its server. Muse can select an eligible action or wait. The worker checks the latest treasury state again. Only the owner can schedule payouts, choose recipients or change the agent’s rules. The server pays transaction fees from a separate test account.</p>
      <p>Orrery’s shared helpers leave assigned tasks to your agent, even while it is paused or an action exceeds its limits. Remove the agent or choose Watch only to return these tasks. Other people can still send approved payouts or make transfers allowed by the treasury. Pausing cannot stop a transaction already sent.</p>
      <p>The test service accepts up to ten active agents, one per treasury. It allows 48 Muse calls per treasury per UTC day. Monitoring continues when the limit is reached. Alerts and requests appear in the private dashboard. Check <a className="inline" href="privacy.html">what the server stores</a> before writing instructions.</p>
      <p>You can also <a className="inline" href="#/agents/payment">replay three recorded examples</a>. Run <code>npm run demo</code> from a fresh clone to check the saved records without a wallet or network connection.</p>
      <p>Open Comet Club’s <a className="inline" href={treasuryHref(HUB.contractId, 'networks', 'transfers')}>Transfers</a>, take the next one it suggests and send it with your account on this site. Nothing to install. When the money lands in time, the reward is yours. All on target? Put 2 USDC in first.</p>
      <h2>From a program</h2>
      <ol className="doc-steps">
        <li><FileSearch size={22} aria-hidden="true" /><div><h2>Read</h2><p><code>state()</code> is free to simulate: every pocket’s <code>e</code> (counted), <code>w</code> (landed), band, deviation, quarantine and suspense, plus flights, obligations and today’s budgets.</p></div></li>
        <li><Signature size={22} aria-hidden="true" /><div><h2>Pick</h2><p>A move <code>(from, to, amount)</code>. Pockets are symbols (<code>vault</code>, <code>arc</code>, …). Amounts are in stroops, 1 USDC = 10,000,000, rounded down to whole CCTP units.</p></div></li>
        <li><Tag size={22} aria-hidden="true" /><div><h2>Quote</h2><p><code>quote_move(from, to, amount)</code>, also free: the fee, credit, gain, required gain, tip and deadline, or the code that would refuse it.</p></div></li>
        <li><Send size={22} aria-hidden="true" /><div><h2>Move</h2><p><code>move_funds(mover, from, to, amount)</code>, signed by any Stellar account. A refused move costs only the transaction fee.</p></div></li>
        <li><Gift size={22} aria-hidden="true" /><div><h2>Get paid</h2><p>Land by the deadline and the tip is yours: <code>claim_tips(mover)</code>. The mover needs a USDC trustline.</p></div></li>
      </ol>
      <Block code={LOOP} name="TypeScript loop" />
      <h2>Two names for the same thing</h2>
      <dl className="doc-words">{WORDS.map(([page, contract]) => <div key={page}><dt>{page}</dt><dd><code>{contract}</code></dd></div>)}</dl>
      <h2>Other public duties</h2>
      <ul className="doc-duties">
              <li><PlaneLanding size={20} aria-hidden="true" /><div><b><code>settle_inbound</code></b><small>A spoke burned home</small></div><p>Mints to the hub, lands the flight, sends a spoke-to-spoke second hop</p></li>
              <li><HandCoins size={20} aria-hidden="true" /><div><b><code>settle</code> on the desk</b><small>Someone put money in from another network</small></div><p>The treasury collects it, and the desk writes down who gave it</p></li>
              <li><Radio size={20} aria-hidden="true" /><div><b><code>receive_message</code> on Stellar</b><small>A spoke sent a receipt</small></div><p>Delivers the receipt to the hub</p></li>
              <li><PlaneLanding size={20} aria-hidden="true" /><div><b><code>completeInbound</code> on a spoke</b><small>The hub pushed to a spoke</small></div><p>Mints to the spoke and answers with a receipt</p></li>
              <li><Undo2 size={20} aria-hidden="true" /><div><b><code>receiveMessage</code> on EVM</b><small>The hub sent RECALL or REPORT</small></div><p>The spoke burns home, or reports</p></li>
              <li><Forward size={20} aria-hidden="true" /><div><b><code>receiveMessage</code> on EVM</b><small>A payout is not forwarded in 10 min</small></div><p>Mints it at the payee</p></li>
              <li><Send size={20} aria-hidden="true" /><div><b><code>execute_obligation</code></b><small>A payout is due and funded</small></div><p>Pays the payee; other chains through Circle’s Forwarding Service</p></li>
              <li><OctagonAlert size={20} aria-hidden="true" /><div><b><code>flag_overdue</code></b><small>A flight is past its deadline</small></div><p>Quarantines that rail: the circuit breaker</p></li>
              <li><RefreshCw size={20} aria-hidden="true" /><div><b><code>request_report</code></b><small>A spoke’s balance looks stale</small></div><p>Asks the spoke for a fresh receipt, at most once per 60 s</p></li>
              <li><Flag size={20} aria-hidden="true" /><div><b><code>checkpoint</code></b><small>Every 30 min or so</small></div><p>Writes D and every pocket against its band to the ledger, at most once per 15 min: the treasury graph’s history</p></li>
      </ul>
      <p><code>npm run relay</code> does the first five (<code>npm run relay -- &lt;tx&gt;</code> carries one transaction’s messages by hand), and <code>npm run pilot</code> does moves and keeper duties. Both use throwaway testnet accounts and hold no power over the treasury.</p>
    </>
  )
}

function Mcp() {
  return (
    <>
      <p>In <a className="inline" href="#/agents">Agents</a>, select a treasury and choose <b>Connect MCP</b> to get a configuration for your client. It starts with <code>--read-only</code>. This gives the client the first three tools below. Enabling transfers also allows reward claims.</p>
      <Block code={MCP} name="MCP command" />
      <ul className="doc-tools">
        <li><FileSearch size={20} aria-hidden="true" /><code>orrery_state</code></li>
        <li><Signature size={20} aria-hidden="true" /><code>orrery_best_move</code></li>
        <li><Tag size={20} aria-hidden="true" /><code>orrery_quote_move</code></li>
        <li><Send size={20} aria-hidden="true" /><code>orrery_move_funds</code></li>
        <li><Gift size={20} aria-hidden="true" /><code>orrery_claim_tips</code></li>
      </ul>
      <p>On stdio, with amounts as decimal USDC strings. The server checks argument types and nothing else: whether a move happens is the hub’s call. <code>ORRERY_MOVER_SECRET</code> signs, or a throwaway testnet key that friendbot funds on first use.</p>
      <p>An agent talked into something by a prompt injection is still just a mover: its worst case is a lawful move that is not optimal. <a className="inline" href="#/challenge/injection">See the recorded run.</a></p>
    </>
  )
}

function Architecture() {
  const venueCover = venueRun()
  const hub = <World info={VAULT} />
  const world = (i: number) => SPOKES[i] ? <World info={SPOKES[i]} /> : hub
  const icon = (name: IconName) => <Icon3D name={name} size={96} />
  return (
    <>
      <p>A treasury is a contract on Stellar, the <b>hub</b>. Where it also keeps money on another network, a <b>spoke</b> holds it: a vault with no owner, which obeys only the hub.</p>
      <ul className="doc-ways">
        <li><Route from={icon('people')} to={hub} label="From a giver to the hub" /><h2>Put in</h2><p>One transfer of USDC straight to the hub. The <b>desk</b> writes down who gave and under what name; a plain transfer from any wallet counts too, without a name.</p></li>
        <li><Route from={world(4)} to={hub} label="From a giver on another network to the hub" /><h2>Put in from another network</h2><p>The giver’s own wallet burns USDC through Circle’s CCTP, for this one treasury. Circle signs for it within seconds, and then anyone may have the treasury collect it with the desk’s <code>settle</code>: the giver’s browser does, or a relayer after a minute. The name travels with the money.</p></li>
        <li><Route from={hub} to={icon('plane')} label="From the hub to a payee" /><h2>Pay out</h2><p>The owner approves payee, amount and due time. As it comes closer, the vault’s target rises: bringing money home becomes a lawful move, draining it an unlawful one. When it is due, anyone executes it; other networks go through Circle’s Forwarding Service.</p></li>
        <li><Route from={hub} to={world(0)} label="From the hub to a spoke" /><h2>Push</h2><p>The hub burns with the spoke as mint recipient and destination caller, so only the spoke can complete it. A receipt comes back with its sequence, balance and counters.</p></li>
        <li><Route from={world(1)} to={hub} label="From a spoke to the hub" /><h2>Recall</h2><p>The hub sends a RECALL command and the spoke burns home. The money passes <code>settle_inbound</code>, so the ledger sees every dollar.</p></li>
        <li><Route from={world(2)} to={world(3)} label="From a spoke to another spoke" /><h2>Spoke to spoke</h2><p>One logical move. The second hop leaves in the same <code>settle_inbound</code> transaction that lands the first.</p></li>
        {VENUES[0] && <li><Route from={hub} to={<World info={VENUES[0]} />} label="From the hub to a yield venue" /><h2>Yield venue</h2><p>Settles in the same transaction, with no fee and no flight: the hub authorizes one USDC transfer of exactly the amount. If the venue’s share rate falls, the breaker refuses new money (414), while withdrawals and <code>evacuate</code> still work.{venueCover?.move && <> On testnet a payout was covered this way: <Tx hash={venueCover.move.tx}>{venueCover.move.amount} USDC came back from {venueCover.move.from}</Tx>{venueCover.obligation?.payTx && <>, then the payout was <Tx hash={venueCover.obligation.payTx}>paid</Tx></>}.</>}</p></li>}
        <li><Route from={icon('invoice')} to={world(1)} label="From a payer to a spoke" /><h2>Pay an invoice</h2><p>Anyone calls <code>pay(amount, ref)</code> on a spoke, which logs the reference and sends the hub a receipt. Within a minute of its last receipt it sends none; the Pilot asks for a report once the rail’s SLA has passed. <a className="inline" href="#/pay">Make a payment link.</a></p></li>
      </ul>
      <div className="doc-numbers">
        <span><b className="num">16</b>pockets at most</span><span><b className="num">24</b>flights at most</span><span><b className="num">32</b>obligations at most</span>
      </div>
      <p>The desk opens treasuries, each a hub of its own with its own owner, and keeps their names, givers and labels. It holds no money and has no power over any of them.</p>
      <p>State stays bounded, so a mover can never make a check more expensive. A law check costs 1.1–1.7 million CPU instructions on testnet, under 0.5% of a transaction’s limit. Spokes have no owner and no upgrade path: changing one means deploying again.</p>
    </>
  )
}

function Keys() {
  const passkey = passkeyRun()
  const mandate = mandateProof()
  const oldKey = oldKeyProof()
  const guard = guardianRun()
  const veto = vetoProof()
  const recovery = recoveryRun()
  const notice = guard ? duration(guard.notice) : 'the notice'
  const delay = guard?.recovery ? duration(guard.recovery) : 'the recovery delay'
  return (
    <>
      <ul className="doc-keys">
        <li><Icon3D name="people" size={64} /><h2>Anyone</h2><p>Sees everything and puts money in. Sends a payout once it is due, and moves money between the treasury’s own networks when that helps. Never picks where money goes.</p></li>
        <li><Icon3D name="passkey" size={64} /><h2>The owner</h2><p>Approves payouts and cancels them: the only way money leaves. Can also stop transfers (<code>freeze</code>), bring everything home (<code>evacuate</code>), and end a pause (<code>unquarantine</code>).</p></li>
        <li><Icon3D name="guardian" size={64} /><h2>A guardian</h2><p>Optional. May <code>veto</code> any payout before it is paid. Cannot pay anyone.</p></li>
        <li><Icon3D name="mandate" size={64} /><h2>Both together</h2><p>Change the rules, add a network or a yield account, name a new owner or guardian.</p></li>
        <li><Icon3D name="clock" size={64} /><h2>One key, after a wait</h2><p>The owner replaces or drops the guardian, which cannot stop it. The guardian names a new owner, unless the owner withdraws it. The wait is {duration(Number(recoveryFor({ owner: 'G', recovery: 0n })))} on a treasury opened here, {duration(Number(recoveryFor({ owner: 'C', recovery: 0n })))} if a passkey owns it, and {delay} on Comet Club.</p></li>
      </ul>
      <p>A treasury opened here starts with an owner and no guardian: that one key decides alone. It can be a key in the browser, a wallet, or a passkey on a phone through <External href="https://useletmein.xyz">LetMeIn</External>, a separate project: lose the phone and a login gets the owner back in, after a wait in which the old phone can say no. The alarm for that shows only while this site is open: nothing is sent to the owner, and Stellar’s nodes forget a request after about a week. Under People the owner can make every payout wait in public first, for up to 3 days, and name a guardian. That takes two links: one asks a person you trust, the other brings back their signature, because <code>set_guardian</code> needs both. For a treasury that a passkey owns, this site approves no payout before that is done. The contract itself doesn’t ask for it.</p>
      <h2>Comet Club’s keys</h2>
      <dl className="facts doc-facts">
              {passkey && <div><dt>Owner</dt><dd><External href={stellarAccount(passkey.account)} className="mono">{short(passkey.account, 6, 6)}</External></dd></div>}
              {guard && <div><dt>Guardian{onHub(guard.source, ', ')}</dt><dd><External href={stellarAccount(guard.guardian)} className="mono">{short(guard.guardian, 6, 6)}</External></dd></div>}
              {mandate && <div><dt>Mandate, both keys{onHub(mandate.source, ', ')}</dt><dd><External href={stellarTx(mandate.tx)} className="mono">{short(mandate.tx, 6, 4)}</External></dd></div>}
              {oldKey && <div><dt>Old owner key refused{onHub(oldKey.source, ', ')}</dt><dd><External href={stellarTx(oldKey.tx)} className="mono">{short(oldKey.tx, 6, 4)}</External></dd></div>}
              {veto && <div><dt>Payout vetoed{onHub(veto.source, ', ')}</dt><dd><External href={stellarTx(veto.tx)} className="mono">{short(veto.tx, 6, 4)}</External></dd></div>}
              {recovery?.takeover && <div><dt>Guardian’s takeover withdrawn{onHub(recovery.source, ', ')}</dt><dd><External href={stellarTx(recovery.takeover.withdrawTx)} className="mono">{short(recovery.takeover.withdrawTx, 6, 4)}</External></dd></div>}
              {recovery?.replace?.applyTx && <div><dt>Lost guardian replaced{onHub(recovery.source, ', ')}</dt><dd><External href={stellarTx(recovery.replace.applyTx)} className="mono">{short(recovery.replace.applyTx, 6, 4)}</External></dd></div>}
            </dl>
      <p>Its owner is an OpenZeppelin smart account whose only signer is a WebAuthn credential, checked on chain. Its payouts wait {notice} in public. On testnet a software authenticator stands in for the device, and the guardian key sits on the same server: that shows the mechanism, not the separation.</p>
    </>
  )
}

function Threats() {
  const guard = guardianRun()
  const breaker = breakerProof()
  const payee = payeeProof()
  const notice = guard ? duration(guard.notice) : 'the notice'
  const delay = guard?.recovery ? duration(guard.recovery) : 'the recovery delay'
  return (
    <div className="doc-threats">
              <details name="threat">
                <summary><span>The owner does not keep a promise</span><em>What was put in</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>No contract can make an owner pay a prize. This one makes it public: every plan, every cancelled payout and every transaction stays on show. Give to owners you trust</p>
              </details>
              <details name="threat">
                <summary><span>Someone gives under another person’s name</span><em>A misleading name</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>The account is shown beside every name, and the owner can take a name off, under People (<code>unname</code>); the money stays counted</p>
              </details>
              <details name="threat">
                <summary><span>A helper with bad intentions (anyone)</span><em>A move that helps, but not optimally</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>Laws 1–3, <code>min_move</code>, daily fee budget</p>
              </details>
              <details name="threat">
                <summary><span>An agent’s key or prompt is compromised</span><em>A move that helps, but not optimally</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>The key carries no extra power; the chain refuses with the law’s code</p>
              </details>
              <details name="threat">
                <summary><span>Fake or replayed receipts</span><em data-none="">Nothing lost</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>Only Circle’s MessageTransmitter can deliver; source domain and sender must be a registered spoke; nonces are single use</p>
              </details>
              <details name="threat">
                <summary><span>Receipts out of order or held back</span><em data-none="">Nothing lost</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>Cumulative counters and highest sequence; money in flight valued at <code>amount − max_fee</code>; backlog rule</p>
              </details>
              <details name="threat">
                <summary><span>Moving money that has not landed</span><em data-none="">Nothing lost</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>Capacity uses landed money (406)</p>
              </details>
              <details name="threat">
                <summary><span>Covering a payout with money that arrives late</span><em data-none="">Nothing lost</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>407 TooSlow; late money leaves the count (suspense)</p>
              </details>
              <details name="threat">
                <summary><span>Grabbing money in transit between spokes</span><em data-none="">Nothing lost</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>The second hop leaves in the same transaction</p>
              </details>
              <details name="threat">
                <summary><span>Donating to farm fees and tips</span><em>The donor loses</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>The mandate must satisfy <code>2 × ω<sub>max</sub> × (1/κ + tip rate) ≤ 1</code>, or it is refused (501)</p>
              </details>
              <details name="threat">
                <summary><span>Using a venue as a bridge</span><em data-none="">Nothing lost</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>Only the vault trades with a venue (108)</p>
              </details>
              <details name="threat">
                <summary><span>A venue loses money</span><em>Loss of what sits in that venue</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>Only the owner registers venues; its band and cap limit what goes in; the breaker refuses new money once the share rate falls (414); <code>evacuate</code></p>
              </details>
              <details name="threat">
                <summary><span>A stuck bridge, or no relayer</span><em>Delay</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>Deadlines, suspense, the breaker (<code>flag_overdue</code>), <code>evacuate</code>; anyone relays late{breaker && <> (<External href={stellarTx(breaker.tx)}>drill: 408</External>{onHub(breaker.source, ', ')})</>}</p>
              </details>
              <details name="threat">
                <summary><span>A payee cannot receive USDC</span><em>That payout waits</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>The USDC contract refuses the transfer, so nothing leaves and the vault keeps the money; the site says why; the next keeper pays once the payee adds a trustline{payee && <> (<External href={stellarTx(payee.tx)}>drill</External>{onHub(payee.source, ', ')})</>}</p>
              </details>
              <details name="threat">
                <summary><span>Circle’s Forwarding Service down</span><em>A payout to another chain is late</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>Payout burns name no destination caller: after 10 min the relayer mints it at the payee itself</p>
              </details>
              <details name="threat">
                <summary><span>Circle’s attester compromised</span><em>Forged commands can only send spoke money home</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>Spokes burn home only; payouts leave from the hub to owner-approved obligations</p>
              </details>
              <details name="threat">
                <summary><span>The owner’s key is stolen</span><em>The treasury, unless it has a guardian who acts in time</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>With a notice and a guardian every payout waits in public, {notice} on Comet Club, and the guardian vetoes it; rules need both keys; dropping the guardian waits too, {delay} there, while both keys replace the stolen one at once</p>
              </details>
              <details name="threat">
                <summary><span>The guardian is lost or hostile</span><em>Payouts vetoed until it is replaced: money delayed, none lost</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>The guardian cannot pay anyone; the owner alone replaces it after the wait; a new owner it names waits too, and the owner withdraws it</p>
              </details>
              <details name="threat">
                <summary><span>Both keys stolen</span><em>The treasury</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>Two people, two devices</p>
              </details>
              <details name="threat">
                <summary><span>A payer’s reference made to pass for another payment</span><em>A misleading line under From other networks</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>References with right-to-left overrides, zero-width or odd spaces, or bytes that are not UTF-8 show as hex; the amount and the payer are on chain</p>
              </details>
              <details name="threat">
                <summary><span>A token other than USDC sent to a spoke or the hub by mistake</span><em>That token</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>None: neither has a function that moves anything but USDC, and the spokes have no owner. It is the price of having no key that can take money out</p>
              </details>
              <details name="threat">
                <summary><span><code>report()</code> spam</span><em>The caller pays gas</em><ChevronDown size={17} aria-hidden="true" /></summary>
                <p>Rate limits on the spoke and on <code>request_report</code></p>
              </details>
    </div>
  )
}

function Deployments() {
  const guard = guardianRun()
  const migration = migrationRun()
  const notice = guard ? duration(guard.notice) : 'the notice'
  const desk = DEPLOYMENTS.desk
  const agentGuard = DEPLOYMENTS.agentGuard
  const all = [
    { info: VAULT, label: 'Comet Club, on Stellar testnet', href: stellarAccount(HUB.contractId), address: HUB.contractId, deploy: HUB.deployTx && stellarTx(HUB.deployTx), settles: 'The hub' },
    ...SPOKES.map(s => ({ info: s, label: s.label, href: `${s.explorer}/address/${s.address}`, address: s.address, deploy: s.deployTx && txUrl(s.deployTx, s.name), settles: `Settles within ${duration(s.sla)}` })),
    ...VENUES.map(v => ({ info: v, label: v.mock ? 'Mock yield venue' : 'Yield venue', href: stellarAccount(v.address), address: v.address, deploy: v.deployTx && stellarTx(v.deployTx), settles: 'Settles at once' })),
  ]
  return (
    <>
      <ul className="doc-deployed">
        {DESK && (
          <li>
            <Icon3D name="tin" size={68} />
            <div>
              <h2>The desk</h2>
              <small>Opens treasuries, on Stellar testnet</small>
              <p><External href={stellarAccount(DESK)} className="mono">{short(DESK, 6, 4)}</External>{desk?.contractId === DESK && desk.deployTx && <External href={stellarTx(desk.deployTx)}>Deployed</External>}</p>
            </div>
          </li>
        )}
        {agentGuard && (
          <li>
            <Icon3D name="shield" size={68} />
            <div>
              <h2>The agent guard</h2>
              <small>Checks owner proofs and exact personal agent actions, on Stellar testnet</small>
              <p><External href={stellarAccount(agentGuard.contractId)} className="mono">{short(agentGuard.contractId, 6, 4)}</External>{agentGuard.deployTx && <External href={stellarTx(agentGuard.deployTx)}>Deployed</External>}</p>
            </div>
          </li>
        )}
        {all.map(d => (
          <li key={d.info.name}>
            <World info={d.info} size={68} />
            <div>
              <h2>{d.label}</h2>
              <small><code>{d.info.name}</code> · domain {d.info.domain} · {d.settles}</small>
              <p><External href={d.href} className="mono">{short(d.address, 6, 4)}</External>{d.deploy && <External href={d.deploy}>Deployed</External>}</p>
            </div>
          </li>
        ))}
      </ul>
      <p>From <External href={`${REPO}/blob/main/deployments.json`}>deployments.json</External>. <code>npm run verify</code> rebuilds each contract from this source and compares it with the one on chain.</p>
            {HISTORY.length > 0 && (
              <p>This is hub v{HUB_VERSION}, deployed {dateUtc(Date.parse(HUB.deployedAt) / 1000)}. Retired: {HISTORY.map((h, i) => (
                <span key={h.hub.contractId}>{i > 0 && ', '}v{i + 1} (<External href={stellarAccount(h.hub.contractId)} className="mono">{short(h.hub.contractId, 5, 4)}</External>){h.retiredAt && ` on ${dateUtc(Date.parse(h.retiredAt) / 1000).split(',')[0]}`}</span>
              ))}. Their spokes and recorded runs stay in the file’s <code>history</code>.</p>
            )}
            {migration?.executeTx && (
              <p>Money leaves a retired hub as one of its own payouts. From v{migration.source.version - 1} to v{migration.source.version}: approved by the passkey, open to the guardian’s veto for {notice}, then <External href={stellarTx(migration.executeTx)} className="mono">paid</External>.</p>
            )}
            {(AGENT_ACCOUNTS.relayer || AGENT_ACCOUNTS.pilot) && (
              <p>The project’s own agents move and relay as anyone could, from throwaway testnet accounts with no power over the treasury:{AGENT_ACCOUNTS.relayer && <> the relayer <Account address={AGENT_ACCOUNTS.relayer} /></>}{AGENT_ACCOUNTS.relayer && AGENT_ACCOUNTS.pilot && ' and'}{AGENT_ACCOUNTS.pilot && <> the Pilot <Account address={AGENT_ACCOUNTS.pilot} /></>}.</p>
            )}
    </>
  )
}

function Api() {
  return (
    <>
      <p><code>npm run console</code> serves this site and a read-only JSON API on port 8787. Any origin may read it.</p>
      <ul className="doc-list">
              <li><code>GET /api</code> returns <code>hub</code>, <code>hubExplorer</code>, <code>contractExplorer</code>, <code>txExplorer</code>, <code>stateHub</code> (the selected contract), <code>state</code> (its balances and plan), <code>spokes</code> (each with its on-chain USDC balance, 6 decimals), <code>codes</code>, <code>events</code> (the latest 200), <code>agents</code> (the log), <code>agentAccounts</code> (testnet accounts) and <code>agentReads</code> (each hosted agent’s last successful Stellar read in Unix milliseconds). Big integers are decimal strings. Cached for 2.5 s.</li>
              <li><code>GET /api/deployments</code>: deployments.json.</li>
              <li><code>/plain</code>: the console’s plain page.</li>
            </ul>
      <p>Without a console, this site reads Stellar testnet RPC and each spoke chain’s RPC straight from the browser.</p>
      <p>Personal agents use a separate service at <code>agents.useorrery.xyz</code>. It verifies a fresh owner signature for each change. A temporary token gives read access for up to 30 minutes.</p>
    </>
  )
}

function Tests() {
  const suites: { n: ReactNode; name: string; what: string }[] = [
    { n: __TESTS__.hub, name: 'Hub, Rust', what: 'Each law at its exact edge, the ledger, the codec against Circle’s bytes, the venue, key recovery against a model, random worlds and a 10,000-action soak' },
    { n: __TESTS__.desk, name: 'Desk, Rust', what: 'Opening, giving, planning and paying, against the wasm of the hub that is deployed' },
    { n: __TESTS__.guard, name: 'Agent guard, Rust', what: 'Owner signatures, the exact instalment and the account that sends a transfer' },
    { n: __TESTS__.spoke, name: 'Spoke, Foundry', what: 'Every command and receipt, with a 1,000-run fuzz' },
    { n: <>{__TESTS__.fork}<i>per spoke</i></>, name: 'Fork, Foundry', what: 'Each deployed spoke against Circle’s real CCTP V2 contracts, on a fork of its chain' },
    { n: __TESTS__.ts, name: 'TypeScript', what: 'The Pilot’s laws in parity with Rust, the relayer’s decisions, which treasuries it serves and what it may spend, MCP, the site’s XDR and payments' },
    { n: __TESTS__.site, name: 'This site', what: 'Its own copy of the laws at the same edges, the targets an owner sets, what a plan promises and lacks, a payout from first to last, pasted lists, the links that hand out a key, its error codes and its XDR' },
    { n: <>{mutation.caught}<i>of {mutation.mutants - mutation.unviable}</i></>, name: 'Mutants caught', what: 'cargo mutants on laws.rs and ledger.rs' },
  ]
  return (
    <>
      <ul className="doc-suites">{suites.map(s => <li key={s.name}><b className="num">{s.n}</b><h2>{s.name}</h2><p>{s.what}</p></li>)}</ul>
      <p>The {mutation.equivalent.length} mutants left change no answer, such as <code>&gt;</code> for <code>&gt;=</code> where both branches give the same value: <External href={`${REPO}/blob/main/docs/mutation.json`}>each one, and why</External>.</p>
    </>
  )
}

function Status() {
  const venue = VENUES[0]
  return (
    <div className="doc-status">
      <section>
        <h2><Check size={18} strokeWidth={3} aria-hidden="true" />Real, on testnet</h2>
        <ul>
          <li>Every treasury on this site, and the desk that opens them</li>
          <li>The agent guard contract and hosted personal agent service (<code>agents.useorrery.xyz</code>), using Muse Ember 1.1 for owner-scoped decisions</li>
          <li>The vaults of Comet Club, and of any treasury that adds a network, on {SPOKES.map(s => s.label).join(', ')}</li>
          <li>Circle’s CCTP V2 contracts and attestation service (sandbox), and its Forwarding Service for payouts</li>
          <li>The OpenZeppelin smart account and WebAuthn verifier that own Comet Club</li>
          <li>Stellar’s testnet exchange, where the site buys test USDC for a new account</li>
        </ul>
      </section>
      <section>
        <h2><FlaskConical size={18} aria-hidden="true" />Mocked</h2>
        <ul>
          <li>Comet Club, Comet Cup, Team Halley and the paid bill use made-up names and real testnet transactions</li>
          {venue?.mock && <li>The yield venue: it pays a fixed {venue.aprBps !== undefined ? `${venue.aprBps / 100}% APR` : 'rate'} from a reserve, and its admin can only cut the rate, to show the breaker</li>}
          <li>CCTP, in the hub’s contract tests only; the spoke’s fork tests run against Circle’s real contracts</li>
          <li>Comet Club’s passkey: a software authenticator, not a device</li>
          <li>The practice login, one of the two spare keys of a LetMeIn account: anyone can sign in as anyone</li>
        </ul>
      </section>
      <section>
        <h2><Circle size={17} aria-hidden="true" />Not done</h2>
        <ul>
          <li>A yield venue for a treasury opened here, or a new network for one that already has a guardian: the contracts take both, this site has no page for them yet</li>
          <li>A spoke on Avalanche Fuji is configured, not deployed</li>
          <li>Comet Club’s guardian is a plain key on the project’s server, not someone else’s device</li>
          <li>Mainnet, and an audit</li>
          <li>A real group: none has used it yet</li>
        </ul>
      </section>
    </div>
  )
}

const BODY: Record<string, () => ReactNode> = {
  start: Start, laws: Laws, codes: Codes, architecture: Architecture, agents: Agents, mcp: Mcp, owner: Keys,
  threats: Threats, deployments: Deployments, tests: Tests, api: Api, status: Status,
}
