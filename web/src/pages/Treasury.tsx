// One treasury: its sections, and the windows that act on it.

import { useEffect, useState } from 'react'
import { CalendarPlus, Coins, Share2 } from 'lucide-react'
import { Icon3D } from '../components/Icon3D.tsx'
import { PlanWindow } from '../components/PlanWindow.tsx'
import { PutIn } from '../components/PutIn.tsx'
import { ShareWindow } from '../components/ShareWindow.tsx'
import { PageHead, sectionName } from '../components/Shell.tsx'
import { EXAMPLES } from '../data/config.ts'
import { KINDS } from '../data/kinds.ts'
import { remember } from '../data/mine.ts'
import { queryOf, treasuryHref, type Place } from '../data/route.ts'
import { useVisit } from '../data/visit.ts'
import { Activity } from './treasury/Activity.tsx'
import { Networks } from './treasury/Networks.tsx'
import { Overview } from './treasury/Overview.tsx'
import { Payouts } from './treasury/Payouts.tsx'
import { People } from './treasury/People.tsx'
import '../lumen/styles/activity.css'
import '../styles/treasury.css'
import '../styles/pot.css'

export type Act = 'put' | 'plan' | 'share' | 'opened'

export function Treasury({ place, reduced }: { place: Place; reduced: boolean }) {
  const { id, section } = place
  const { state, card, missing, role } = useVisit()
  // `?opened` is where opening a treasury ends, with the link to share; `?put=network` where a wallet's own browser starts.
  const [asked] = useState(() => queryOf(window.location.hash))
  const [act, setAct] = useState<Act | undefined>(() => (asked.has('opened') ? 'opened' : asked.has('put') ? 'put' : undefined))
  const found = !!state
  useEffect(() => {
    if (found && !EXAMPLES.includes(id)) remember(id)
  }, [found, id])
  const close = () => {
    if (asked.size) window.history.replaceState(null, '', treasuryHref(id, section))
    setAct(undefined)
  }

  if (missing) {
    return (
      <main id="main" className="page treasury nothing" tabIndex={-1}>
        <Icon3D name="magnet" size={120} />
        <h1>No treasury here</h1>
        <p>The address may be cut short, or belong to something else.</p>
        <a className="glass-button lm-rim" href="#/app">All treasuries</a>
      </main>
    )
  }

  const actions = (
    <>
      <button type="button" className="glass-button lm-rim head-action" onClick={() => setAct('share')}><Share2 size={17} aria-hidden="true" />Share</button>
      {role === 'owner' && section === 'payouts' && <button type="button" className="glass-button lm-rim head-action" onClick={() => setAct('plan')}><CalendarPlus size={17} aria-hidden="true" />Plan a payout</button>}
      {section === 'people' && <button type="button" className="glass-button lm-rim head-action" onClick={() => setAct('put')}><Coins size={17} aria-hidden="true" />Put money in</button>}
    </>
  )

  return (
    <main id="main" className="page treasury" tabIndex={-1}>
      {section === 'overview' ? (
        <header className="pot-head">
          <Icon3D name={KINDS[card?.kind ?? 'cash'].icon} size={74} />
          <div><h1>{card?.name ?? '…'}</h1>{card?.about && <p>{card.about}</p>}</div>
          <div className="app-actions">{actions}</div>
        </header>
      ) : <PageHead title={sectionName(section)}>{actions}</PageHead>}

      {section === 'overview' && <Overview onAct={setAct} />}
      {section === 'payouts' && <Payouts onAct={setAct} />}
      {section === 'activity' && <Activity />}
      {section === 'people' && <People />}
      {section === 'networks' && <Networks place={place} reduced={reduced} />}

      {act === 'put' && <PutIn from={asked.get('put') === 'network' ? 'network' : undefined} onClose={close} />}
      {act === 'plan' && <PlanWindow onClose={close} />}
      {(act === 'share' || act === 'opened') && <ShareWindow onClose={close} opened={act === 'opened'} />}
    </main>
  )
}
