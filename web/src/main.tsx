import { lazy, StrictMode, Suspense, useEffect, useRef, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import './lumen/styles/tokens.css'
import './lumen/styles/backdrop.css'
import './lumen/styles/glass.css'
import './styles/base.css'
import './styles/shell.css'
import './styles/ui.css'
import { Backdrop } from './lumen/components/Backdrop.tsx'
import { Footer, Header, useRoute } from './components/Shell.tsx'
import { PageScrollbar } from './components/Scrollbar.tsx'
import { Home } from './pages/Home.tsx'

const load = {
  treasury: () => import('./pages/Treasury.tsx'),
  challenge: () => import('./pages/Challenge.tsx'),
  docs: () => import('./pages/Docs.tsx'),
  terms: () => import('./pages/Terms.tsx'),
  pay: () => import('./pages/Pay.tsx'),
}
const Treasury = lazy(() => load.treasury().then(m => ({ default: m.Treasury })))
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

const titles: Record<string, string> = { treasury: 'Treasury', challenge: 'Challenge', docs: 'Docs', terms: 'Terms', pay: 'Pay' }

function App() {
  const route = useRoute()
  const reduced = useReducedMotion()
  const page = route[0] ?? ''
  const known = page === '' || page in titles

  useEffect(() => {
    document.title = known && page ? `${titles[page]} · Orrery` : known ? 'Orrery · Anyone can move it. No one can take it.' : 'Not found · Orrery'
  }, [page, known])

  // A new page starts at the top, and focus moves to it so screen readers
  // announce it. The first load keeps the browser's own starting point.
  const first = useRef(true)
  useEffect(() => {
    window.scrollTo(0, 0)
    if (first.current) { first.current = false; return }
    document.getElementById('main')?.focus({ preventScroll: true })
  }, [page])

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

  const view = page === '' ? <Home reduced={reduced} />
    : page === 'treasury' ? <Treasury reduced={reduced} />
    : page === 'challenge' ? <Challenge />
    : page === 'docs' ? <Docs section={route[1]} />
    : page === 'terms' ? <Terms />
    : page === 'pay' ? <Pay />
    : <NotFound />

  return (
    <div className={`lumen page-${known ? page || 'home' : 'missing'}`} data-motion={reduced ? 'off' : 'on'}>
      <button type="button" className="skip-link" onClick={() => {
        const target = document.getElementById('main')
        target?.focus()
        target?.scrollIntoView()
      }}>Skip to content</button>
      <Backdrop sky="grid" />
      <Header page={page} />
      <Suspense fallback={<main id="main" className="page" tabIndex={-1} />}>
        {view}
      </Suspense>
      <Footer />
      <PageScrollbar />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
