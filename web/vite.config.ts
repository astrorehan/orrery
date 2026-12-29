import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import type { Deployments } from './src/data/config.ts'
import { runAccounts, visibleRuns } from './src/data/runs.ts'
import { AGENT_ORIGIN } from './src/data/agentProtocol.ts'

const root = fileURLToPath(new URL('..', import.meta.url))

// Addresses are needed at startup. The recorded runs travel with the pages
// that use them, indexed by hub version (oldest first, live hub last).
const { history = [], evidence, ...deployed } = JSON.parse(fs.readFileSync(path.join(root, 'deployments.json'), 'utf8')) as Deployments
const addresses = { ...deployed, history: history.map(({ hub, retiredAt }) => ({ hub, retiredAt })) }
const runs = [...history.map(h => h.evidence ?? {}), evidence ?? {}]

/** How many tests each suite has, counted in its sources when the site is built. */
function testCounts() {
  const count = (dir: string, name: RegExp, test: RegExp) =>
    fs.readdirSync(path.join(root, dir)).filter(file => name.test(file))
      .reduce((n, file) => n + (fs.readFileSync(path.join(root, dir, file), 'utf8').match(test)?.length ?? 0), 0)
  return {
    hub: count('contracts/hub/src/test', /\.rs$/, /#\[test\]/g),
    desk: count('contracts/desk/src', /^test\.rs$/, /#\[test\]/g),
    guard: count('contracts/agent-guard/src', /^test\.rs$/, /#\[test\]/g),
    spoke: count('contracts/spoke/test', /^OrrerySpoke\.t\.sol$/, /function test/g),
    fork: count('contracts/spoke/test', /^Fork\.t\.sol$/, /function test/g),
    ts: count('ts/test', /\.test\.ts$/, /^test\(/gm),
    site: count('web/test', /\.test\.ts$/, /^test\(/gm),
  }
}

/**
 * A Content-Security-Policy for the built site: scripts and styles from the
 * site itself, and requests only to its own origin (the console's /api, the
 * event archive), to Stellar RPC, Horizon and friendbot, to the RPC of each chain with
 * a deployed spoke, and to Circle's service that signs for USDC on its way in,
 * read from chains/*.json and deployments.json. Build only: Vite's dev client
 * needs more.
 */
function csp(): Plugin {
  const origins = new Set<string>([AGENT_ORIGIN])
  // Stellar, and each chain with a deployed spoke: a chain file alone (Fuji) is never read.
  for (const name of ['stellar', ...Object.keys(deployed.spokes ?? {})]) {
    const chain = JSON.parse(fs.readFileSync(path.join(root, 'chains', `${name}.json`), 'utf8'))
    if (name === 'stellar' && chain.horizon) origins.add(new URL(chain.horizon).origin)
    for (const key of ['rpc', 'friendbot', 'iris']) if (typeof chain[key] === 'string') origins.add(new URL(chain[key]).origin)
  }
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    `connect-src 'self' ${[...origins].sort().join(' ')}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ')
  return {
    name: 'orrery-csp',
    apply: 'build',
    transformIndexHtml: html => html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`),
  }
}

// The site reads a few files from the rest of the repository at build time:
// deployments.json, chains/*.json, the paid bill's public delivery record,
// the contracts' error codes and the mutation
// testing summary, and it counts the tests in the test sources. Only those
// files are reachable from the dev server; local keys (.orrery/) never are.
const host = process.env.HOST ?? '127.0.0.1'
const shared = ['.', '../deployments.json', '../chains', '../demo/bill-delivery.json', '../demo/speaker-delivery.json', '../contracts/hub/src/errors.rs', '../contracts/desk/src/errors.rs', '../docs/mutation.json']

export default defineConfig({
  base: './',
  plugins: [react(), csp()],
  define: {
    __TESTS__: JSON.stringify(testCounts()),
    __ADDRESSES__: JSON.stringify(addresses),
    __RUNS__: JSON.stringify(visibleRuns(runs)),
    __RUN_ACCOUNTS__: JSON.stringify(runAccounts(runs)),
  },
  server: {
    host,
    port: Number(process.env.PORT ?? 5180),
    strictPort: true,
    fs: { allow: shared, deny: ['.env', '.env.*', '*.{crt,pem,key}', '**/.orrery/**', '**/.git/**'] },
    proxy: {
      '/api': 'http://127.0.0.1:8787',
      '/personal-api': { target: 'http://127.0.0.1:8788', rewrite: url => url.replace(/^\/personal-api/, '') },
    },
  },
  preview: { host, port: Number(process.env.PORT ?? 5181), strictPort: true },
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 600 },
})
