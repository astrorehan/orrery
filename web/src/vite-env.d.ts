/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** `chain` for static hosting: read testnet directly, never the console's /api. */
  readonly VITE_DATA?: string
}
