// Dev-only Vite server for tuning pages with DialKit live controls.
//
// The site itself has no build step and ships as plain static files. This
// server only exists so DialKit's "Save changes" can write tuned values back
// into source. Everything here lives under dev/, which .vercelignore keeps out
// of production, and production HTML never references any of it: the tuner
// modules are injected into pages by the dev server at request time.
//
// Run it (from the repo root):  npm --prefix dev run dev
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { dialkit } from 'dialkit/vite'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))

// Page path → dev-only DialKit module injected into that page.
const TUNERS = {
  '/404.html': '/dev/dialkit/404.dials.js',
}

function devTuners() {
  return {
    name: 'pf35:dev-tuners',
    apply: 'serve',
    transformIndexHtml(_html, ctx) {
      const src = TUNERS[ctx.path]
      if (!src) return
      return [{ tag: 'script', attrs: { type: 'module', src }, injectTo: 'body' }]
    },
  }
}

export default defineConfig({
  root: repoRoot,
  appType: 'mpa',
  cacheDir: fileURLToPath(new URL('./node_modules/.vite', import.meta.url)),
  // Only pre-bundle what the tuners import; don't crawl every page in the repo.
  optimizeDeps: { entries: ['dev/dialkit/*.js'] },
  plugins: [dialkit(), devTuners()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.CONDUCTOR_PORT) || 5173,
  },
})
