// Opening a treasury: what it is for, a name, and it exists. The folder beside
// the form is the one being made.

import { useState, type FormEvent } from 'react'
import { KeyRound, Plus } from 'lucide-react'
import { Folder } from '../lumen/components/Folder.tsx'
import { Avatar } from '../components/Avatar.tsx'
import { Field, Problem, Submit } from '../components/Form.tsx'
import { Icon3D, iconImage } from '../components/Icon3D.tsx'
import { PageHead } from '../components/Shell.tsx'
import { Medal, Paper } from '../components/TreasuryFolder.tsx'
import { useAction } from '../components/useAction.ts'
import { ABOUT_MAX, NAME_MAX, bytesIn, openTreasury, type Kind } from '../data/desk.ts'
import { DESK } from '../data/config.ts'
import { usdc } from '../data/format.ts'
import { KINDS, KIND_IDS } from '../data/kinds.ts'
import { remember } from '../data/mine.ts'
import { queryOf, treasuryHref } from '../data/route.ts'
import { canSign } from '../data/signer.ts'
import { useVisit } from '../data/visit.ts'
import { parseUsdc6 } from '../data/wallet.ts'
import '../styles/open.css'

/** What such a treasury fills up with; the folder's papers until it has its own. */
const PAPERS: Record<Kind, React.ReactNode[]> = {
  pool: [['Bima', '15.00'], ['Ana', '20.00'], ['Citra', '10.00']].map(([name, sum]) => <Paper key={name} picture={<Avatar name={name} seed={name} />} name={name} sum={sum} />),
  prizes: [[2, '2nd place', '30.00'], [1, '1st place', '50.00'], [3, '3rd place', '20.00']].map(([place, name, sum]) => <Paper key={name} picture={<Medal place={place as number} />} name={name as string} sum={sum as string} />),
  cash: [['Hosting', '12.00'], ['Dues', '80.00'], ['Stipend', '25.00']].map(([name, sum]) => <Paper key={name} picture={<Avatar name={name} seed={name + 'x'} />} name={name} sum={sum} />),
}

export function Open() {
  const { me } = useVisit()
  const asked = queryOf(window.location.hash).get('kind') as Kind
  const [kind, setKind] = useState<Kind>(KIND_IDS.includes(asked) ? asked : 'pool')
  const [name, setName] = useState('')
  const [about, setAbout] = useState('')
  const [goal, setGoal] = useState('')
  const [tried, setTried] = useState(false)
  const action = useAction()
  const k = KINDS[kind]
  const units = goal.trim() && k.goal ? parseUsdc6(goal) : 0n
  const nameProblem = bytesIn(name.trim()) > NAME_MAX ? 'That name is too long' : tried && !name.trim() ? 'It needs a name' : undefined
  const aboutProblem = bytesIn(about.trim()) > ABOUT_MAX ? 'That is too long: one sentence is enough' : undefined
  const goalProblem = units === undefined ? 'An amount above zero, or nothing' : undefined

  async function submit(e: FormEvent) {
    e.preventDefault()
    setTried(true)
    if (!name.trim() || nameProblem || aboutProblem || units === undefined) return
    await action.run(async onStage => {
      const { id } = await openTreasury({ name: name.trim(), about: about.trim(), kind, goal: units * 10n }, onStage)
      remember(id)
      window.location.hash = `${treasuryHref(id)}?opened`
    })
  }

  return (
    <main id="main" className="page open" tabIndex={-1}>
      <PageHead title="Open a treasury" />
      <div className="open-stage">
        <form className="form open-form" onSubmit={submit} noValidate>
          <fieldset className="kinds">
            <legend>What is it for?</legend>
            <div>
              {KIND_IDS.map(id => (
                <label key={id}>
                  <input type="radio" name="kind" checked={kind === id} onChange={() => setKind(id)} />
                  <Icon3D name={KINDS[id].icon} size={74} /><b>{KINDS[id].name}</b><small>{KINDS[id].line}</small>
                </label>
              ))}
            </div>
          </fieldset>
          <Field label="Name" value={name} onChange={e => { setName(e.target.value); action.clear() }} placeholder={k.example} problem={nameProblem} disabled={!!action.busy} maxLength={60} />
          <Field label="What the money is for" note="Optional" value={about} onChange={e => setAbout(e.target.value)} placeholder={k.about} problem={aboutProblem} disabled={!!action.busy} maxLength={170} />
          {k.goal && <Field label={k.goal} note="Optional" unit="USDC" inputMode="decimal" value={goal} onChange={e => setGoal(e.target.value)} placeholder="100.00" problem={goalProblem} disabled={!!action.busy} />}
          <div className="form-foot">
            <Submit icon={Plus} busy={action.busy} disabled={!canSign || !DESK}>Open it</Submit>
            <p className="form-note"><KeyRound size={14} aria-hidden="true" />{me ? 'Your account becomes its owner: only you approve payouts.' : 'You become its owner, with a test account made in this browser.'}</p>
          </div>
          <Problem>{action.error ?? (canSign ? undefined : 'This page can sign only over https.')}</Problem>
        </form>
        <div className="open-folder" key={kind}>
          <Folder title={name.trim() || k.example} note={units ? `Goal ${usdc(units * 10n)} USDC` : k.name} art={iconImage(k.icon, 108)} papers={PAPERS[kind]} onClick={() => document.querySelector<HTMLInputElement>('.open-form .field input')?.focus()} />
        </div>
      </div>
    </main>
  )
}
