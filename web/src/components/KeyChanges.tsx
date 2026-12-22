// Changes of a key that one of the two asked for alone, while they wait: what
// changes, when, and who may do something about it.

import { Account } from './Bits.tsx'
import { Icon3D } from './Icon3D.tsx'
import { useAction, type Action } from './useAction.ts'
import { when } from '../data/format.ts'
import { applyChange, withdrawChange } from '../data/keys.ts'
import type { Proposal } from '../data/model.ts'
import { canSign } from '../data/signer.ts'
import { refresh } from '../data/store.ts'
import { useVisit } from '../data/visit.ts'

export function KeyChanges() {
  const { state } = useVisit()
  return <>{state?.proposals.map(p => <Change key={p.change} p={p} />)}</>
}

function Change({ p }: { p: Proposal }) {
  const { id, state, role } = useVisit()
  const action = useAction()
  const due = p.at <= state!.now
  const act = (job: Parameters<Action['run']>[0]) => void action.run(job).then(() => refresh(id))
  return (
    <p className="frozen key-change">
      <Icon3D name="guardian" size={28} />
      <span>
        <b>{p.change === 'owner' ? 'The guardian proposes a new owner' : p.key ? 'The owner proposes a new guardian' : 'The owner is removing the guardian'}</b>
        {p.key && <> · <Account address={p.key} /></>}
        {' · '}{action.error ?? action.busy ?? (due ? 'anyone may apply it now' : `on ${when(Number(p.at))}${p.change === 'owner' ? ', unless the owner objects' : ''}`)}
      </span>
      {!action.busy && canSign && (due || role === 'owner') && (
        <span className="sure">
          {due && <button type="button" onClick={() => act(say => applyChange(id, p.change, say))}>Apply it</button>}
          {role === 'owner' && <button type="button" onClick={() => act(say => withdrawChange(id, state!.owner, p.change, say))}>{p.change === 'owner' ? 'Object' : 'Keep them'}</button>}
        </span>
      )}
    </p>
  )
}
