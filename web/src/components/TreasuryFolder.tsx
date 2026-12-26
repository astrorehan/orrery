// A treasury as a folder: what it is for on the front, and what is in it
// sticking out of the top.

import type { ReactNode } from 'react'
import { Folder } from '../lumen/components/Folder.tsx'
import { iconImage } from './Icon3D.tsx'
import { Avatar } from './Avatar.tsx'
import type { Kind, Page } from '../data/desk.ts'
import { usdc } from '../data/format.ts'
import { KINDS } from '../data/kinds.ts'
import { counted, partyKey } from '../data/model.ts'
import { treasuryHref } from '../data/route.ts'
import { useGlance } from '../data/store.ts'
import '../styles/folders.css'

export const Paper = ({ picture, name, sum }: { picture: ReactNode; name: string; sum: string }) => (
  <span className="paper"><span className="paper-who">{picture}<b>{name}</b></span><span className="paper-sum num">{sum}</span></span>
)
/** A sheet with nothing on it yet, as in Lumen. */
const Blank = () => <span className="paper-blank"><i /><i /><i /><i /></span>

const MEDALS = ['#ffd45e,#e79a12', '#f1f6ff,#9db4d6', '#f2b48a,#b9673a']
export const Medal = ({ place }: { place: number }) => <span className="medal" style={{ background: `linear-gradient(145deg, ${MEDALS[place - 1] ?? '#8fd0ff,#2f7bf0'})` }}>{place}</span>

/** Three facts for the folder's papers, the first in the middle. */
export function papersOf(page: Page | undefined, kind: Kind): ReactNode[] {
  const facts: ReactNode[] = []
  if (page) {
    const { state, givers, labels } = page
    const giving = () => givers.slice(0, 3).map(g => <Paper key={partyKey(g.who)} picture={<Avatar name={g.name} seed={g.who.address} />} name={g.name || 'Someone'} sum={usdc(g.total)} />)
    const paying = () => [...state.obligations].sort((a, b) => (a.amount < b.amount ? 1 : -1)).slice(0, 3).map((o, i) => (
      <Paper key={`o${o.id}`} picture={kind === 'prizes' ? <Medal place={i + 1} /> : <Avatar name={labels[String(o.id)]} seed={o.payee.address} />} name={labels[String(o.id)] || 'Payout'} sum={usdc(o.amount)} />
    ))
    facts.push(...(kind === 'pool' ? [...giving(), ...paying()] : [...paying(), ...giving()]))
  }
  const [first, second, third] = facts
  return [second ?? <Blank key="b2" />, first ?? <Blank key="b1" />, third ?? <Blank key="b3" />]
}

export const potOf = (page: Page) => `${usdc(counted(page.state))} USDC`

/** A treasury from its address, read once. `use` puts what it is for on the front, and its name under it. */
export function TreasuryFolder({ id, order, use }: { id: string; order?: number; use?: Kind }) {
  const { page, missing, error } = useGlance(id)
  if (missing && !use) return null
  const kind = page?.card.kind ?? use ?? 'cash'
  const note = error ? page ? 'Last known balance · ' + potOf(page) : 'Waiting for testnet…'
    : page ? use ? `${page.card.name} · ${potOf(page)}` : potOf(page) : missing ? KINDS[kind].line : 'Reading testnet…'
  const title = use === 'cash' ? 'Workshop fund' : use ? KINDS[use].name : page?.card.name ?? '…'
  return <Folder href={treasuryHref(id)} title={title} note={note} art={iconImage(KINDS[kind].icon, 108)} papers={papersOf(page, kind)} order={order} />
}
