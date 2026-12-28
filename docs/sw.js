// Caches only the public app shell (same origin, static). API responses, files and audio are never cached here.
const CACHE = 'madar-015a4002a2'
const FILES = ["/madar/apple-touch-icon.png","/madar/favicon.svg","/madar/icon-192.png","/madar/icon-512.png","/madar/icon-maskable.png","/madar/icon.svg","/madar/index.html","/madar/logo-dark.svg","/madar/logo.svg","/madar/manifest.webmanifest","/madar/assets/ibm-plex-sans-arabic-arabic-400-normal-DUqkFsRK.woff2","/madar/assets/ibm-plex-sans-arabic-arabic-600-normal-COZ7JPaS.woff2","/madar/assets/ibm-plex-sans-arabic-arabic-700-normal-BfVqDLNx.woff2","/madar/assets/ibm-plex-sans-arabic-extra-400-normal-DUiIMp2E.woff2","/madar/assets/ibm-plex-sans-arabic-extra-600-normal-J54D_A4t.woff2","/madar/assets/ibm-plex-sans-arabic-extra-700-normal-CSWEZBaJ.woff2","/madar/assets/ibm-plex-sans-arabic-latin-400-normal-BBG_2nX4.woff2","/madar/assets/ibm-plex-sans-arabic-latin-600-normal-D_NW1riL.woff2","/madar/assets/ibm-plex-sans-arabic-latin-700-normal-D1aZeHhN.woff2","/madar/assets/ibm-plex-sans-arabic-latin-ext-400-normal-319YJ2Ly.woff2","/madar/assets/ibm-plex-sans-arabic-latin-ext-600-normal-ClDsScCV.woff2","/madar/assets/ibm-plex-sans-arabic-latin-ext-700-normal-DjSFKzlF.woff2","/madar/assets/index-CwZCSvQh.css","/madar/assets/index-KAYoQxGN.js"]

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('/madar/index.html', { ignoreSearch: true })))
  } else if (FILES.includes(url.pathname)) {
    e.respondWith(caches.match(url.pathname).then((hit) => hit || fetch(e.request)))
  }
})
