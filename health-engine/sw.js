/**
 * Starting Strength Service Worker
 * Enables offline execution and caching for Android PWA installation
 */

const CACHE_NAME = 'ss-tracker-v5.4';
const ASSETS_TO_CACHE = [
    './',
    './index.html',
    './css/styles.css?v=5.4',
    './js/app.js?v=5.4',
    './js/store.js',
    './js/scale-dial.js',
    './js/body-analytics.js',
    './js/db.js',
    './js/audio.js',
    './js/media.js',
    './js/exercisedb.js',
    './js/plans.js',
    './js/freeexercise.js',
    './js/demos.js',
    './data/free-exercises.json',
    './js/plates.js',
    './js/library-ui.js',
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

self.addEventListener('fetch', (event) => {
    // Only cache GET requests
    if (event.request.method !== 'GET') return;
    // Leave other sites (Supabase, ExerciseDB GIFs) to the browser
    if (new URL(event.request.url).origin !== self.location.origin) return;

    event.respondWith(
        caches.match(event.request).then((cachedResponse) => {
            if (cachedResponse) {
                // Return cached response, fetch update in background
                fetch(event.request).then((networkResponse) => {
                    if (networkResponse && networkResponse.status === 200) {
                        caches.open(CACHE_NAME).then((cache) => {
                            cache.put(event.request, networkResponse);
                        });
                    }
                }).catch(() => {
                    // Ignore offline network errors
                });
                return cachedResponse;
            }

            return fetch(event.request).then((networkResponse) => {
                if (!networkResponse || networkResponse.status !== 200 || networkResponse.type !== 'basic') {
                    return networkResponse;
                }
                const responseToCache = networkResponse.clone();
                caches.open(CACHE_NAME).then((cache) => {
                    cache.put(event.request, responseToCache);
                });
                return networkResponse;
            }).catch(() => {
                // If offline and request is for page navigation, return cached index.html
                if (event.request.mode === 'navigate') {
                    return caches.match('./index.html');
                }
            });
        })
    );
});
