// Something the visitor does on chain: which step it is at, and what went
// wrong. Every form that sends a transaction uses it.

import { useCallback, useEffect, useRef, useState } from 'react'
import { explain } from '../data/desk.ts'
import { STAGES, type Stage } from '../data/signer.ts'

/** Hears each step: one of the signer's, or a few words of the caller's own. */
type Say = (step: Stage | (string & {})) => void

export interface Action {
  /** The step it is at, in words, while it runs. */
  busy?: string
  error?: string
  /** Runs the job; true when it went through. */
  run: (job: (say: Say) => Promise<unknown>) => Promise<boolean>
  clear: () => void
}

export function useAction(): Action {
  const [step, setStep] = useState<string>()
  const [error, setError] = useState<string>()
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => { here.current = false }
  }, [])
  const run = useCallback(async (job: (say: Say) => Promise<unknown>) => {
    setError(undefined)
    setStep('queued')
    try {
      await job(next => { if (here.current) setStep(next) })
      return true
    } catch (e) {
      if (here.current) setError(explain(e))
      return false
    } finally {
      if (here.current) setStep(undefined)
    }
  }, [])
  const clear = useCallback(() => setError(undefined), [])
  return { busy: step && (STAGES[step as Stage] ?? `${step}…`), error, run, clear }
}
