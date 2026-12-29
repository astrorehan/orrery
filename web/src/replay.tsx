// The self-contained review copy uses the same three screens as the site.
// Only a visitor following a link can leave the recording.
import { useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/base.css'
import './lumen/styles/tokens.css'
import './lumen/styles/glass.css'
import './styles/shell.css'
import './styles/ui.css'
import './styles/motion.css'
import { Backdrop } from './lumen/components/Backdrop.tsx'
import { SiteHeader, useRoute } from './components/Shell.tsx'
import { PageScrollbar } from './components/Scrollbar.tsx'
import { Agents } from './pages/Agents.tsx'

function Replay() {
  const [, step] = useRoute()
  useLayoutEffect(() => {
    // Keep the proof links usable from file:// without loading any of
    // the live application or its account controls into this document.
    for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href^="#/"]:not([href^="#/agents/"])')) {
      a.href = 'https://useorrery.xyz/' + a.hash
      a.target = '_blank'
      a.rel = 'noreferrer'
    }
    window.scrollTo(0, 0)
    document.getElementById('main')?.focus({ preventScroll: true })
  }, [step])
  return (
    <div className="lumen page-agents" data-motion="off">
      <Backdrop sky="grid" />
      <SiteHeader page="agents" />
      <Agents step={step} />
      <PageScrollbar />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Replay />)
