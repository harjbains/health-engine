/**
 * Starting Strength Service Worker
 * Enables offline execution and caching for Android PWA installation
 */

const CACHE_NAME = 'ss-tracker-v6.10';
const ASSETS_TO_CACHE = [
    './',
    './index.html',
    './css/styles.css?v=6.10',
    './js/app.js?v=6.10',
    './js/store.js',
    './js/scale-dial.js',
    './js/body-analytics.js',
    './js/db.js',
    './js/audio.js',
    './js/media.js',
    './js/demos.js',
    './js/exercisedb.js',
    './js/plans.js',
    './js/freeexercise.js',
    './data/free-exercises.json',
    './js/plates.js',
    './js/library-ui.js',
    './js/checkins.js',
    './js/checkin-ui.js',
    './js/dashboard.js',
    './js/health-import.js',
    './js/body-import.js',
    './manifest.webmanifest',
    './assets/icon-192.svg',
    './assets/icon-512.svg'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            return cache.addAll(ASSETS_TO_CACHE);
        }).then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) => {
            return Promise.all(
                keys.map((key) => {
                    if (key !== CACHE_NAME) {
                        return caches.delete(key);
                    }
                })
            );
        }).then(() => self.clients.claim())
    );
});

// Network first: always try to get the newest file, so a new release shows up
// the next time the app opens. Fall back to the cached copy when offline or
// when the network is too slow (e.g. weak signal in the gym).
const NETWORK_TIMEOUT_MS = 4000;

function fromNetwork(request) {
    // 'no-cache' makes the browser check with the server instead of using its own HTTP cache
    return fetch(request, { cache: 'no-cache' }).then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return networkResponse;
    });
}

function fromCache(request) {
    return caches.match(request).then((cached) => {
        if (cached) return cached;
        if (request.mode === 'navigate') return caches.match('./index.html');
        return undefined;
    });
}

self.addEventListener('fetch', (event) => {
    // Only cache GET requests
    if (event.request.method !== 'GET') return;
    // Leave other sites (Supabase, ExerciseDB GIFs) to the browser
    if (new URL(event.request.url).origin !== self.location.origin) return;

    const request = event.request;
    event.respondWith(new Promise((resolve) => {
        let settled = false;
        const useCache = () => fromCache(request).then((cached) => {
            if (settled) return;
            if (cached) { settled = true; resolve(cached); }
        });
        const timer = setTimeout(useCache, NETWORK_TIMEOUT_MS);
        fromNetwork(request).then((response) => {
            clearTimeout(timer);
            if (!settled) { settled = true; resolve(response); }
        }).catch(() => {
            clearTimeout(timer);
            fromCache(request).then((cached) => {
                if (settled) return;
                settled = true;
                resolve(cached || Response.error());
            });
        });
    }));
});
