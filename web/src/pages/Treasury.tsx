// One treasury: its sections, and the windows that act on it.

import { useEffect, useState } from 'react'
import { CalendarPlus, Coins, Share2 } from 'lucide-react'
import { GetPaid } from '../components/GetPaid.tsx'
import { Icon3D } from '../components/Icon3D.tsx'
import { KeyWindow } from '../components/KeyWindow.tsx'
import { PlanWindow } from '../components/PlanWindow.tsx'
import { PutIn } from '../components/PutIn.tsx'
import { PayoutWindow } from '../components/Receipt.tsx'
import { ShareWindow } from '../components/ShareWindow.tsx'
import { PageHead, sectionName } from '../components/Shell.tsx'
import { collection } from '../data/bill.ts'
import { HISTORY, HUB, isExample, PAID_BILL } from '../data/config.ts'
import { holds, useAccounts } from '../data/account.ts'
import { NAME_MAX } from '../data/desk.ts'
import { toPlan } from '../data/draft.ts'
import { LACK, lackOf } from '../data/guard.ts'
import { isKey, type Key } from '../data/keys.ts'
import { KINDS } from '../data/kinds.ts'
import { remember } from '../data/mine.ts'
import { newest } from '../data/payouts.ts'
import { isSpeaker, queryOf, treasuryHref, type Place } from '../data/route.ts'
import { useVisit } from '../data/visit.ts'
import { Activity } from './treasury/Activity.tsx'
import { Networks } from './treasury/Networks.tsx'
import { Overview } from './treasury/Overview.tsx'
import { Payouts } from './treasury/Payouts.tsx'
import { People } from './treasury/People.tsx'
import '../lumen/styles/activity.css'
import '../styles/treasury.css'
import '../styles/pot.css'

/** `cover` is putting money in, starting with what the plan lacks. */
export type Act = 'put' | 'cover' | 'plan' | 'share' | 'opened' | 'get' | 'payout' | Key

/**
 * The window an address asks for: `?opened` is where opening a treasury ends,
 * with the link to share; `?put&amount=5` asks for money, `?put=network` is
 * where a wallet's own browser starts; `?get=1st place&after=12` asks somebody
 * where to pay them, by a payout after the twelfth; `?payout=13` is what became
 * of one; `?be=guardian` is an invitation to hold a key, and its answer.
 */
function actOf(asked: URLSearchParams): Act | undefined {
  const be = asked.get('be')
  return asked.has('payout') ? 'payout' : asked.has('opened') ? 'opened' : asked.has('put') ? 'put' : asked.has('get') ? 'get' : isKey(be) ? be : undefined
}

/** What a link asked each person of a treasury for. Closing the window to look around first does not change that. */
const asking = new Map<string, string>()
function noted(id: string, asked: URLSearchParams) {
  const each = asked.get('amount')
  if (each && actOf(asked) === 'put') asking.set(id, each)
  return asked
}

