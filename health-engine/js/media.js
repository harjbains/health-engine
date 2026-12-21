/**
 * Exercise demo media (GIF / short video).
 * Links and cloud uploads are plain URLs. When cloud storage isn't available, an upload
 * is kept in this device's IndexedDB and referenced as "idb:<key>".
 */

import { isExerciseDbMedia, resolveExerciseDbGif } from './exercisedb.js';
import { isFreeExerciseMedia, freeExerciseFrames } from './freeexercise.js';

import { isDemoMedia, findDemoTemplate, createDemoSvg } from './demos.js';

const FRAME_MS = 1100;

/**
 * What an exercise shows as its demo: whatever was picked for it (an upload, a link, a
 * picture or a drawing), otherwise the matching shaded drawing with its muscles highlighted.
 */
export function effectiveMediaUrl(ex) {
    if (!ex) return '';
    const url = ex.mediaUrl || '';
    if (url) return url;
    const tpl = findDemoTemplate(ex);
    return tpl ? `demo:${tpl}` : '';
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

// Every GIF/video kept on this device, newest first: [{ ref: 'idb:<key>', type }]
export async function listLocalMedia() {
    const db = await openMediaDb();
    const items = await new Promise((resolve, reject) => {
        const out = [];
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).openCursor();
        req.onsuccess = () => {
            const cur = req.result;
            if (!cur) { resolve(out); return; }
            const blob = cur.value;
            out.push({ ref: `idb:${cur.key}`, type: guessMediaType('', blob && blob.type) });
            cur.continue();
        };
        req.onerror = () => reject(req.error);
    });
    const stamp = (ref) => Number((ref.split('_')[1]) || 0);
    return items.sort((a, b) => stamp(b.ref) - stamp(a.ref));
}

export function isLocalMedia(url) {
    return String(url || '').startsWith('idb:');
}

// Resolves a stored media reference to something an <img>/<video> can show
export async function resolveMediaSrc(url) {
    if (!url) return '';
    if (isExerciseDbMedia(url)) return resolveExerciseDbGif(url);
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
export function createMediaElement(ex, className = '', options = {}) {
    const ref = effectiveMediaUrl(ex);
    if (!ref) return null;
    if (isDemoMedia(ref)) return createDemoSvg(ref.slice(5), { className, still: options.still, label: `${ex.name} demo` });
    if (ref !== ex.mediaUrl) ex = { ...ex, mediaUrl: ref };
    if (isFreeExerciseMedia(ex.mediaUrl)) return createFrameAnimation(ex, className);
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

// Start and end photos shown in turn, so the move reads like a short animation
function createFrameAnimation(ex, className) {
    const frames = freeExerciseFrames(ex.mediaUrl);
    const el = document.createElement('img');
    el.alt = `${ex.name} demo`;
    el.decoding = 'async';
    el.className = className;
    if (!frames.length) { el.classList.add('media-broken'); return el; }
    el.addEventListener('error', () => el.classList.add('media-broken'));
    el.src = frames[0];
    const next = new Image();
    next.src = frames[1];
    let i = 0;
    let seen = false;
    let ticks = 0;
    const timer = setInterval(() => {
        ticks++;
        if (el.isConnected) seen = true;
        else if (seen || ticks > 20) { clearInterval(timer); return; }
        else return;
        if (!next.complete || !next.naturalWidth) return;
        i = 1 - i;
        el.src = frames[i];
    }, FRAME_MS);
    return el;
}
