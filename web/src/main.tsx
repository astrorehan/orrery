import { StrictMode, Suspense, use, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ComponentType, type RefObject } from 'react'
import { createRoot } from 'react-dom/client'
import { returnFromGoogle } from 'letmein-stellar/browser'
import './styles/base.css'
import './lumen/styles/tokens.css'
import './lumen/styles/backdrop.css'
import './lumen/styles/glass.css'
import './styles/shell.css'
import './styles/ui.css'
import './styles/motion.css'
import { Backdrop } from './lumen/components/Backdrop.tsx'
import { AppShell, Footer, PayHeader, SiteHeader, sectionName, useRoute } from './components/Shell.tsx'
import { Guard } from './components/Guard.tsx'
import { Loading } from './components/Loading.tsx'
import { PageScrollbar } from './components/Scrollbar.tsx'
import { HUB } from './data/config.ts'
import { preferredTreasury, treasuryAddress } from './data/personalAgent.ts'
import { elsewhere, placeOf, queryOf } from './data/route.ts'
import { TreasuryId, useTreasury } from './data/store.ts'
import { Home } from './pages/Home.tsx'
import { Open } from './pages/Open.tsx'
import { Treasuries } from './pages/Treasuries.tsx'

// Keep a single import per page. If a hover, focus or touch has already
// finished the import, the next render needs no loading screen.
function page<P extends object>(load: () => Promise<ComponentType<P>>) {
  let ready: ComponentType<P> | undefined
  let pending: Promise<ComponentType<P>> | undefined
  const preload = () => pending ??= load().then(component => ready = component)
  function Page(props: P) {
    const View = ready ?? use(preload())
    return <View {...props} />
  }
  return Object.assign(Page, { preload })
}

const Treasury = page(() => import('./pages/Treasury.tsx').then(m => m.Treasury))
const Split = page(() => import('./pages/Split.tsx').then(m => m.Split))
const Challenge = page(() => import('./pages/Challenge.tsx').then(m => m.Challenge))
const Agents = page(() => import('./pages/Agents.tsx').then(m => m.Agents))
const AgentDashboard = page(() => import('./pages/AgentDashboard.tsx').then(m => m.AgentDashboard))
const Docs = page(() => import('./pages/Docs.tsx').then(m => m.Docs))
const Terms = page(() => import('./pages/Terms.tsx').then(m => m.Terms))
const Pay = page(() => import('./pages/Pay.tsx').then(m => m.Pay))
const NotFound = page(() => import('./pages/Terms.tsx').then(m => m.NotFound))

const pages = new Map<string, { preload(): Promise<unknown> }>([
  ['agents', AgentDashboard], ['challenge', Challenge], ['split', Split],
  ['t', Treasury], ['treasury', Treasury], ['docs', Docs], ['terms', Terms], ['pay', Pay],
])

function warm({ target }: { target: EventTarget }) {
  const link = target instanceof Element && target.closest<HTMLElement>('a[href^="#/"], [data-to]')
  if (!link) return
  const href = link.dataset.to ?? link.getAttribute('href')!
  const route = href.slice(2).split(/[/?]/, 1)[0]
  const targetPage = href.startsWith('#/agents/') ? Agents : pages.get(route)
  void targetPage?.preload().catch(() => {}) // Guard handles an error on navigation.
}

const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
function onMotion(change: () => void) {
  motion.addEventListener('change', change)
  return () => motion.removeEventListener('change', change)
}
const useReducedMotion = () => useSyncExternalStore(onMotion, () => motion.matches)

const TITLES: Record<string, string> = { app: 'Treasuries', new: 'Open a treasury', split: 'Split a bill', agents: 'Agents at work', challenge: 'Challenge', docs: 'Docs', terms: 'Terms', pay: 'Pay' }
/** Pages with the app's rail around them. */
const IN_APP = ['app', 'new', 'split', 'challenge']

/** The tab says which treasury it shows. */
function TreasuryTitle({ section }: { section: string }) {
  const { card } = useTreasury()
  const name = card?.name ?? 'Treasury'
  useEffect(() => { document.title = `${section === 'Overview' ? name : `${section} · ${name}`} · Orrery` }, [name, section])
  return null
}

