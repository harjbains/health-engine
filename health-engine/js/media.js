/**
 * Exercise demo media (GIF / short video).
 * Links and cloud uploads are plain URLs. When cloud storage isn't available, an upload
 * is kept in this device's IndexedDB and referenced as "idb:<key>".
 */

import { isExerciseDbMedia } from './exercisedb.js';
import { isFreeExerciseMedia } from './freeexercise.js';

/**
 * What an exercise shows as its demo: only its own upload or link. The old animated
 * figures ("demo:"), ExerciseDB GIFs and Free Exercise DB photos are no longer shown.
 */
export function isRetiredMedia(url) {
    const u = String(url || '');
    return u.startsWith('demo:') || isFreeExerciseMedia(u) || isExerciseDbMedia(u);
}

export function effectiveMediaUrl(ex) {
    if (!ex) return '';
    const url = ex.mediaUrl || '';
    return isRetiredMedia(url) ? '' : url;
}

const DB_NAME = 'ss_media_v1';
const STORE_NAME = 'media';
const objectUrlCache = new Map();

function openMediaDb() {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
            reject(new Error('IndexedDB not available'));
            return;
        }
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

export async function saveLocalMedia(file) {
    const db = await openMediaDb();
    const key = `m_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(file, key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
    });
    return `idb:${key}`;
}

async function readLocalMedia(key) {
    const db = await openMediaDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
    });
}

export function isLocalMedia(url) {
    return String(url || '').startsWith('idb:');
}

// Resolves a stored media reference to something an <img>/<video> can show
export async function resolveMediaSrc(url) {
    if (!url) return '';
    if (!isLocalMedia(url)) return url;
    if (objectUrlCache.has(url)) return objectUrlCache.get(url);
    const blob = await readLocalMedia(url.slice(4));
    if (!blob) return '';
    const objUrl = URL.createObjectURL(blob);
    objectUrlCache.set(url, objUrl);
    return objUrl;
}

export function guessMediaType(url, mimeType = '') {
    if (String(mimeType).startsWith('video/')) return 'video';
    if (String(mimeType).startsWith('image/')) return 'image';
    const clean = String(url || '').split('?')[0].toLowerCase();
    if (/\.(mp4|webm|mov|m4v|ogv)$/.test(clean)) return 'video';
    return 'image';
}

/**
 * Builds an <img> or looping muted <video> for an exercise's demo.
 * Returns null when the exercise has no demo.
 */
export function createMediaElement(ex, className = '') {
    const ref = effectiveMediaUrl(ex);
    if (!ref) return null;
    const type = ex.mediaType || guessMediaType(ex.mediaUrl);
    let el;
    if (type === 'video') {
        el = document.createElement('video');
        el.muted = true;
        el.loop = true;
        el.autoplay = true;
        el.playsInline = true;
        el.setAttribute('playsinline', '');
        el.setAttribute('muted', '');
    } else {
        el = document.createElement('img');
        el.alt = `${ex.name} demo`;
        el.loading = 'lazy';
        el.decoding = 'async';
    }
    el.className = className;
    el.addEventListener('error', () => {
        el.classList.add('media-broken');
    });
    resolveMediaSrc(ex.mediaUrl).then(src => {
        if (!src) {
            el.classList.add('media-broken');
            return;
        }
        el.src = src;
        if (type === 'video' && typeof el.play === 'function') {
            const p = el.play();
            if (p && typeof p.catch === 'function') p.catch(() => {});
        }
    }).catch(() => el.classList.add('media-broken'));
    return el;
}
