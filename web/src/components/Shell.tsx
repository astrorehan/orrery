// The frames around a page. The site (landing, docs, terms) has a light header
// with one way into the app. The app has a rail: the treasury that is open and
// its sections, or the way to all of them, and who the visitor is. A
// customer's invoice has neither, only the mark.

import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { ArrowRight, BookOpen, Bot, ChevronsUpDown, CodeXml, FolderOpen, HandCoins, History, LayoutDashboard, Orbit, Plus, Swords, UserRound, UsersRound, type LucideIcon } from 'lucide-react'
import { DATA_MODE, HUB, REPO } from '../data/config.ts'
import { clockUtc, short } from '../data/format.ts'
import { KINDS } from '../data/kinds.ts'
import { routeOf, treasuryHref, type Place, type SectionId } from '../data/route.ts'
import { useFreshReading, type Reading } from '../data/store.ts'
import { useVisit } from '../data/visit.ts'
import { AccountWindow } from './AccountWindow.tsx'
import { LetMeInAlarm } from './LetMeIn.tsx'
import { Avatar } from './Avatar.tsx'
import { Icon3D, iconImage } from './Icon3D.tsx'
import '../styles/app.css'

export function Mark() {
  return <img className="brand-mark" {...iconImage('logo', 34)} width={34} height={34} alt="" aria-hidden="true" draggable={false} />
}

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  window.addEventListener('pageshow', onChange) // Back from the docs' address, the page may be a kept one.
  return () => {
    window.removeEventListener('hashchange', onChange)
    window.removeEventListener('pageshow', onChange)
  }
}

export function useRoute(): string[] {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  return routeOf(window.location.hostname, hash)
}

const SECTIONS: { id: SectionId; name: string; icon: LucideIcon }[] = [
  { id: 'overview', name: 'Overview', icon: LayoutDashboard },
  { id: 'payouts', name: 'Payouts', icon: HandCoins },
  { id: 'activity', name: 'Activity', icon: History },
  { id: 'people', name: 'People', icon: UsersRound },
  { id: 'networks', name: 'Networks', icon: Orbit },
]
export const sectionName = (id: SectionId) => SECTIONS.find(s => s.id === id)?.name ?? ''

/** The rail outside any one treasury. */
const PAGES: { id: string; href: string; name: string; icon: LucideIcon }[] = [
  { id: 'app', href: '#/app', name: 'Treasuries', icon: FolderOpen },
  { id: 'new', href: '#/new', name: 'Open one', icon: Plus },
  { id: 'split', href: '#/split', name: 'Split a bill', icon: UsersRound },
  { id: 'agents', href: '#/agents', name: 'Agents', icon: Bot },
  { id: 'challenge', href: '#/challenge', name: 'Challenge', icon: Swords },
]

function Live() {
  const { state, readAt, error, source } = useVisit()
  const fresh = useFreshReading(readAt) && !error
  const status = !state ? (error ? 'offline' : 'loading') : fresh ? 'live' : 'offline'
  const label = status === 'live' ? 'Live' : status === 'loading' ? 'Connecting' : 'Offline'
  const detail = state
    ? `Stellar testnet, ledger time ${clockUtc(Number(state.now))}. ${source === 'console' ? 'Served by the Orrery console.' : 'Read straight from testnet.'}`
    : error ?? 'Reading Stellar testnet'
  return (
    <span className="live" data-state={status} title={detail} role="img" aria-label={`${label}: ${detail}`}>
      <i /><span>{label}<small>Testnet</small></span>
    </span>
  )
}

export function SiteHeader({ page }: { page: string }) {
  return (
    <header className="site-header">
      <a className="site-brand" href="#/" aria-label="Orrery, home"><Mark /><span>Orrery</span></a>
      <nav aria-label="Site">
        <a href="#/docs" aria-label="Docs" aria-current={page === 'docs' ? 'page' : undefined}><BookOpen size={17} aria-hidden="true" /><span>Docs</span></a>
        <a href={REPO} target="_blank" rel="noreferrer" aria-label="GitHub"><CodeXml size={18} aria-hidden="true" /><span>GitHub</span></a>
        <a className="open-app" href="#/app">Open app<ArrowRight size={16} aria-hidden="true" /></a>
      </nav>
    </header>
  )
}

