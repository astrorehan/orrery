import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The site reads a few files from the rest of the repository at build time:
// deployments.json, chains/*.json and the hub's error codes. Only those are
// reachable from the dev server; local keys (.orrery/) never are.
const host = process.env.HOST ?? '127.0.0.1'
const shared = ['.', '../deployments.json', '../chains', '../contracts/hub/src/errors.rs']

export default defineConfig({
  base: './',
  plugins: [react()],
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
