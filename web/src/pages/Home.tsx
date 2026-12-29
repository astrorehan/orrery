// The landing page: what a group's treasury is for, who may do what in it, and
// what keeps it honest. The numbers are read from testnet as the page opens.

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowRight, KeyRound, Orbit, Target, UsersRound } from 'lucide-react'
import { SlideButton } from '../lumen/components/Glass.tsx'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { Avatar } from '../components/Avatar.tsx'
import { External } from '../components/Bits.tsx'
import { Arrow, Side } from '../components/Flow.tsx'
import { Icon3D } from '../components/Icon3D.tsx'
import { Laws } from '../components/Laws.tsx'
import { Orrery } from '../components/Orrery.tsx'
import { Pot } from '../components/Pot.tsx'
import { Medal, TreasuryFolder } from '../components/TreasuryFolder.tsx'
import { World } from '../components/World.tsx'
import { EXAMPLES, HUB, SPOKES, VENUES, chainLabel, pocketInfo, stellarAccount, txUrl } from '../data/config.ts'
import { duration, short, shortOf, usdc, when } from '../data/format.ts'
import { lastMove, refusals } from '../data/history.ts'
import { KIND_IDS } from '../data/kinds.ts'
import { counted, partyKey, standing } from '../data/model.ts'
import { planOf } from '../data/payouts.ts'
import { treasuryHref } from '../data/route.ts'
import { useGlance, useTreasury, type Reading } from '../data/store.ts'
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
  const finale = useRef<HTMLElement>(null)
  useEffect(() => {
    const section = finale.current!
    const observer = new IntersectionObserver(([entry]) => section.toggleAttribute('data-visible', entry.isIntersecting))
    observer.observe(section)
    return () => observer.disconnect()
  }, [])
  return (
    <main id="main" className="home" tabIndex={-1}>
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <h1 id="hero-title"><span>Your treasury.</span> <span>Your payment agent.</span></h1>
          <p className="hero-lead">Collect USDC for hackathon prizes or send money home every week. You approve the plan. Orrery’s agents move funds across networks and send payments when they’re due and funded.</p>
          <div className="hero-actions">
            <SlideButton to="#/agents" onActivate={() => go('#/agents')}>Explore agents</SlideButton>
            <a className="glass-button lm-rim" href="#/new">Open a treasury</a>
          </div>
          <div className="hero-links">
            <a href="#/agents/payment">Watch replay<ArrowRight size={14} aria-hidden="true" /></a>
            <a href="#/challenge">Test the rules<ArrowRight size={14} aria-hidden="true" /></a>
            <a href="#/split">Split a bill<ArrowRight size={14} aria-hidden="true" /></a>
          </div>
        </div>
        <div className="hero-uses">
          <p className="hero-live">Three examples on Stellar testnet</p>
          <div className="hero-folders" ref={middle}>
            {SHOWN.map(({ kind, id }, i) => <TreasuryFolder key={kind} id={id} use={kind} order={i} />)}
          </div>
        </div>
      </section>

      <div className="daylight">
        <Roles />
      </div>

      <Engine reduced={reduced} />

      <section ref={finale} className="finale" aria-labelledby="finale-title">
        <span className="horizon" aria-hidden="true" />
        <span className="finale-worlds" aria-hidden="true">{SPOKES.map((s, i) => <span key={s.name} style={{ '--i': i - (SPOKES.length - 1) / 2 } as CSSProperties}><World info={s} /></span>)}</span>
        <h2 id="finale-title">For your team. For you.</h2>
        <p>Free on testnet. No sign-up.</p>
        <div className="hero-actions">
          <SlideButton to="#/new" onActivate={() => go('#/new')}>Open a treasury</SlideButton>
          <a className="glass-button lm-rim" href="#/split">Split a bill</a>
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
  const { page, error } = useGlance(PRIZES)
  return (
    <section className="home-section who-does" aria-labelledby="roles-title">
      <h2 id="roles-title" className="day-title"><span>Anyone puts in.</span> <span>Only the owner approves payouts.</span></h2>
      <div className="flow">
        <Side as="h3" title="Put in" who="Anyone" icon={<UsersRound size={14} aria-hidden="true" />} art={<Icon3D name="people" size={150} className="side-art" />}>
          <ul className="givers">
            {page ? page.givers.slice(0, 3).map(g => (
              <li key={partyKey(g.who)}><Avatar name={g.name} seed={g.who.address} size={42} on={g.who} /><b>{g.name || shortOf(g.who)}</b><span className="num">{usdc(g.total)}</span></li>
            )) : <Reading />}
          </ul>
        </Side>
        <Arrow />
        <Pot as="h3" plan={page && planOf(page.state)} goal={page?.card.goal} givers={page?.givers} others={page?.others} />
        <Arrow locked />
        <Side as="h3" title="Payouts" who="The owner approves" icon={<KeyRound size={14} aria-hidden="true" />} art={<Icon3D name="trophy" size={150} className="side-art" />}>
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
      <a className="more who-link" href={treasuryHref(PRIZES)}>{page && !error && <i className="pulse" aria-hidden="true" />}See {page?.card.name ?? 'Comet Cup'} on testnet<ArrowRight size={16} aria-hidden="true" /></a>
    </section>
  )
}

