// The MADAR mark rebuilt as vectors: M, graduation cap, three people, open book, orbit.
import { writeFileSync } from 'node:fs'
import sharp from 'sharp'

const mark = (ink, gold, gap) => `
  <path fill="none" stroke="${gold}" stroke-width="5" stroke-linecap="round" d="M30 92C8 108 2 122 14 128c6 3 17 2 28-2"/>
  <path fill="${ink}" d="M31 53h15l34 30 34-30h15v55h-20V82L80 108 51 82v26H31z"/>
  <path fill="${ink}" d="M80 8 134 31 80 54 26 31z"/>
  <path fill="${ink}" d="M54 45v17c8-3 18 1 26 8 8-7 18-11 26-8V45L80 56z"/>
  <path fill="none" stroke="${gold}" stroke-width="3" d="M115 34v24"/><path fill="${gold}" d="M112 57h6l2 12h-10z"/>
  <circle cx="63" cy="98" r="5.5" fill="${ink}"/><path fill="${ink}" d="M53 117c0-8 4-12 10-12s10 4 10 12z"/>
  <circle cx="97" cy="98" r="5.5" fill="${ink}"/><path fill="${ink}" d="M87 117c0-8 4-12 10-12s10 4 10 12z"/>
  <circle cx="80" cy="93" r="8.5" fill="${gold}" stroke="${gap}" stroke-width="2.5"/>
  <path fill="${gold}" stroke="${gap}" stroke-width="2.5" d="M66 122c0-13 5-19 14-19s14 6 14 19l-14 12z"/>
  <path fill="${gold}" d="M24 119c21-7 40-3 56 14 16-17 35-21 56-14l5 9c-24-7-44-2-61 17-17-19-37-24-61-17z"/>
  <path fill="${ink}" d="M19 132c24-7 44-2 61 17 17-19 37-24 61-17l4 9c-25-3-47 3-65 18-18-15-40-21-65-18z"/>
  <path fill="none" stroke="${gold}" stroke-width="5" stroke-linecap="round" d="M126 94c22-12 34-30 28-40-3-5-10-6-18-4"/>`

const svg = (vb, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}">${body}</svg>\n`
const NAVY = '#0b2a55', GOLD = '#d9a326', PAPER = '#f8f7f2'

const lockup = (ink, gap) => svg('0 0 340 166', `<g transform="translate(180 0)">${mark(ink, GOLD, gap)}</g>
  <g fill="${ink}" font-family="'IBM Plex Sans Arabic',Cairo,Tahoma,sans-serif" font-weight="700" text-anchor="middle">
  <text x="90" y="92" font-size="62" direction="rtl">مدار</text><text x="90" y="126" font-size="24" letter-spacing="7">MADAR</text></g>`)

const icon = (pad) => svg('0 0 512 512', `<rect width="512" height="512" rx="${pad ? 0 : 112}" fill="${PAPER}"/>
  <g transform="translate(${256 - 80 * (pad ? 2.3 : 2.9)} ${256 - 84 * (pad ? 2.3 : 2.9)}) scale(${pad ? 2.3 : 2.9})">${mark(NAVY, GOLD, PAPER)}</g>`)

writeFileSync('public/logo.svg', lockup(NAVY, PAPER))
writeFileSync('public/logo-dark.svg', lockup('#ffffff', NAVY))
writeFileSync('public/icon.svg', icon(false))
writeFileSync('public/favicon.svg', svg('0 0 160 160', mark(NAVY, GOLD, '#fff')))
for (const [name, size, maskable] of [['icon-192', 192], ['icon-512', 512], ['icon-maskable', 512, true], ['apple-touch-icon', 180, true]])
  await sharp(Buffer.from(icon(maskable)), { density: 200 }).resize(size, size).png().toFile(`public/${name}.png`)
