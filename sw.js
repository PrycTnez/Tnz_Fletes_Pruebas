/* TNZ FLETES - Service Worker
   Candidata de pruebas: 2.3.0-rc1. Para una nueva versión, cambia VERSION y sube los archivos.
   El nombre de la caché sale de VERSION; así la app instalada detecta la actualización. */
const VERSION = '2.3.0-rc1';
const CACHE = 'tnz-fletes-v' + VERSION;
const ARCHIVOS = [
  './',
  './index.html',
  './app.js',
  './styles.css',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png'
];

// Instalación: guarda todos los archivos (cache:'reload' evita copias viejas del navegador)
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c =>
      Promise.all(ARCHIVOS.map(u =>
        fetch(new Request(u, { cache: 'reload' })).then(r => {
          if (!r.ok) throw new Error('No se pudo guardar ' + u + ' (' + r.status + ')');
          return c.put(u, r);
        })
      ))
    )
  );
  // No hay skipWaiting automático: la app avisa y el usuario decide cuándo actualizar.
});

// Activación: borra cachés de versiones anteriores y toma el control
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k.startsWith('tnz-fletes-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// La página pide activar la versión nueva
self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
  if (e.data && e.data.type === 'GET_VERSION' && e.ports[0]) e.ports[0].postMessage(VERSION);
});

// Respuestas: primero la copia guardada (rápido y sin conexión); si no existe, red.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(c => c.match(req, { ignoreSearch: true })).then(hit => {
      if (hit) return hit;
      return fetch(req).catch(() =>
        req.mode === 'navigate' ? caches.open(CACHE).then(c => c.match('./index.html')) : Response.error()
      );
    })
  );
});
