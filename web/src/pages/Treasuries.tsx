// Every treasury this browser knows, and the examples.

import { Plus } from 'lucide-react'
import { PageHead } from '../components/Shell.tsx'
import { TreasuryFolder } from '../components/TreasuryFolder.tsx'
import { EXAMPLES } from '../data/config.ts'
import { useMine } from '../data/mine.ts'

export function Treasuries() {
  const mine = useMine()
  return (
    <main id="main" className="page treasuries" tabIndex={-1}>
      <PageHead title="Treasuries">
        {mine.length > 0 && <a className="glass-button lm-rim head-action" href="#/new"><Plus size={17} aria-hidden="true" />Open one</a>}
      </PageHead>
      <section aria-labelledby="yours-title">
        <h2 id="yours-title" className="shelf">Yours, and ones you were sent</h2>
        <div className="folders">
          {mine.map((id, i) => <TreasuryFolder key={id} id={id} order={i} />)}
          {!mine.length && <a className="folder-new" href="#/new"><Plus aria-hidden="true" /><b>Open your first</b><small>Free, on testnet. No sign-up.</small></a>}
        </div>
      </section>
      <section aria-labelledby="examples-title">
        <h2 id="examples-title" className="shelf">Examples, live on testnet</h2>
        <div className="folders">{EXAMPLES.map((id, i) => <TreasuryFolder key={id} id={id} order={i + mine.length} />)}</div>
      </section>
    </main>
  )
}
