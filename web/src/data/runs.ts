// The build and the pages use the same lookup. Each entry in the list
// belongs to a version of the hub, oldest first and the live one last.
type Runs = Record<string, unknown>[]

export function findRun(runs: Runs, key: string, field: string) {
  for (let i = runs.length - 1; i >= 0; --i) {
    const run = runs[i][key] as Record<string, unknown> | undefined
    if (run?.[field] !== undefined) return { run, index: i }
  }
}

/** At build time, omit a run only when a newer one covers every field.
 *  Keep the version slots and their guardians. An older challenge names
 *  the guardian who held the key at the time. */
export function visibleRuns(runs: Runs): Runs {
  return runs.map((version, index) => Object.fromEntries(Object.entries(version).filter(([key, run]) =>
    key === 'guardian' || Object.keys(run ?? {}).some(field => findRun(runs, key, field)?.index === index),
  )))
}

/** Activity can name the participants without downloading the recordings. */
export function runAccounts(runs: Runs) {
  const account = (value: unknown) => typeof value === 'string' ? value : undefined
  const move = findRun(runs, 'venue', 'move')?.run.move as { mover?: string } | undefined
  return {
    challenge: account(findRun(runs, 'challenge', 'results')?.run.attacker),
    injection: account(findRun(runs, 'injection', 'steps')?.run.mover),
    venue: account(move?.mover),
    breaker: account(findRun(runs, 'breakerDrill', 'mover')?.run.mover),
    previousOwner: account(findRun(runs, 'passkey', 'account')?.run.previousOwner),
  }
}
