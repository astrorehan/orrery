/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** `chain` for static hosting: read testnet directly, never the console's /api. */
  readonly VITE_DATA?: string
}

/** Tests per suite, counted in the sources at build time (vite.config.ts). */
declare const __TESTS__: { hub: number; spoke: number; fork: number; ts: number; site: number }
