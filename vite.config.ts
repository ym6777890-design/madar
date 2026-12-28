import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// Writes dist/sw.js with the list of built files so the app shell opens with no network.
function serviceWorker(): Plugin {
  return {
    name: 'madar-sw',
    apply: 'build',
    closeBundle() {
      const files = (readdirSync('dist', { recursive: true, withFileTypes: true }))
        .filter((f) => f.isFile() && f.name !== 'sw.js' && !/\.woff$/.test(f.name))
        .map((f) => '/' + `${f.parentPath}/${f.name}`.replaceAll('\\', '/').replace(/^.*?dist\//, ''))
      const template = readFileSync('scripts/sw.js', 'utf8')
      const version = createHash('sha256').update(files.join() + readFileSync('dist/index.html') + template).digest('hex').slice(0, 10)
      writeFileSync('dist/sw.js', template.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files)))
    },
  }
}

export default defineConfig({ plugins: [react(), tailwindcss(), serviceWorker()] })
