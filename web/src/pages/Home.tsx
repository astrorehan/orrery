// The landing page: what a group's treasury is for, who may do what in it, and
// what keeps it honest. The numbers are read from testnet as the page opens.

import { useCallback, type CSSProperties } from 'react'
import { ArrowRight, KeyRound, Route, UsersRound, Zap } from 'lucide-react'
import { SlideButton } from '../lumen/components/Glass.tsx'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { Avatar } from '../components/Avatar.tsx'
import { Arrow, Side } from '../components/Flow.tsx'
import { Icon3D } from '../components/Icon3D.tsx'
import { Laws } from '../components/Laws.tsx'
import { Orrery } from '../components/Orrery.tsx'
import { Pot } from '../components/Pot.tsx'
import { Medal, TreasuryFolder } from '../components/TreasuryFolder.tsx'
import { World } from '../components/World.tsx'
import { EXAMPLES, HUB, SPOKES, chainLabel, stellarAccount } from '../data/config.ts'
import { duration, short, usdc, when } from '../data/format.ts'
import { landings, lastMove, refusals } from '../data/history.ts'
import { KIND_IDS } from '../data/kinds.ts'
import { counted, standing } from '../data/model.ts'
import { planOf } from '../data/payouts.ts'
import { treasuryHref } from '../data/route.ts'
import { useGlance, useTreasury } from '../data/store.ts'
import '../styles/pot.css'
import '../styles/home.css'

const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
const inWords = (n: number) => NUMBERS[n] ?? String(n)
const go = (hash: string) => { window.location.hash = hash }
/** One example for each use, in the order the uses are listed: pool, prizes, cash. */
const [PRIZES, POOL, CASH] = EXAMPLES
const SHOWN = KIND_IDS.map(kind => ({ kind, id: { pool: POOL, prizes: PRIZES, cash: CASH }[kind] ?? HUB.contractId }))

export function Home({ reduced }: { reduced: boolean }) {
  // On a phone the folders are a row to swipe: it starts at the middle one, with the others in sight.
  const middle = useCallback((row: HTMLDivElement | null) => { row?.scrollTo({ left: (row.scrollWidth - row.clientWidth) / 2, behavior: 'instant' }) }, [])
  return (
    <main id="main" className="home" tabIndex={-1}>
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <h1 id="hero-title"><span>The group’s money,</span> <span>in plain sight.</span></h1>
          <p className="hero-lead">Collect USDC for prizes, a team or a club. Everyone sees what is in the pot and who gets paid. Only the owner can send money out.</p>
          <div className="hero-actions">
            <SlideButton onActivate={() => go('#/new')}>Open a treasury</SlideButton>
            <a className="glass-button lm-rim" href={treasuryHref(PRIZES)}>See a live one</a>
          </div>
        </div>
        <div className="hero-uses">
          <p className="hero-live"><i className="pulse" aria-hidden="true" />Three examples, live on testnet</p>
          <div className="hero-folders" ref={middle}>
            {SHOWN.map(({ kind, id }, i) => <TreasuryFolder key={kind} id={id} use={kind} order={i} />)}
          </div>
        </div>
      </section>

      <div className="daylight">
        <Roles />
      </div>

      <Engine reduced={reduced} />

      <section className="finale" aria-labelledby="finale-title">
        <span className="horizon" aria-hidden="true" />
        <span className="finale-worlds" aria-hidden="true">{SPOKES.map((s, i) => <span key={s.name} style={{ '--i': i - (SPOKES.length - 1) / 2 } as CSSProperties}><World info={s} /></span>)}</span>
        <h2 id="finale-title">Open one for your group.</h2>
        <p>Free on testnet. No sign-up.</p>
        <div className="hero-actions">
          <SlideButton onActivate={() => go('#/new')}>Open a treasury</SlideButton>
          <a className="glass-button lm-rim" href="#/challenge">Try to steal from it</a>
        </div>
        <p className="home-coda">
          <span>On Stellar</span>
          <a className="mono" href={stellarAccount(HUB.contractId)} target="_blank" rel="noreferrer" title={HUB.contractId}>{short(HUB.contractId, 6, 6)}</a>
          <CopyButton value={HUB.contractId} name="contract address" />
        </p>
      </section>
    </main>
  )
}