// Only move focus when the destination is on screen. A slow import can replace
// the loading screen (and its focus) long after the hash has changed.
function PagePosition({ where, previous }: { where: string; previous: RefObject<string> }) {
  useLayoutEffect(() => {
    if (previous.current === where) return
    previous.current = where
    window.scrollTo(0, 0)
    if (!document.querySelector('dialog[open]')) document.getElementById('main')?.focus({ preventScroll: true })
  }, [where, previous])
  return null
}

/** On the site's other address: go there, and leave nothing here to go back to. */
function Away({ to }: { to: string }) {
  useEffect(() => window.location.replace(to), [to])
  return <main id="main" className="page opening" tabIndex={-1}><Loading>Loading…</Loading></main>
}

function App() {
  const route = useRoute()
  const reduced = useReducedMotion()
  const page = route[0] ?? ''
  const place = placeOf(route, HUB.contractId)
  const dashboard = page === 'agents' && !route[1]
  const asked = queryOf(window.location.hash)
  const agentId = dashboard && (asked.has('treasury')
    ? treasuryAddress(asked.get('treasury')!) : preferredTreasury(HUB.contractId))
  const known = page === '' || page in TITLES || place !== undefined

  useEffect(() => {
    if (!place) document.title = page && known ? `${TITLES[page]} · Orrery` : known ? 'Orrery · Your treasury. Your payment agent.' : 'Not found · Orrery'
  }, [page, known, place])

  // Keep the navigation in place across chapters and tabs. A window over a
  // network is still the same tab, so opening it preserves the scroll position.
  const screen = place ? `${place.id}/${place.section}` : dashboard ? `agents/${agentId}` : page
  const where = place?.section === 'networks' ? `${screen}/${place.tab}`
    : page === 'docs' || page === 'challenge' || (page === 'agents' && !dashboard) ? `${page}/${route[1] ?? ''}` : screen
  const previous = useRef(where)

  // A payment link with an invoice in it is a customer's checkout; without one, someone is making the link.
  const invoice = page === 'pay' && asked.has('amount') && asked.has('ref')
  const away = elsewhere(window.location.hostname, window.location.hash)
  const view = away ? <Away to={away} />
    : place ? <Treasury key={place.id} place={place} reduced={reduced} />
    : page === '' ? <Home reduced={reduced} />
    : page === 'app' ? <Treasuries />
    : page === 'new' ? <Open />
    : page === 'split' ? <Split />
    : dashboard ? <AgentDashboard invalid={!agentId} />
    : page === 'agents' ? <Agents step={route[1]} />
    : page === 'challenge' ? <Challenge />
    : page === 'docs' ? <Docs section={route[1]} />
    : page === 'terms' ? <Terms />
    : page === 'pay' ? <Pay />
    : <NotFound />
  const inApp = !!place || IN_APP.includes(page) || (page === 'pay' && !invoice) || dashboard
  const body = (
    <Suspense fallback={<main id="main" className="page opening" tabIndex={-1}><Loading>Loading…</Loading></main>}>
      <Guard key={screen}>{view}</Guard>
      <PagePosition where={where} previous={previous} />
      <Footer app={inApp || invoice} />
    </Suspense>
  )

  return (
    <TreasuryId.Provider value={place?.id ?? (agentId || HUB.contractId)}>
    <div className={`lumen page-${place ? 'treasury' : known ? page || 'home' : 'missing'}`} data-motion={reduced ? 'off' : 'on'}
      onPointerOver={warm} onFocus={warm} onPointerDown={warm}>
      <button type="button" className="skip-link" onClick={() => {
        const target = document.getElementById('main')
        target?.focus()
        target?.scrollIntoView()
      }}>Skip to content</button>
      <Backdrop sky="grid" />
      {place && <TreasuryTitle section={sectionName(place.section)} />}
      {inApp
        ? <AppShell page={page} place={place}>{body}</AppShell>
        : <>{invoice ? <PayHeader /> : <SiteHeader page={page} />}{body}</>}
      <PageScrollbar />
    </div>
    </TreasuryId.Provider>
  )
}

// In the small window that comes back from Google, the login goes to the page that asked, and nothing is drawn.
if (!returnFromGoogle()) createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