export function Treasury({ place, reduced }: { place: Place; reduced: boolean }) {
  const { id, section } = place
  const { state, card, events, missing, role } = useVisit()
  const { hash } = window.location
  const [seen, setSeen] = useState(hash)
  const [asked, setAsked] = useState(() => noted(id, queryOf(hash)))
  const [act, setAct] = useState<Act | undefined>(() => actOf(asked))
  const payout = asked.get('payout') ?? ''
  // A link pasted while its treasury is already open, or left with the back button.
  if (seen !== hash) {
    const next = queryOf(hash)
    setSeen(hash)
    if (next.size || asked.size) { setAsked(noted(id, next)); setAct(actOf(next)) }
  }
  const found = !!state
  const mine = useAccounts()
  /** What the owner has to do before this site approves a payout. */
  const lack = role === 'owner' && state ? lackOf(state, address => holds(mine, address)) : undefined
  useEffect(() => {
    if (found && !isExample(id)) remember(id)
  }, [found, id])
  const close = () => {
    if (asked.size) {
      window.history.replaceState(null, '', treasuryHref(id, section))
      setAsked(new URLSearchParams())
    }
    setAct(undefined)
  }

  if (missing) {
    return (
      <main id="main" className="page treasury nothing" tabIndex={-1}>
        <Icon3D name="magnet" size={120} />
        <h1>No treasury here</h1>
        <p>The address may be cut short, or belong to something else.</p>
        <a className="glass-button lm-rim" href="#/app">All treasuries</a>
        {act === 'payout' && ((id === PAID_BILL && payout === '1') || isSpeaker(id, payout)) &&
          <PayoutWindow number={payout} first={asked.has('first')} wallet={false} onClose={close} />}
      </main>
    )
  }

  const bill = collection(card, state)
  const show = (act: Act) => {
    const receipt = act === 'share' && card?.shares && state && !state.obligations.length && newest([], events) === 1n
    if (receipt || (bill && (act === 'share' || act === 'put' || act === 'cover'))) {
      window.location.hash = `${treasuryHref(id, section)}?payout=1`
    } else setAct(act)
  }
  const actions = (
    <>
      <button type="button" className="glass-button lm-rim head-action" onClick={() => show('share')}><Share2 size={17} aria-hidden="true" />Share</button>
      {/* While nothing is planned, the empty plan has the button. */}
      {role === 'owner' && section === 'payouts' && !!state?.obligations.length && <button type="button" className="glass-button lm-rim head-action" onClick={() => setAct('plan')}><CalendarPlus size={17} aria-hidden="true" />{toPlan(id)}</button>}
      {section === 'people' && <button type="button" className="glass-button lm-rim head-action" onClick={() => show('put')}><Coins size={17} aria-hidden="true" />Put money in</button>}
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

      {HISTORY.some(old => old.hub.contractId === id) && (
        <p className="frozen key-change to-do">
          <Icon3D name="comet" size={28} />
          <span><b>This is an earlier address.</b> Its money has moved to a new one. What happened here stays on the record.</span>
          <span className="sure"><a href={treasuryHref(HUB.contractId)}>Open it</a></span>
        </p>
      )}
      {lack && (
        <p className="frozen key-change to-do">
          <Icon3D name="guardian" size={28} />
          <span><b>No payouts yet.</b> {LACK[lack]}</span>
          {lack !== 'apart' ? <span className="sure"><button type="button" onClick={() => setAct('guardian')}>{lack === 'guardian' ? 'Name one' : 'Ask them'}</button></span>
            : section !== 'people' && <span className="sure"><a href={treasuryHref(id, 'people')}>People</a></span>}
        </p>
      )}
      {section === 'overview' && <Overview onAct={show} />}
      {section === 'payouts' && <Payouts onAct={show} />}
      {section === 'activity' && <Activity />}
      {section === 'people' && <People onAct={setAct} />}
      {section === 'networks' && <Networks place={place} reduced={reduced} />}

      {(act === 'put' || act === 'cover') && <PutIn from={asked.get('put') === 'network' ? 'network' : undefined} cover={act === 'cover'} ask={asking.get(id)} onClose={close} />}
      {act === 'get' && <GetPaid label={(asked.get('get') ?? '').slice(0, NAME_MAX)} after={BigInt(/^\d{1,18}$/.exec(asked.get('after') ?? '')?.[0] ?? 0)} onClose={close} />}
      {act === 'payout' && <PayoutWindow key={asked.toString()} number={payout} first={asked.has('first')} wallet={asked.get('via') === 'network'} onClose={close} />}
      {act === 'plan' && (lack ? state && <KeyWindow be="guardian" link={new URLSearchParams()} state={state} onClose={close} /> : <PlanWindow onClose={close} />)}
      {(act === 'guardian' || act === 'owner') && state && <KeyWindow key={asked.toString()} be={act} link={asked} state={state} onClose={close} />}
      {(act === 'share' || act === 'opened') && <ShareWindow onClose={close} opened={act === 'opened'} />}
    </main>
  )
}
