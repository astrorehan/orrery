// A payout on the plan: whom it is for, how much, and where it stands. Once it
// is due and covered anyone can send it. Before that the owner can take it
// back, and the guardian can stop it.

import { useEffect, useState } from 'react'
import { Clock3, Hourglass, Send, X } from 'lucide-react'
import { Avatar } from './Avatar.tsx'
import { Countdown, useLedgerNow } from './Bits.tsx'
import { useAction, type Action } from './useAction.ts'
import { chainLabel } from '../data/config.ts'
import { cancelPayout, sendPayouts, vetoPayout } from '../data/desk.ts'
import { duration, short, usdc, when } from '../data/format.ts'
import type { Payee } from '../data/model.ts'
import type { PlanLine } from '../data/payouts.ts'
import { ContractError } from '../data/rpc.ts'
import { canSign } from '../data/signer.ts'
import { refresh, simulateHub } from '../data/store.ts'
import { useVisit } from '../data/visit.ts'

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

export const payeeText = (p: Payee) => p.tag === 'Stellar' ? short(p.address, 4, 4) : `${short(`0x${p.address.slice(-40)}`, 6, 4)} on ${chainLabel(p.domain)}`

type Job = Parameters<Action['run']>[0]

export function PayoutRow({ line, manage }: { line: PlanLine; manage?: boolean }) {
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
        <b>{name}</b>
        <small>To {isMe(o.payee) ? 'you' : payeeText(o.payee)}{o.left > 1 && ` · ${o.left} times, every ${duration(Number(o.every))}`}</small>
        {(stuck || send.error || drop.error) && <small className="payout-stuck">{send.error ?? drop.error ?? `${stuck}, so it waits.`}</small>}
      </span>
      <span className="payout-sum num">{usdc(o.amount)}</span>
      <span className="payout-state">
        {status === 'short' ? <span className="state short"><Hourglass size={14} aria-hidden="true" />Needs {usdc(missing)} more</span>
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
