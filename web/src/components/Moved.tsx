// What came of a transfer a visitor signed, and the rewards they earned by it.

import { useEffect, useState } from 'react'
import { ArrowRight, Check } from 'lucide-react'
import { Code, Meaning, Tx } from './Bits.tsx'
import { HUB, lawCode } from '../data/config.ts'
import { usdc } from '../data/format.ts'
import { describe, settledAtOnce } from '../data/history.ts'
import { big } from '../data/model.ts'
import { claim, tipsOwed, type Sent } from '../data/signer.ts'
import { useAction } from './useAction.ts'

export const rejectedIn = (sent: Sent) => sent.events.find(e => e.name === 'rejected')

/** What the contract did with a signed move, from the events of its transaction. */
export function Moved({ sent, watch }: { sent: Sent; watch?: string }) {
  const rejected = rejectedIn(sent)
  const moved = sent.events.find(e => e.name === 'moved')
  if (rejected) {
    const code = Number(rejected.topics[1])
    return <span className="refusal"><Code code={code} /><span><Meaning text={lawCode(code).meaning} /></span><span className="on-chain">On chain <Tx hash={sent.hash} /></span></span>
  }
  if (moved) {
    const atOnce = settledAtOnce(sent.events)
    const line = describe(moved, { atOnce })
    return (
      <span className="refusal">
        <span className="sent-move"><Check size={16} aria-hidden="true" />{line.title} · {line.detail}</span>
        <span className="on-chain">On chain <Tx hash={sent.hash} /></span>
        {!atOnce.size && watch && <a className="more" href={watch}>Watch it arrive <ArrowRight size={16} aria-hidden="true" /></a>}
      </span>
    )
  }
  return <span className="refusal"><span className="muted">{sent.ok ? 'It went through, and the contract said nothing.' : 'It failed on chain.'}</span><Tx hash={sent.hash} /></span>
}

/** What a treasury owes this account for transfers that arrived on time, and a way to claim it. */
export function Rewards({ address, treasury = HUB.contractId }: { address: string; treasury?: string }) {
  const [owed, setOwed] = useState<bigint>()
  const [claimed, setClaimed] = useState<Sent>()
  const action = useAction()
  useEffect(() => {
    const controller = new AbortController()
    const read = () => void tipsOwed(address, controller.signal, treasury).then(setOwed).catch(() => {})
    read()
    const timer = window.setInterval(read, 20_000)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [address, treasury, claimed])
  if (action.busy) return <span className="muted">{action.busy}</span>
  if (action.error) return <span className="muted" role="alert">{action.error}</span>
  if (claimed && !owed) {
    const paid = claimed.events.find(e => e.name === 'tip_claimed')
    return paid
      ? <span className="on-chain">Claimed {usdc(big(paid.data.amount))} USDC <Tx hash={claimed.hash} /></span>
      : <span className="on-chain">{claimed.ok ? 'Nothing was owed.' : 'The claim failed on chain.'} <Tx hash={claimed.hash} /></span>
  }
  if (!owed) return null
  return (
    <span className="tips">
      Rewards owed to you: <b className="num">{usdc(owed)}</b> USDC.{' '}
      <button type="button" className="more" onClick={() => void action.run(async onStage => setClaimed(await claim(onStage, treasury)))}>Claim <ArrowRight size={16} aria-hidden="true" /></button>
    </span>
  )
}