/** Who may do what, on a treasury that is really there. */
function Roles() {
  const { page } = useGlance(PRIZES)
  return (
    <section className="home-section who-does" aria-labelledby="roles-title">
      <h2 id="roles-title" className="day-title"><span>Anyone puts in.</span> <span>Only the owner pays out.</span></h2>
      <div className="flow">
        <Side as="h3" title="Put in" who="Anyone" icon={<UsersRound size={14} aria-hidden="true" />} art={<Icon3D name="people" size={150} className="side-art" />}>
          <ul className="givers">
            {page ? page.givers.slice(0, 3).map(g => (
              <li key={g.who.address}><Avatar name={g.name} seed={g.who.address} size={42} on={g.who} /><b>{g.name || short(g.who.address, 4, 4)}</b><span className="num">{usdc(g.total)}</span></li>
            )) : <Reading />}
          </ul>
        </Side>
        <Arrow />
        <Pot as="h3" plan={page && planOf(page.state)} goal={page?.card.goal} givers={page?.givers} others={page?.others} />
        <Arrow locked />
        <Side as="h3" title="Payouts" who="Only the owner" icon={<KeyRound size={14} aria-hidden="true" />} art={<Icon3D name="trophy" size={150} className="side-art" />}>
          <ul className="givers">
            {page ? planOf(page.state).lines.sort((a, b) => (a.o.amount < b.o.amount ? 1 : -1)).slice(0, 3).map(({ o }, i) => (
              <li key={String(o.id)}>
                <Medal place={i + 1} />
                <b>{page.labels[String(o.id)] || `Payout ${o.id}`}<small>{when(Number(o.due))}{o.payee.tag === 'Cctp' && `, on ${chainLabel(o.payee.domain).replace(/ Sepolia$/, '')}`}</small></b>
                <span className="num">{usdc(o.amount)}</span>
              </li>
            )) : <Reading />}
          </ul>
        </Side>
      </div>
      <a className="more who-link" href={treasuryHref(PRIZES)}><i className="pulse" aria-hidden="true" />{page?.card.name ?? 'This treasury'} is live on testnet<ArrowRight size={16} aria-hidden="true" /></a>
    </section>
  )
}

/** The rows of a list that is still being read. */
const Reading = () => <>{[0, 1, 2].map(i => <li key={i} className="reading-row" aria-hidden="true"><i /><b /><span /></li>)}</>

/** The networks a treasury can use, and the contract that lets anyone even them out. */
function Engine({ reduced }: { reduced: boolean }) {
  const { state, balances, events, history } = useTreasury()
  const { landed, onTime } = landings(events)
  const byLaw = refusals(events)
  const last = lastMove(events)
  // The second rule refuses late or forged arrivals, never a move: its proof is transfers that landed in time.
  const times = (n = 0) => n ? `Refused ${n} ${n === 1 ? 'time' : 'times'} on chain` : undefined
  const counts = history ? [times(byLaw.get(1)), landed ? `${onTime} of ${landed} landed on time` : undefined, times(byLaw.get(3))] : []
  return (
    <>
      <section className="engine" aria-labelledby="engine-title">
        <div className="hero-copy">
          <h2 id="engine-title">Pay people where they are.</h2>
          <p className="hero-lead">Stellar and {inWords(SPOKES.length)} more networks, one treasury. Anyone may keep each one stocked, for a small reward. The contract refuses everything else.</p>
        </div>
        <div className="hero-stage">
          <Orrery state={state} balances={balances} reduced={reduced} onSelect={name => go(treasuryHref(HUB.contractId, 'networks', name))} />
        </div>
        {state && (
          <ul className="engine-facts" aria-label="The live treasury right now">
            <li><i className="pulse" aria-hidden="true" /><b className="num">{usdc(counted(state))}</b> USDC, live on testnet</li>
            <li><Route size={16} aria-hidden="true" /><b className="num">{state.pockets.filter(p => standing(p).kind === 'in').length} of {state.pockets.length}</b> on target</li>
            {last?.landedAt !== undefined && <li><Zap size={16} aria-hidden="true" />Last transfer <b className="num">{last.atOnce ? 'at once' : `in ${duration(last.landedAt - last.movedAt)}`}</b></li>}
          </ul>
        )}
      </section>
      <Laws reduced={reduced} counts={counts} />
    </>
  )
}