/** Who the visitor is here, and the way to their account. */
function You({ inside }: { inside: boolean }) {
  const { me, role } = useVisit()
  const [open, setOpen] = useState(false)
  const what = inside ? { owner: 'Owner', guardian: 'Guardian', guest: 'Guest' }[role] : 'Your account'
  return (
    <>
      <button type="button" className="you" data-role={inside ? role : undefined} onClick={() => setOpen(true)} title={me ? `Your account, ${me}` : 'Your account'}>
        {me ? <Avatar seed={me} size={30} /> : <span className="you-none"><UserRound size={17} aria-hidden="true" /></span>}
        <span>You<small>{me && !inside ? short(me, 4, 4) : what}</small></span>
      </button>
      {open && <AccountWindow onClose={() => setOpen(false)} />}
    </>
  )
}

/** The treasury the rail is about; choosing another goes to the list. */
function Switcher() {
  const { card, missing } = useVisit()
  return (
    <a className="switcher" href="#/app" title="All treasuries">
      <Icon3D name={KINDS[card?.kind ?? 'cash'].icon} size={34} />
      <span><b>{card?.name ?? (missing ? 'Not found' : '…')}</b><small>{card ? KINDS[card.kind].name : 'Treasury'}</small></span>
      <ChevronsUpDown size={16} aria-hidden="true" />
    </a>
  )
}

/** Start data and page code together on a direct link. The other sections
 *  show past payments, activity, or the history behind the graph. */
function readingFor(place?: Place): Reading {
  if (!place || (place.section === 'people' && place.id !== HUB.contractId)) return 'state'
  if (place.section === 'networks') {
    if (place.tab === 'balances') return 'balances'
    if (place.pocket) return 'all'
  }
  return 'history'
}

export function AppShell({ page, place, children }: { page: string; place?: Place; children: ReactNode }) {
  const { state, card, role } = useVisit(readingFor(place))
  // Only a treasury that uses more than Stellar has networks to show, and only its owner can add the first.
  const sections = SECTIONS.filter(s => s.id !== 'networks' || (state ? state.pockets.length > 1 || (role === 'owner' && !card?.shares) : place?.id === HUB.contractId) || place?.section === 'networks')
  const items = place
    ? sections.map(s => ({ id: s.id as string, href: treasuryHref(place.id, s.id), name: s.name, icon: s.icon, current: s.id === place.section }))
    : PAGES.map(p => ({ ...p, current: p.id === page }))
  return (
    <div className="app">
      <header className="app-rail">
        <a className="site-brand" href="#/" aria-label="Orrery, home" title="Home"><Mark /><span>Orrery</span></a>
        {place && <Switcher />}
        <nav aria-label={place ? 'This treasury' : 'App'} className="app-nav"
          style={{ '--tabs': items.length, '--current': items.findIndex(item => item.current) } as React.CSSProperties}>
          {items.map(({ id, href, name, icon: Icon, current }) => (
            <a key={id} href={href} aria-label={name} title={name} aria-current={current ? 'page' : undefined}>
              <Icon size={20} aria-hidden="true" /><span>{name}</span>
            </a>
          ))}
        </nav>
        <div className="app-foot">
          <a href="#/docs" aria-label="Docs" title="Docs"><BookOpen size={19} aria-hidden="true" /><span>Docs</span></a>
          <Live />
          <You inside={!!place} />
        </div>
      </header>
      <div className="app-body"><LetMeInAlarm />{children}</div>
    </div>
  )
}

/** The head of an app page: its name, and what can be done here. */
export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return <header className="app-head"><h1>{title}</h1>{children && <div className="app-actions">{children}</div>}</header>
}

export function PayHeader() {
  return <header className="site-header pay-header"><span className="site-brand"><Mark /><span>Orrery</span></span></header>
}

function ConsoleLink() {
  const { source } = useVisit()
  return source === 'console' ? <a href="plain">Plain console</a> : null
}

export function Footer({ app }: { app?: boolean }) {
  if (app) {
    return (
      <footer className="footer app-footer">
        <small>Stellar testnet only.</small>
        <nav aria-label="More">
          <a href="#/terms">Terms</a>
          <a href="privacy.html">Privacy</a>
          <a href={REPO} target="_blank" rel="noreferrer">GitHub</a>
          {DATA_MODE !== 'chain' && <ConsoleLink />}
        </nav>
      </footer>
    )
  }
  return (
    <footer className="footer">
      <a className="site-brand" href="#/" aria-label="Orrery, home"><Mark /><span>Orrery</span></a>
      <nav aria-label="More">
        <a href="#/app">Treasuries</a>
        <a href="#/new">Open one</a>
        <a href="#/agents">Agents at work</a>
        <a href="#/challenge">Challenge</a>
        <a href="#/docs">Docs</a>
        <a href="#/terms">Terms</a>
        <a href="privacy.html">Privacy</a>
        <a href={REPO} target="_blank" rel="noreferrer">GitHub</a>
      </nav>
      <small>Stellar testnet only. MIT licensed.</small>
    </footer>
  )
}
