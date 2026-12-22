// Money's one direction through a treasury: put in, in the pot, paid out. The
// overview and the landing page draw it with these.

import type { ReactNode } from 'react'
import { ArrowRight, KeyRound } from 'lucide-react'

/** One side of the pot, with who may use it. */
export function Side({ title, who, icon, art, as: H = 'h2', children }: { title: string; who: string; icon: ReactNode; art?: ReactNode; as?: 'h2' | 'h3'; children: ReactNode }) {
  return (
    <section className="side lm-rim" aria-label={title}>
      {art}
      <span className="side-head"><H>{title}</H><span className="who">{icon}{who}</span></span>
      {children}
    </section>
  )
}

/** Between two parts; `locked` where only the owner's key lets money through. */
export const Arrow = ({ locked }: { locked?: boolean }) => (
  <span className="flow-arrow" data-locked={locked || undefined} aria-hidden="true">{locked ? <KeyRound size={17} /> : <ArrowRight size={18} />}</span>
)
