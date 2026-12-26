// A single file for a reviewer without a local server. Keep it outside
// web/dist so it never changes the deployed site or its security policy.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const web = new URL('../', import.meta.url)
const file = path => fileURLToPath(new URL(path, web))
const bundle = await build({
  root: file('.'),
  publicDir: false,
  logLevel: 'warn',
  build: {
    write: false, cssCodeSplit: false, assetsInlineLimit: () => true,
    chunkSizeWarningLimit: 2000,
    rollupOptions: { input: file('src/replay.tsx'), output: { format: 'iife', inlineDynamicImports: true } },
  },
})
const js = bundle.output.find(o => o.type === 'chunk')?.code
const css = bundle.output.find(o => o.fileName.endsWith('.css'))?.source
assert.equal(bundle.output.length, 2, 'All assets must be embedded')
assert(js && typeof css === 'string' && !/<\/script/i.test(js) && !/<\/style/i.test(css))
const hash = createHash('sha256').update(js).digest('base64')
const policy = "default-src 'none'; script-src 'sha256-" + hash + "'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'"
const notices = ['../LICENSE', 'public/third-party-notices.txt'].map(path =>
  readFileSync(file(path), 'utf8').replaceAll('&', '&amp;').replaceAll('<', '&lt;')).join('\n')

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Orrery · Offline replay · Stellar testnet</title>
<style>${css}
footer { position: relative; max-width: 1100px; margin: auto; padding: 20px; line-height: 1.5; }
footer summary { cursor: pointer; }
footer pre { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13px; }
</style>
</head>
<body>
<div id="root"></div>
<footer>Offline replay. Links to the app and transaction explorers need a connection.
<details><summary>Licenses</summary><pre>${notices}</pre></details></footer>
<script>${js}</script>
</body>
</html>
`
mkdirSync(file('../target/'), { recursive: true })
const out = file('../target/orrery-replay.html')
writeFileSync(out, html)
console.log(out)
