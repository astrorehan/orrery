import type { ReactNode } from 'react'
import { External } from '../components/Bits.tsx'
import { Icon3D, type IconName } from '../components/Icon3D.tsx'
import { FRIENDBOT, IRIS, REPO, RPC, SPOKES, stellar } from '../data/config.ts'
import '../styles/docs.css'

export function Terms() {
  return (
    <main id="main" className="page docs legal" tabIndex={-1}>
      <header className="docs-intro">
        <h1>Terms</h1>
        <p>Updated 29 December 2026.</p>
      </header>
      <div className="terms">
        <Term icon="planet" title="Testnet only">
          <p>Orrery is an open-source project on Stellar testnet and EVM testnets. Its USDC is testnet USDC, which has no value.</p>
          <p>Nothing here is an offer of a financial product or service. Do not send real funds to any address shown on this site, and do not deploy the contracts on a main network: they are not audited.</p>
        </Term>
        <Term icon="vault" title="No custody">
          <p>Each treasury is its own contract, owned by whoever opened it. The examples are this project’s. It holds nobody else’s money, and cannot move it, give it back or make an owner pay.</p>
          <p>Putting money in is a contribution. It gives no share, no vote and no right to a refund.</p>
          <p>Everything on a treasury is public for good: names, amounts, notes, accounts. Write nothing there that should stay private.</p>
        </Term>
        <Term icon="key" title="Your account">
          <p>To act, the site makes a testnet account in your browser, funded by friendbot with test XLM. Its key stays in that browser’s storage and is sent nowhere. Clear the storage without a copy of the key, and the account and what it owns are out of reach.</p>
          <p>You can paste the key of another testnet account instead. Never paste one that holds real money.</p>
          <p>Or connect a wallet: Varial on Stellar, or an Ethereum wallet to pay from another network. It shows you each transaction, and the site never sees its keys.</p>
        </Term>
        <Term icon="robot" title="Personal agents">
          <p>Only the treasury owner can set up a hosted agent. It checks the treasury even when you close your browser. Watch only gives alerts. Ask me first requires a separate decision for each action. Automatic permits actions within your rules, including future instalments. The limit applies per action and includes delivery.</p>
          <p>When you assign a task to a personal agent, Orrery’s shared helpers leave that task to it, including while paused. Switching to Watch only or removing the agent returns the task to them. Anyone can still send a due, funded payout or make a transfer that the treasury allows.</p>
          <p>Pausing cannot cancel a submitted transaction. Changes in network conditions, model errors or service limits can delay or prevent actions. Check the treasury history for a payment before relying on it.</p>
        </Term>
        <Term icon="passkey" title="Privacy">
          <p>The agent service stores your settings and recent activity. Muse receives your instructions, balance and summaries of possible actions. Keep secrets out of these instructions. Remove the agent to delete its stored settings and history.</p>
          <p>No sign-up, cookies, analytics or tracking. Your browser keeps the account above, which passkey opens your LetMeIn account, your name as you last typed it, the treasuries you opened or visited, a plan you have not signed yet, where you asked to be paid, and transfers still on their way. Some of that information also becomes public when you send a transaction. <a className="inline" href="privacy.html">The privacy page</a> says what happens to a Google login, and what is public.</p>
          <p>The endpoints under Other services see your IP address, as any website does. When the Orrery console serves the page, it also reads the console’s <code>/api</code>.</p>
        </Term>
        <Term icon="antenna" title="Other services">
          {stellar.horizon && <p>The agent dashboard checks the project’s public accounts on Stellar Horizon (<code>{new URL(stellar.horizon).host}</code>).</p>}
          <p>Your browser reads public endpoints run by others: Stellar testnet RPC (<code>{new URL(RPC).host}</code>), the public RPC of {SPOKES.map(s => s.label).join(', ')}, Circle’s service that signs for transfers between networks (<code>{new URL(IRIS).host}</code>){FRIENDBOT && <>, and friendbot (<code>{new URL(FRIENDBOT).host}</code>)</>}. Signing in with Google, if you choose to, opens <code>accounts.google.com</code>. Explorer links lead to <code>{new URL(stellar.explorer).host}</code> and each network’s explorer. Their own terms and privacy policies apply.</p>
          <p>The site’s Content-Security-Policy lets it reach only these endpoints, and run only its own scripts.</p>
        </Term>
        <Term icon="stop" title="No warranty">
          <p>The code and this site are provided “as is”, without warranty of any kind, under the <External href={`${REPO}/blob/main/LICENSE`}>MIT License</External>. Testnets reset, RPC endpoints go down and data can be wrong or late. The authors are not liable for any loss.</p>
        </Term>
        <Term icon="plane" title="Contact">
          <p>Questions and reports: <External href={`${REPO}/issues`}>GitHub issues</External>.</p>
          <p>Fonts, icons and libraries are listed with their licenses in <a className="inline" href="third-party-notices.txt">third-party notices</a>.</p>
        </Term>
      </div>
    </main>
  )
}

function Term({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return <section className="doc-section"><Icon3D name={icon} size={72} /><h2>{title}</h2>{children}</section>
}

export function NotFound() {
  return (
    <main id="main" className="page missing" tabIndex={-1}>
      <h1>404</h1>
      <p>Nothing orbits here.</p>
      <a className="glass-button lm-rim" href="#/">Back home</a>
    </main>
  )
}
