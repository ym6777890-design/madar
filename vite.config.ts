import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { relative } from 'node:path'
import { createHash } from 'node:crypto'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// Writes dist/sw.js with the list of built files so the app shell opens with no network.
// The app may be hosted under a sub-path (GitHub Pages: /madar/), so every path comes from `base`.
function serviceWorker(): Plugin {
  let base = '/'
  let out = 'dist'
  return {
    name: 'madar-sw',
    apply: 'build',
    configResolved(c) { base = c.base; out = c.build.outDir },
    closeBundle() {
      // static hosts without SPA rewrites serve 404.html for deep links such as /join/<token>
      copyFileSync(`${out}/index.html`, `${out}/404.html`)
      writeFileSync(`${out}/.nojekyll`, '')
      const files = (readdirSync(out, { recursive: true, withFileTypes: true }))
        .filter((f) => f.isFile() && !['sw.js', '404.html', '.nojekyll'].includes(f.name) && !/\.woff$/.test(f.name))
        .map((f) => base + relative(out, `${f.parentPath}/${f.name}`).replaceAll('\\', '/'))
      const template = readFileSync('scripts/sw.js', 'utf8')
      const version = createHash('sha256').update(files.join() + readFileSync(`${out}/index.html`) + template).digest('hex').slice(0, 10)
      writeFileSync(`${out}/sw.js`, template.replace('__BASE__', base).replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files)))
    },
  }
}

export default defineConfig({ plugins: [react(), tailwindcss(), serviceWorker()] })
