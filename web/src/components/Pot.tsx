// The pot: what is in it, how much of that is promised, and how far it is from
// its goal. It is read again every few seconds, so whoever looks on while money
// comes in or goes out sees it happen.

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Check, Eye } from 'lucide-react'
import { centUp, usdc } from '../data/format.ts'
import { collected, type Plan } from '../data/payouts.ts'

interface PotProps {
  as?: 'h2' | 'h3'
  /** The treasury's plan, once it has been read. */
  plan?: Plan
  goal?: bigint
  givers?: { total: bigint }[]
  others?: bigint
  /** What is known to have been paid out. */
  paid?: bigint
  children?: ReactNode
}

export function Pot({ as: H = 'h2', plan, goal = 0n, givers = [], others = 0n, paid = 0n, children }: PotProps) {
  const inAll = plan ? collected(plan.pot, givers, others, paid) : 0n
  const out = plan ? inAll - plan.pot : 0n
  return (
    <section className="pot lm-rim" aria-label="In the pot">
      <span className="side-head"><H>In the pot</H><span className="who"><Eye size={14} aria-hidden="true" />Everyone sees it</span></span>
      <strong className="pot-value num" style={{ '--chars': plan ? usdc(plan.pot).length : 1 } as CSSProperties}>{plan ? <Sum value={plan.pot} /> : '…'}<small>USDC</small></strong>
      {plan && <Change value={plan.pot} />}
      {plan && <Promised plan={plan} paid={paid > 0n} />}
      {goal > 0n && (
        <div className="goal">
          <span className="meter" aria-hidden="true"><i style={{ width: `${Math.min(100, Number(inAll * 100n / goal))}%` }} /></span>
          <p><span className="num">{usdc(inAll)} collected{out >= CENT && `, ${usdc(out)} paid out`}</span><span className="num">goal {usdc(goal)}{inAll >= goal && <Check size={14} strokeWidth={3} aria-label="reached" />}</span></p>
        </div>
      )}
      {children}
    </section>
  )
}

/** What is promised against what is there: the sum of the payouts, though what is missing counts their delivery too. */
function Promised({ plan, paid }: { plan: Plan; paid: boolean }) {
  if (!plan.promised) return <p className="promise">{paid ? 'No payouts waiting' : 'Nothing planned yet'}</p>
  const promised = <b className="num">{usdc(plan.promised - plan.fees)}</b>
  return plan.short
    ? <p className="promise" data-short=""><b className="num">{usdc(centUp(plan.short))}</b> still missing for the {promised} planned</p>
    : <p className="promise"><Check size={16} strokeWidth={3} aria-hidden="true" />{promised} planned and covered · owner can cancel unpaid payouts</p>
}

const COUNT_MS = 1100
const CHANGE_MS = 5000
const CENT = 100_000n

/** A sum that counts from what it was to what it is now, as Lumen's Counter does. */
function Sum({ value }: { value: bigint }) {
  const digits = useRef<HTMLSpanElement>(null)
  const shown = useRef(value)
  useLayoutEffect(() => {
    const node = digits.current!
    const from = shown.current
    if (from === value) return
    if (node.closest('[data-motion="off"]')) { shown.current = value; return }
    const render = (t: number) => {
      shown.current = t < 1 ? from + BigInt(Math.round(Number(value - from) * (1 - (1 - t) ** 3))) : value
      node.textContent = t < 1 ? usdc(shown.current, 2) : usdc(value)
      node.style.filter = t < 1 ? `blur(${.024 * (1 - t)}em)` : ''
    }
    render(0)
    const start = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, Math.max(0, (now - start) / COUNT_MS))
      render(t)
      if (t < 1) frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [value])
  return <span ref={digits}>{usdc(value)}</span>
}

/** What has just come in or gone out, for a few seconds. */
function Change({ value }: { value: bigint }) {
  const [seen, setSeen] = useState({ value, by: 0n, times: 0 })
  if (seen.value !== value) setSeen({ value, by: value - seen.value, times: seen.times + 1 })
  useEffect(() => {
    if (!seen.times) return
    const timer = window.setTimeout(() => setSeen(now => ({ ...now, by: 0n })), CHANGE_MS)
    return () => window.clearTimeout(timer)
  }, [seen.times])
  const size = seen.by < 0n ? -seen.by : seen.by
  return (
    <span className="pot-change" role="status">
      {size >= CENT && (
        <b key={seen.times} data-out={seen.by < 0n || undefined}>
          <span className="num" aria-hidden="true">{seen.by > 0n ? '+' : '−'}{usdc(size)}</span>
          <span className="sr-only">{usdc(size)} USDC {seen.by > 0n ? 'came in' : 'went out'}</span>
        </b>
      )}
    </span>
  )
}
