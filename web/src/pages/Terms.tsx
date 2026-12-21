import type { MouseEvent } from 'react'
import { External } from '../components/Bits.tsx'
import { FRIENDBOT, HORIZON, REPO, RPC, SPOKES, stellar } from '../data/config.ts'
import '../styles/docs.css'

export function Terms() {
  return (
    <main id="main" className="page docs legal" tabIndex={-1}>
      <header className="page-header">
        <div>
          <p className="eyebrow">Effective 22 December 2026</p>
          <h1>Terms</h1>
        </div>
      </header>
      <div className="docs-layout">
        <nav className="docs-nav" aria-label="Sections">
          <ul>
            <li><a href="#/terms" onClick={jump('testnet')}>Testnet only</a></li>
            <li><a href="#/terms" onClick={jump('custody')}>No custody</a></li>
            <li><a href="#/terms" onClick={jump('warranty')}>No warranty</a></li>
            <li><a href="#/terms" onClick={jump('services')}>Other services</a></li>
            <li><a href="#/terms" onClick={jump('privacy')}>Privacy</a></li>
            <li><a href="#/terms" onClick={jump('contact')}>Changes, contact</a></li>
          </ul>
        </nav>
        <article className="docs-body">
          <section id="doc-testnet" className="doc-section">
            <h2>Testnet only</h2>
            <p className="lead">Orrery is an open-source project that runs on Stellar testnet and on EVM testnets. The treasury holds testnet USDC, which has no value.</p>
            <p>Nothing here is an offer of a financial product or service. Do not send real funds to any address shown on this site, and do not deploy the contracts on a main network: they are not audited.</p>
          </section>
          <section id="doc-custody" className="doc-section">
            <h2>No custody</h2>
            <p>This site never asks for keys, seed phrases or passkeys, and it holds nothing for you. It reads public testnet data, and the challenge simulates by default, which sends nothing.</p>
            <p>A payment link asks your own EVM wallet to send a testnet payment into the treasury, and an approval first if one is needed. Your wallet shows each transaction before you sign it; the site never sees your key.</p>
            <p>If you choose <b>Sign and send</b>, your browser makes a throwaway testnet account in that tab and friendbot funds it with test XLM. Its key stays in the tab’s session storage and is sent nowhere. The transactions it signs are public on testnet.</p>
            <p>If you run the project’s own tools (<code>npm run challenge</code>, the MCP server and others), they create throwaway testnet accounts on your machine. What you send with them is between you and the testnet.</p>
          </section>
          <section id="doc-warranty" className="doc-section">
            <h2>No warranty</h2>
            <p>The code and this site are provided “as is”, without warranty of any kind, under the <External href={`${REPO}/blob/main/LICENSE`}>MIT License</External>. Testnets reset, RPC endpoints go down and data can be wrong or late. The authors are not liable for any loss.</p>
          </section>
          <section id="doc-services" className="doc-section">
            <h2>Other services</h2>
            <p>Your browser reads public endpoints run by others: Stellar testnet RPC (<code>{new URL(RPC).host}</code>) and Horizon (<code>{new URL(HORIZON).host}</code>), the public RPC of each spoke chain ({SPOKES.map(s => s.label).join(', ')}){FRIENDBOT && <>, and for Sign and send, friendbot (<code>{new URL(FRIENDBOT).host}</code>)</>}. Explorer links lead to <code>{new URL(stellar.explorer).host}</code> and each chain’s explorer. Their own terms and privacy policies apply. The site’s Content-Security-Policy lets it reach only these endpoints, and run only its own scripts.</p>
          </section>
          <section id="doc-privacy" className="doc-section">
            <h2>Privacy</h2>
            <p>No accounts, cookies, analytics or tracking. The site stores nothing about you; Sign and send keeps its throwaway key in the tab’s session storage, which the browser clears with the tab. The endpoints above see your IP address, as any website does. When the page is served by the Orrery console, it also reads the console’s <code>/api</code>.</p>
          </section>
          <section id="doc-contact" className="doc-section">
            <h2>Changes, contact</h2>
            <p>These terms change with the code; their history is in the repository. Questions and reports: <External href={`${REPO}/issues`}>GitHub issues</External>.</p>
            <p>Fonts, icons and libraries are listed with their licenses in <a className="inline" href="third-party-notices.txt">third-party notices</a>.</p>
          </section>
        </article>
      </div>
    </main>
  )
}

const jump = (id: string) => (event: MouseEvent) => {
  event.preventDefault()
  document.getElementById(`doc-${id}`)?.scrollIntoView({ block: 'start' })
}

export function NotFound() {
  return (
    <main id="main" className="page missing" tabIndex={-1}>
      <h1>404</h1>
      <p>Nothing orbits here.</p>
      <a className="glass-button lm-rim" href="#/">Back to the overview</a>
    </main>
  )
}
