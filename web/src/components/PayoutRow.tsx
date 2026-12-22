// A payout on the plan: whom it is for, how much, and where it stands. Once it
// is due and covered anyone can send it. Before that the owner can take it
// back, and the guardian can stop it.

import { useEffect, useState } from 'react'
import { Check, Clock3, Hourglass, Plane, Send, X } from 'lucide-react'
import { Avatar } from './Avatar.tsx'
import { Countdown, Tx, useLedgerNow } from './Bits.tsx'
import { useAction, type Action } from './useAction.ts'
import { chainLabel, networkOf } from '../data/config.ts'
import { useDelivery } from '../data/delivered.ts'
import { cancelPayout, sendPayouts, vetoPayout } from '../data/desk.ts'
import { centUp, dateUtc, often, shortOf, usdc, when } from '../data/format.ts'
import { big, payeeFrom, type ChainEvent, type Payee } from '../data/model.ts'
import type { PlanLine } from '../data/payouts.ts'
import { ContractError } from '../data/rpc.ts'
import { canSign } from '../data/signer.ts'
import { refresh, simulateHub } from '../data/store.ts'
import { useVisit } from '../data/visit.ts'
import type { Native } from '../data/xdr.ts'

/** Codes of the USDC contract (not the treasury's) that mean a payee cannot be credited. */
const CANNOT_RECEIVE: Record<number, string> = { 6: 'Their account does not exist yet', 11: 'Their USDC trustline is not authorized', 13: 'Their account does not accept USDC yet' }

/** Why a covered payout would still fail, from a free simulation at each reading. */
function useStuck(treasury: string, id: bigint, ready: boolean, again: bigint): string | undefined {
  const [code, setCode] = useState<number>()
  useEffect(() => {
    if (!ready) return
    const controller = new AbortController()
    simulateHub('execute_obligation', [{ u64: id }], false, controller.signal, treasury)
      .then(r => setCode(r instanceof ContractError ? r.code : undefined), () => {})
    return () => controller.abort()
  }, [treasury, id, ready, again])
  return ready && code !== undefined ? CANNOT_RECEIVE[code] : undefined
}

export const payeeText = (p: Payee) => p.tag === 'Stellar' ? shortOf(p) : `${shortOf(p)} on ${chainLabel(p.domain)}`

/** Where a payout is told from first to last (Receipt.tsx), over the tab it is opened from. */
export const payoutHref = (number: string) => `${window.location.hash.split('?')[0]}?payout=${number}`

type Job = Parameters<Action['run']>[0]

/** `manage` offers to take it back; `open` is the row inside the payout's own window. */
export function PayoutRow({ line, manage, open }: { line: PlanLine; manage?: boolean; open?: boolean }) {
  const { o, status, missing } = line
  const { id, role, labels, offset, state, isMe } = useVisit()
  const now = useLedgerNow(offset)
  const send = useAction()
  const drop = useAction()
  const [sure, setSure] = useState(false)
  const due = Number(o.due)
  // The plan was worked out at the last reading; the clock has gone on since.
  const ready = status === 'ready' || (status === 'scheduled' && now >= due)
  const stuck = useStuck(id, o.id, ready, state?.now ?? 0n)
  const name = labels[String(o.id)] || `Payout ${o.id}`
  const act = (action: Action, job: Job) => void action.run(job).then(() => refresh(id))
  const end: { verb: string; job: Job } | undefined = role === 'owner' ? { verb: 'Cancel', job: say => cancelPayout(id, state!.owner, o.id, say) }
    : role === 'guardian' ? { verb: 'Stop', job: say => vetoPayout(id, state!.guardian!, o.id, say) } : undefined

  return (
    <li className="payout-row" data-status={ready ? 'ready' : status}>
      <Avatar name={name} seed={o.payee.address} size={42} on={o.payee} />
      <span className="payout-who">
        <b>{open ? name : <a className="payout-open" href={payoutHref(String(o.id))}>{name}</a>}</b>
        <small>To {isMe(o.payee) ? 'you' : payeeText(o.payee)}{status === 'short' && ` · ${when(due)}`}{o.left > 1 && ` · ${often(Number(o.every))}, ${o.left} left, ${usdc(o.amount * BigInt(o.left))} in all`}</small>
        {(stuck || send.error || drop.error) && <small className="payout-stuck">{send.error ?? drop.error ?? `${stuck}, so it waits.`}</small>}
      </span>
      <span className="payout-sum num">{usdc(o.amount)}</span>
      <span className="payout-state">
        {status === 'short' ? <span className="state short"><Hourglass size={14} aria-hidden="true" />Needs {usdc(centUp(missing))} more</span>
          : status === 'gathering' ? <span className="state"><Hourglass size={14} aria-hidden="true" />Money is coming home</span>
          : !ready ? <span className="state"><Clock3 size={14} aria-hidden="true" />{due - now < 3600 ? <Countdown deadline={due} offset={offset} done="now" /> : when(due)}</span>
          : stuck ? <span className="state short"><Hourglass size={14} aria-hidden="true" />Waiting</span>
          : (
            <button type="button" className="send" disabled={!canSign || !!send.busy} title="The owner has approved it. Anyone can send it now."
              onClick={() => act(send, onStage => sendPayouts(id, [o.id], onStage))}><Send size={14} aria-hidden="true" />{send.busy ?? 'Send'}</button>
          )}
        {manage && end && (sure
          ? <span className="sure"><button type="button" onClick={() => { setSure(false); act(drop, end.job) }}>{end.verb} it</button><button type="button" onClick={() => setSure(false)}>Keep</button></span>
          : <button type="button" className="drop" disabled={!!drop.busy} aria-label={`${end.verb} ${name}`} title={end.verb} onClick={() => setSure(true)}><X size={16} /></button>)}
      </span>
    </li>
  )
}

/** A payout that was made. One to another network is there only once Circle has brought it. */
export function PaidRow({ e, paid }: { e: ChainEvent; paid: ChainEvent[] }) {
  const { isMe, labels } = useVisit()
  const delivery = useDelivery(e, paid)
  const payee = payeeFrom(e.data.payee as Native[])
  const number = String(e.topics[0])
  const name = labels[number] || `Payout ${number}`
  const at = Date.parse(e.closedAt) / 1000
  const there = payee.tag === 'Stellar' || !!delivery?.tx
  return (
    <li className="payout-row" data-status="paid">
      <Avatar name={name} seed={payee.address} size={42} on={payee} />
      <span className="payout-who">
        <b><a className="payout-open" href={payoutHref(number)}>{name}</a></b>
        <small>To {isMe(payee) ? 'you' : payeeText(payee)}{payee.tag === 'Cctp' && delivery && <> · {delivery.tx ? <Tx hash={delivery.tx} pocket={networkOf(payee.domain)?.name}>arrived</Tx> : 'on its way'}</>}</small>
      </span>
      <span className="payout-sum num">{usdc(big(e.data.amount))}</span>
      <span className="payout-state"><span className={there ? 'state paid' : 'state'}>{there ? <Check size={14} strokeWidth={3} aria-hidden="true" /> : <Plane size={14} aria-hidden="true" />}<Tx hash={e.txHash}><time dateTime={e.closedAt} title={dateUtc(at)}>{when(at)}</time></Tx></span></span>
    </li>
  )
}
