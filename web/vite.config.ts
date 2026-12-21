import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const root = fileURLToPath(new URL('..', import.meta.url))

/** How many tests each suite has, counted in its sources when the site is built. */
function testCounts() {
  const count = (dir: string, name: RegExp, test: RegExp) =>
    fs.readdirSync(path.join(root, dir)).filter(file => name.test(file))
      .reduce((n, file) => n + (fs.readFileSync(path.join(root, dir, file), 'utf8').match(test)?.length ?? 0), 0)
  return {
    hub: count('contracts/hub/src/test', /\.rs$/, /#\[test\]/g),
    spoke: count('contracts/spoke/test', /^OrrerySpoke\.t\.sol$/, /function test/g),
    fork: count('contracts/spoke/test', /^Fork\.t\.sol$/, /function test/g),
    ts: count('ts/test', /\.test\.ts$/, /^test\(/gm),
    site: count('web/test', /\.test\.ts$/, /^test\(/gm),
  }
}

// The site reads a few files from the rest of the repository at build time:
// deployments.json, chains/*.json, the hub's error codes and the mutation
// testing summary, and it counts the tests in the test sources. Only those
// files are reachable from the dev server; local keys (.orrery/) never are.
const host = process.env.HOST ?? '127.0.0.1'
const shared = ['.', '../deployments.json', '../chains', '../contracts/hub/src/errors.rs', '../docs/mutation.json']

export default defineConfig({
  base: './',
  plugins: [react()],
  define: { __TESTS__: JSON.stringify(testCounts()) },
  server: {
    host,
    port: Number(process.env.PORT ?? 5180),
    strictPort: true,
    fs: { allow: shared, deny: ['.env', '.env.*', '*.{crt,pem,key}', '**/.orrery/**', '**/.git/**'] },
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
  preview: { host, port: Number(process.env.PORT ?? 5181), strictPort: true },
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 600 },
})
