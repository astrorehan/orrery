import { useSyncExternalStore } from 'react'
import { BookOpen, CodeXml, Orbit, Swords, Vault } from 'lucide-react'
import { REPO } from '../data/config.ts'
import { clockUtc } from '../data/format.ts'
import { useTreasury } from '../data/store.ts'

export function Mark() {
  return (
    <svg className="brand-mark" viewBox="0 0 38 38" fill="none" aria-hidden="true">
      <ellipse cx="19" cy="19" rx="16.4" ry="7.1" transform="rotate(-24 19 19)" stroke="currentColor" strokeWidth="2.3" opacity=".55" />
      <circle cx="19" cy="19" r="6.7" fill="currentColor" />
      <circle cx="34" cy="12.3" r="3.3" fill="currentColor" opacity=".9" />
    </svg>
  )
}

export const pages = [
  { id: '', name: 'Overview', icon: Orbit, title: 'Orrery' },
  { id: 'treasury', name: 'Treasury', icon: Vault, title: 'Treasury' },
  { id: 'challenge', name: 'Challenge', icon: Swords, title: 'Challenge' },
  { id: 'docs', name: 'Docs', icon: BookOpen, title: 'Docs' },
]

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

/** `#/docs/laws` → `['docs', 'laws']`. */
export function useRoute(): string[] {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  return hash.replace(/^#\/?/, '').split(/[/?]/).filter(Boolean)
}

function Live() {
  const { state, readAt, error, source } = useTreasury()
  const fresh = state && readAt !== undefined && Date.now() - readAt < 30_000
  const status = !state ? (error ? 'offline' : 'loading') : fresh ? 'live' : 'offline'
  const label = status === 'live' ? 'Live' : status === 'loading' ? 'Connecting' : 'Offline'
  const detail = state
    ? `Stellar testnet, ledger time ${clockUtc(Number(state.now))}. ${source === 'console' ? 'Served by the Orrery console.' : 'Read straight from testnet RPC.'}`
    : error ?? 'Reading Stellar testnet'
  return (
    <a href="#/treasury" className="live lm-rim" data-state={status} title={detail} aria-label={`${label}: ${detail}`}>
      <i aria-hidden="true" /><span>{label}</span>
    </a>
  )
}

export function Header({ page }: { page: string }) {
  return (
    <header className="lm-header">
      <a className="site-brand" href="#/" aria-label="Orrery, overview">
        <Mark />
        <span>Orrery</span>
      </a>
      <nav aria-label="Pages" className="lm-nav lm-rim">
        {pages.map(({ id, name, icon: Icon }) => (
          <a key={id} href={'#/' + id} aria-current={id === page ? 'page' : undefined}>
            <Icon size={17} aria-hidden="true" />
            {name}
          </a>
        ))}
      </nav>
      <div className="lm-tools">
        <Live />
        <a href={REPO} target="_blank" rel="noreferrer" className="lm-icon-button lm-rim" aria-label="Source code on GitHub" title="Source code on GitHub">
          <CodeXml size={19} />
        </a>
      </div>
    </header>
  )
}

export function Footer() {
  const { source } = useTreasury()
  return (
    <footer className="footer">
      <a className="site-brand" href="#/" aria-label="Orrery, overview"><Mark /><span>Orrery</span></a>
      <nav aria-label="More">
        <a href="#/treasury">Treasury</a>
        <a href="#/challenge">Challenge</a>
        <a href="#/docs">Docs</a>
        <a href="#/terms">Terms</a>
        <a href={REPO} target="_blank" rel="noreferrer">GitHub</a>
        {source === 'console' && <a href="plain">Plain console</a>}
      </nav>
      <small>Stellar testnet only. Not audited. MIT licensed.</small>
    </footer>
  )
}