/** The rows of a list that is still being read. */
const Reading = () => <>{[0, 1, 2].map(i => <li key={i} className="reading-row" aria-hidden="true"><i /><b /><span /></li>)}</>

/** The networks a treasury can use, and what anyone may do between them. */
function Engine({ reduced }: { reduced: boolean }) {
  // The hero already reads the hub's page. The laws link to past transfers,
  // and only the orrery needs all six other networks' balances.
  const example = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLElement>(null)
  const [reading, setReading] = useState<Reading>('glance')
  useEffect(() => {
    const near = new Set<Element>()
    const orrery = stage.current!
    const observer = new IntersectionObserver(entries => {
      for (const item of entries) {
        if (item.isIntersecting) near.add(item.target)
        else near.delete(item.target)
      }
      setReading(near.has(orrery) ? 'all' : near.size ? 'history' : 'glance')
    }, { rootMargin: '560px 0px' })
    observer.observe(example.current!)
    observer.observe(orrery)
    return () => observer.disconnect()
  }, [])
  const { state, balances, events, history, card, error } = useTreasury(reading)
  const last = history ? lastMove(events) : undefined
  const refused = history ? [...refusals(events).values()].reduce((sum, n) => sum + n, 0) : 0
  return (
    <div ref={example}>
      <section ref={stage} className="engine" aria-labelledby="engine-title">
        <div className="hero-copy">
          <h2 id="engine-title">Who keeps the balance?</h2>
          <p className="hero-lead">Your treasury holds USDC on Stellar and can pay people on {inWords(SPOKES.length)} other networks. {card?.name ?? 'Comet Club'} keeps funds on each one. Any agent can help it reach the owner’s targets.</p>
          <a className="engine-agent more" href="#/agents/transfer"><Icon3D name="robot" size={38} />See how Pilot topped up Arc<ArrowRight size={16} aria-hidden="true" /></a>
        </div>
        <div className="hero-stage">
          <Orrery state={state} balances={balances} reduced={reduced} onSelect={name => go(treasuryHref(HUB.contractId, 'networks', name))} />
        </div>
        {state && (
          <ul className="engine-facts" aria-label={`${card?.name ?? 'Treasury'} balances`}>
            <li>{!error && <i className="pulse" aria-hidden="true" />}<span><b>{card?.name}</b> · {error ? 'Last known balances' : 'Stellar testnet'}</span></li>
            <li><Orbit size={16} aria-hidden="true" /><span><b className="num">{usdc(counted(state))}</b> USDC on {SPOKES.length + 1} networks{VENUES.length > 0 && ' and a simulated yield account'}</span></li>
            <li><Target size={16} aria-hidden="true" /><span><b className="num">{state.pockets.filter(p => standing(p).kind === 'in').length} of {state.pockets.length}</b> on the owner’s targets</span></li>
          </ul>
        )}
      </section>
      <a className="engine-challenge" href="#/challenge">
        <Icon3D name="shield" size={52} />
        <span>What if an agent tries to pay itself?</span>
        <ArrowRight size={23} aria-hidden="true" />
      </a>
      <Laws reduced={reduced} proofs={[
        last && <External href={txUrl(last.moveTx)} className="more">The last one: {usdc(last.amount)} USDC to {pocketInfo(last.to).short}{last.landedAt !== undefined && (last.atOnce ? ', at once' : `, in ${duration(last.landedAt - last.movedAt)}`)}</External>,
        refused > 0 && <a className="more" href="#/docs/laws">Refused {refused} {refused === 1 ? 'time' : 'times'} on chain<ArrowRight size={16} aria-hidden="true" /></a>,
      ]} />
    </div>
  )
}
