import { lazy, StrictMode, Suspense, useEffect, useRef, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import './lumen/styles/tokens.css'
import './lumen/styles/backdrop.css'
import './lumen/styles/glass.css'
import './styles/base.css'
import './styles/shell.css'
import './styles/ui.css'
import { Backdrop } from './lumen/components/Backdrop.tsx'
import { AppShell, Footer, PayHeader, SiteHeader, sectionName, useRoute } from './components/Shell.tsx'
import { Guard } from './components/Guard.tsx'
import { PageScrollbar } from './components/Scrollbar.tsx'
import { HUB } from './data/config.ts'
import { placeOf, queryOf } from './data/route.ts'
import { TreasuryId, useTreasury } from './data/store.ts'
import { Home } from './pages/Home.tsx'

const load = {
  treasury: () => import('./pages/Treasury.tsx'),
  treasuries: () => import('./pages/Treasuries.tsx'),
  open: () => import('./pages/Open.tsx'),
  challenge: () => import('./pages/Challenge.tsx'),
  docs: () => import('./pages/Docs.tsx'),
  terms: () => import('./pages/Terms.tsx'),
  pay: () => import('./pages/Pay.tsx'),
}
const Treasury = lazy(() => load.treasury().then(m => ({ default: m.Treasury })))
const Treasuries = lazy(() => load.treasuries().then(m => ({ default: m.Treasuries })))
const Open = lazy(() => load.open().then(m => ({ default: m.Open })))
const Challenge = lazy(() => load.challenge().then(m => ({ default: m.Challenge })))
const Docs = lazy(() => load.docs().then(m => ({ default: m.Docs })))
const Terms = lazy(() => load.terms().then(m => ({ default: m.Terms })))
const Pay = lazy(() => load.pay().then(m => ({ default: m.Pay })))
const NotFound = lazy(() => load.terms().then(m => ({ default: m.NotFound })))

const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
function onMotion(change: () => void) {
  motion.addEventListener('change', change)
  return () => motion.removeEventListener('change', change)
}
const useReducedMotion = () => useSyncExternalStore(onMotion, () => motion.matches)

const TITLES: Record<string, string> = { app: 'Treasuries', new: 'Open a treasury', challenge: 'Challenge', docs: 'Docs', terms: 'Terms', pay: 'Pay' }
/** Pages with the app's rail around them. */
const IN_APP = ['app', 'new', 'challenge']

/** The tab says which treasury it shows. */
function TreasuryTitle({ section }: { section: string }) {
  const { card } = useTreasury()
  const name = card?.name ?? 'Treasury'
  useEffect(() => { document.title = `${section === 'Overview' ? name : `${section} · ${name}`} · Orrery` }, [name, section])
  return null
}

function App() {
  const route = useRoute()
  const reduced = useReducedMotion()
  const page = route[0] ?? ''
  const place = placeOf(route, HUB.contractId)
  const known = page === '' || page in TITLES || place !== undefined

  useEffect(() => {
    if (!place) document.title = page && known ? `${TITLES[page]} · Orrery` : known ? 'Orrery · The group’s money, in plain sight' : 'Not found · Orrery'
  }, [page, known, place])

  // A network's window opens over its section, so it is not a new place.
  const where = place ? [place.id, place.section, place.section === 'networks' ? place.tab : ''].join('/') : page === 'docs' ? `docs/${route[1] ?? ''}` : page
  // A new page starts at the top, and focus moves to it so screen readers
  // announce it. The first load keeps the browser's own starting point.
  const first = useRef(true)
  useEffect(() => {
    window.scrollTo(0, 0)
    if (first.current) { first.current = false; return }
    document.getElementById('main')?.focus({ preventScroll: true })
  }, [where])

  // Fetch the other pages once the first one is idle, so navigation is instant.
  useEffect(() => {
    const warm = () => Object.values(load).forEach(get => void get())
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warm, { timeout: 3000 })
      return () => window.cancelIdleCallback(id)
    }
    const id = setTimeout(warm, 1500)
    return () => clearTimeout(id)
  }, [])

  // A payment link with an invoice in it is a customer's checkout; without one, someone is making the link.
  const asked = queryOf(window.location.hash)
  const invoice = page === 'pay' && asked.has('amount') && asked.has('ref')
  const view = place ? <Treasury key={place.id} place={place} reduced={reduced} />
    : page === '' ? <Home reduced={reduced} />
    : page === 'app' ? <Treasuries />
    : page === 'new' ? <Open />
    : page === 'challenge' ? <Challenge />
    : page === 'docs' ? <Docs section={route[1]} />
    : page === 'terms' ? <Terms />
    : page === 'pay' ? <Pay />
    : <NotFound />
  const body = (
    <Suspense fallback={<main id="main" className="page" tabIndex={-1} />}>
      <Guard key={where}>{view}</Guard>
    </Suspense>
  )
  const inApp = !!place || IN_APP.includes(page) || (page === 'pay' && !invoice)

  return (
    <TreasuryId.Provider value={place?.id ?? HUB.contractId}>
    <div className={`lumen page-${place ? 'treasury' : known ? page || 'home' : 'missing'}`} data-motion={reduced ? 'off' : 'on'}>
      <button type="button" className="skip-link" onClick={() => {
        const target = document.getElementById('main')
        target?.focus()
        target?.scrollIntoView()
      }}>Skip to content</button>
      <Backdrop sky="grid" />
      {place && <TreasuryTitle section={sectionName(place.section)} />}
      {inApp
        ? <AppShell page={page} place={place}>{body}<Footer app /></AppShell>
        : <>{invoice ? <PayHeader /> : <SiteHeader page={page} />}{body}<Footer app={invoice} /></>}
      <PageScrollbar />
    </div>
    </TreasuryId.Provider>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
