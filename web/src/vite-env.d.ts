/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** `chain` for static hosting: read testnet directly, never the console's /api. */
  readonly VITE_DATA?: string
  /** Another desk than the deployed one, to try a new build of the contract. */
  readonly VITE_DESK?: string
}

/** Tests per suite, counted in the sources at build time (vite.config.ts). */
declare const __TESTS__: { hub: number; desk: number; spoke: number; fork: number; ts: number; site: number }
