/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** `chain` for static hosting: read testnet directly, never the console's /api. */
  readonly VITE_DATA?: string
  /** Another desk than the deployed one, to try a new build of the contract. */
  readonly VITE_DESK?: string
}

/** Tests per suite, counted in the sources at build time (vite.config.ts). */
declare const __TESTS__: { hub: number; desk: number; guard: number; spoke: number; fork: number; ts: number; site: number }

/** The public deployment file, split so a visit need not load all past runs. */
type DeploymentFile = import('./data/config.ts').Deployments
declare const __ADDRESSES__: Omit<DeploymentFile, 'history' | 'evidence'> & {
  history: Pick<import('./data/config.ts').RetiredHub, 'hub' | 'retiredAt'>[]
}
declare const __RUNS__: Record<string, unknown>[]
declare const __RUN_ACCOUNTS__: ReturnType<typeof import('./data/runs.ts').runAccounts>
