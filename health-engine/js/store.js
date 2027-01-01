/**
 * Starting Strength Tracker - Data Store & Progression Engine
 * Local-first storage with automatic Supabase database sync (same project as Uber Engine)
 */

import { db, BODY_FIELDS } from './db.js';
import {
    PUREHIM_EXERCISES, PUREHIM_BUILTIN_NOTES, PUREHIM_ROUTINES, PUREHIM_PLAN_KEY,
    FOUR_DAY_EXERCISES, FOUR_DAY_ROUTINES, FOUR_DAY_START, FOUR_DAY_EASE_IN
} from './plans.js';
import { checkins } from './checkins.js';

const STORAGE_KEYS = {
    APP_STATE: 'ss_app_state_v1',
    SESSIONS: 'ss_sessions_v1',
    EXERCISES: 'ss_exercises_v1',
    SETTINGS: 'ss_settings_v1',
    ACTIVE_WORKOUT: 'ss_active_workout_v1',
    BODY_ENTRIES: 'ss_body_entries_v1',
    ROUTINES: 'ss_routines_v1',
    CONFIG_UPDATED_AT: 'ss_config_updated_at_v1',
    EXERCISE_IMAGES: 'ss_exercise_images_v1',
    REMOVED_IMAGES: 'ss_removed_images_v1'
};

// Exercise fields that live only in the app config (not in ss_exercises columns).
// Images are not here on purpose: see EXERCISE IMAGES in the Store.
export const EXERCISE_META_FIELDS = ['custom', 'archived', 'notes', 'minWeight', 'startFrom', 'equipment', 'restart'];

export const EQUIPMENT_TYPES = [
    { id: 'barbell', label: 'Barbell' },
    { id: 'dumbbells', label: 'Dumbbells' },
    { id: 'ez_bar', label: 'EZ bar' },
    { id: 'other', label: 'Other' }
];

const BARBELL_LIFTS = ['squat', 'bench_press', 'overhead_press', 'deadlift', 'power_clean'];

// Built-in lifts are barbell work unless changed; custom ones say what they are
export function getEquipment(ex) {
    if (!ex) return 'other';
    if (EQUIPMENT_TYPES.some(t => t.id === ex.equipment)) return ex.equipment;
    return BARBELL_LIFTS.includes(ex.id) ? 'barbell' : 'other';
}

export function getEquipmentLabel(ex) {
    const t = EQUIPMENT_TYPES.find(e => e.id === getEquipment(ex));
    return t ? t.label : 'Other';
}

export const TEXT_SCALE_MIN = 0.9;
export const TEXT_SCALE_MAX = 2.0;

// Increment of 0 is valid (e.g. bodyweight work); only fall back when missing
export function getIncrement(ex) {
    const n = Number(ex && ex.increment);
    return ex && ex.increment !== null && ex.increment !== undefined && ex.increment !== '' && Number.isFinite(n) ? n : 2.5;
}

// Lowest weight a deload / layoff can suggest (empty bar for the barbell lifts)
export function getMinWeight(ex) {
    if (ex && ex.minWeight !== null && ex.minWeight !== undefined && Number.isFinite(Number(ex.minWeight))) {
        return Number(ex.minWeight);
    }
    return ex && ex.custom ? 0 : 20;
}

export function slugify(text) {
    return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) || 'item';
}

export const DEFAULT_EXERCISES = {
    squat: {
        id: 'squat',
        name: 'Squat',
        startingWeight: 40,
        currentWeight: 40,
        increment: 2.5,
        defaultSets: 3,
        defaultReps: 5,
        consecutiveFailures: 0
    },
    overhead_press: {
        id: 'overhead_press',
        name: 'Overhead Press',
        startingWeight: 25,
        currentWeight: 25,
        increment: 1.0,
        defaultSets: 3,
        defaultReps: 5,
        consecutiveFailures: 0
    },
    deadlift: {
        id: 'deadlift',
        name: 'Deadlift',
        startingWeight: 60,
        currentWeight: 60,
        increment: 2.5,
        defaultSets: 1,
        defaultReps: 5,
        consecutiveFailures: 0
    },
    bench_press: {
        id: 'bench_press',
        name: 'Bench Press',
        startingWeight: 35,
        currentWeight: 35,
        increment: 2.5,
        defaultSets: 3,
        defaultReps: 5,
        consecutiveFailures: 0
    },
    power_clean: {
        id: 'power_clean',
        name: 'Power Clean',
        startingWeight: 30,
        currentWeight: 30,
        increment: 2.5,
        defaultSets: 5,
        defaultReps: 3,
        consecutiveFailures: 0
    }
};

export const DEFAULT_SETTINGS = {
    extraLargeText: false,
    restTimerSeconds: 180,
    deloadPercentage: 10,
    maxFailuresBeforeDeload: 3,
    soundEnabled: true,
    vibrateEnabled: true,
    units: 'kg',
    bodyWeightUnit: 'kg',    // 'kg' | 'lbs' | 'st_lb'
    bodyMeasureUnit: 'in',   // 'cm' | 'in' (saved readings are always cm)
    inchesDefault: true,     // false or missing in settings saved before v6.9, when cm was the default
    textScale: 1,            // 0.9 – 2.0, multiplies every font size
    theme: 'light',          // 'light' | 'dark'
    showExerciseMedia: true  // show the exercise GIF/video during a workout
};

// Settings saved before v6.9 hold 'cm' only because it was the default, so they move to inches once.
// Choosing cm after that is kept.
function withDefaultSettings(saved) {
    const settings = { ...DEFAULT_SETTINGS, ...saved };
    if (!saved || !saved.inchesDefault) {
        settings.bodyMeasureUnit = 'in';
        settings.inchesDefault = true;
    }
    return settings;
}

export const WORKOUT_TEMPLATES = {
    A: {
        id: 'A',
        name: 'Workout A',
        exercises: ['squat', 'bench_press', 'deadlift']
    },
    B: {
        id: 'B',
        name: 'Workout B',
        exercises: ['squat', 'overhead_press', 'deadlift']
    }
};

function buildDefaultRoutines(exercises = DEFAULT_EXERCISES) {
    return Object.values(WORKOUT_TEMPLATES).map(tpl => ({
        id: tpl.id,
        name: tpl.name,
        archived: false,
        exercises: tpl.exercises.map(exId => {
            const ex = exercises[exId] || DEFAULT_EXERCISES[exId];
            return { exerciseId: exId, sets: ex.defaultSets, reps: ex.defaultReps };
        })
    }));
}

class Store {
    constructor() {
        this.syncStatus = 'idle'; // idle | syncing | synced | offline | setup_needed | signin_needed | error
        this.syncMessage = 'Connecting...';
        this.lastSyncedAt = null;
        this._syncListeners = new Set();
        this.checkinsInCloud = false; // true once check-ins have synced to the private table
        checkins.onChange(() => this._queueCheckinSync());
        this.init();
    }

    onSyncChange(listener) {
        this._syncListeners.add(listener);
        return () => this._syncListeners.delete(listener);
    }

    setSyncStatus(status, message, dataChanged = false) {
        this.syncStatus = status;
        this.syncMessage = message;
        if (status === 'synced') {
            this.lastSyncedAt = new Date().toISOString();
        }
        this._syncListeners.forEach(fn => {
            try {
                fn({ status, message, lastSyncedAt: this.lastSyncedAt, dataChanged });
            } catch (e) {
                console.warn('Sync listener error:', e);
            }
        });
    }

    getSyncInfo() {
        return {
            status: this.syncStatus,
            message: this.syncMessage,
            lastSyncedAt: this.lastSyncedAt
        };
    }

    _isBrowserRuntime() {
        return typeof window !== 'undefined' && !(typeof process !== 'undefined' && process.versions && process.versions.node);
    }

    async _runCloudOp(opFn) {
        if (!this._isBrowserRuntime()) return;
        try {
            const res = await opFn();
            if (!res) return;
            if (res.status === 'ok') {
                this.setSyncStatus('synced', 'Saved to Supabase');
            } else if (res.status === 'setup_needed') {
                this.setSyncStatus('setup_needed', 'Run starting_strength_supabase.sql in Supabase');
            } else if (res.status === 'signin_needed') {
                this.setSyncStatus('signin_needed', 'Saved on this device. Sign in below to sync');
            } else if (res.status === 'offline') {
                this.setSyncStatus('offline', 'Offline (saved locally)');
            } else if (res.status === 'error') {
                this.setSyncStatus('error', res.error || 'Sync failed (saved locally)');
            }
        } catch (err) {
            console.warn('Background cloud sync error:', err);
            this.setSyncStatus('offline', 'Offline (saved locally)');
        }
    }

    async syncFromCloud() {
        if (!this._isBrowserRuntime()) return { status: 'offline' };
        this.setSyncStatus('syncing', 'Syncing with Supabase...');

        try {
            const res = await db.fetchAllData();
            if (res.status !== 'ok') {
                if (res.status === 'setup_needed') {
                    this.setSyncStatus('setup_needed', 'Run starting_strength_supabase.sql in Supabase');
                } else if (res.status === 'signin_needed') {
                    this.setSyncStatus('signin_needed', 'Your data is private. Sign in below to sync');
                } else if (res.status === 'offline') {
                    this.setSyncStatus('offline', 'Offline (using local data)');
                } else {
                    this.setSyncStatus('error', res.error || 'Database error');
                }
                return res;
            }

            let dataChanged = false;

            // 1. Merge sessions by id (cloud + any unsynced local sessions)
            const cloudSessions = res.sessions || [];
            const cloudMap = new Map(cloudSessions.map(s => [s.id, s]));
            const localOnlySessions = this.sessions.filter(s => !cloudMap.has(s.id));

            // Push any local sessions not yet in Supabase
            this._needsRoutineSql = false;
            for (const localSess of localOnlySessions) {
                const pushRes = await db.upsertSession(localSess);
                if (pushRes && pushRes.status === 'setup_needed') this._needsRoutineSql = true;
            }

            // Combined session list
            const mergedMap = new Map();
            cloudSessions.forEach(s => mergedMap.set(s.id, s));
            localOnlySessions.forEach(s => mergedMap.set(s.id, s));
            const mergedSessions = Array.from(mergedMap.values()).sort(
                (a, b) => new Date(b.date) - new Date(a.date)
            );

            if (JSON.stringify(mergedSessions) !== JSON.stringify(this.sessions)) {
                this.sessions = mergedSessions;
                this.saveSessions();
                dataChanged = true;
            }

            // 2. Sync exercises
            const cloudExercises = res.exercises || {};
            const cloudExKeys = Object.keys(cloudExercises);
            if (cloudExKeys.length === 0) {
                // First time setup: seed Supabase with local exercises
                const seedRes = await db.upsertExercises(this.exercises);
                if (seedRes.status === 'signin_needed') {
                    // Signed in, but the database belongs to a different login
                    this.setSyncStatus('signin_needed', 'This login doesn\'t own the data. Sign in with the owner\'s email');
                    return seedRes;
                }
            } else if (localOnlySessions.length > 0) {
                // Local has newer offline workouts; push updated local weights up
                await db.upsertExercises(this.exercises);
            } else {
                // Pull cloud exercises (preserving any defaults for missing keys)
                const mergedEx = { ...JSON.parse(JSON.stringify(DEFAULT_EXERCISES)), ...this.exercises };
                cloudExKeys.forEach(id => {
                    mergedEx[id] = { ...mergedEx[id], ...cloudExercises[id] };
                });
                // A lift restarted at a new weight keeps it until its first session
                Object.values(mergedEx).forEach(ex => {
                    if (ex.restart && !this.getLastExercisePerformance(ex.id)) {
                        ex.currentWeight = Number(ex.restart.weight);
                        ex.consecutiveFailures = 0;
                    }
                });
                if (JSON.stringify(mergedEx) !== JSON.stringify(this.exercises)) {
                    this.exercises = mergedEx;
                    this.saveExercises();
                    dataChanged = true;
                }
            }

            // Plan exercises this device added that the cloud doesn't have yet
            if (cloudExKeys.length > 0) {
                for (const id of Object.keys(FOUR_DAY_EXERCISES)) {
                    if (!cloudExercises[id] && this.exercises[id]) await db.upsertExercise(this.exercises[id]);
                }
            }

            // 3. Sync settings
            if (!res.settings) {
                await db.upsertSettings(this.settings);
            } else {
                const mergedSettings = {
                    ...DEFAULT_SETTINGS,
                    ...res.settings,
                    // Preserve local body unit preferences (not stored in legacy ss_settings columns)
                    bodyWeightUnit: this.settings.bodyWeightUnit || DEFAULT_SETTINGS.bodyWeightUnit,
                    bodyMeasureUnit: this.settings.bodyMeasureUnit || DEFAULT_SETTINGS.bodyMeasureUnit,
                    // Text size & demo toggle sync through ss_app_config instead
                    textScale: this.settings.textScale || DEFAULT_SETTINGS.textScale,
                    theme: this.settings.theme || DEFAULT_SETTINGS.theme,
                    showExerciseMedia: this.settings.showExerciseMedia !== false
                };
                if (JSON.stringify(mergedSettings) !== JSON.stringify(this.settings)) {
                    this.settings = mergedSettings;
                    this.saveSettings();
                    dataChanged = true;
                }
            }

            // 4. Sync body measurements (if ss_body_measurements table is available)
            if (Array.isArray(res.bodyEntries)) {
                const cloudBodyMap = new Map(res.bodyEntries.map(e => [e.id, e]));
                // Missing from the cloud, or changed here while it couldn't be reached
                const localOnlyBody = this.bodyEntries.filter(e => !cloudBodyMap.has(e.id)
                    || new Date(e.updatedAt || 0) > new Date(cloudBodyMap.get(e.id).updatedAt || 0));
                for (const localEntry of localOnlyBody) {
                    // Imported figures stay here, and sending the day must not blank the cloud's own reading
                    const cloudEntry = cloudBodyMap.get(localEntry.id) || {};
                    const inCloud = (localEntry.phoneOnly || []).filter(f => cloudEntry[f] !== null && cloudEntry[f] !== undefined);
                    const sent = { ...localEntry };
                    if (inCloud.length) {
                        inCloud.forEach(f => { sent[f] = cloudEntry[f]; });
                        sent.phoneOnly = localEntry.phoneOnly.filter(f => !inCloud.includes(f));
                    }
                    await db.upsertBodyEntry(sent);
                }

                const mergedBodyMap = new Map();
                res.bodyEntries.forEach(e => mergedBodyMap.set(e.id, e));
                this.bodyEntries.forEach(localEntry => {
                    const cloudEntry = mergedBodyMap.get(localEntry.id);
                    if (!cloudEntry || new Date(localEntry.updatedAt || 0) > new Date(cloudEntry.updatedAt || 0)) {
                        mergedBodyMap.set(localEntry.id, localEntry);
                    } else if (localEntry.phoneOnly) {
                        // The cloud copy is newer but never had the imported figures: put them back
                        const merged = { ...cloudEntry };
                        const held = localEntry.phoneOnly.filter(f => merged[f] === null || merged[f] === undefined);
                        held.forEach(f => { merged[f] = localEntry[f]; });
                        if (held.length) merged.phoneOnly = held;
                        mergedBodyMap.set(localEntry.id, merged);
                    }
                });
                const mergedBody = Array.from(mergedBodyMap.values()).sort((a, b) =>
                    String(b.date).localeCompare(String(a.date))
                );
                if (JSON.stringify(mergedBody) !== JSON.stringify(this.bodyEntries)) {
                    this.bodyEntries = mergedBody;
                    this.saveBodyEntries();
                    dataChanged = true;
                }
            }

            // 5. Routines, custom exercise details (GIFs, notes) and text size
            const configRes = await this._syncConfig();
            if (configRes.changed) dataChanged = true;

            // 6. Check-ins, only when signed in
            const checkinRes = await this._syncCheckins();
            if (checkinRes.changed) dataChanged = true;

            if (configRes.status === 'setup_needed' || this._needsRoutineSql) {
                this.setSyncStatus('setup_needed', 'Run custom_routines_supabase.sql in Supabase to sync routines', dataChanged);
                return { status: 'ok', dataChanged };
            }

            this.setSyncStatus('synced', 'Synced with Supabase', dataChanged);
            return { status: 'ok', dataChanged };
        } catch (err) {
            console.warn('Cloud sync failed:', err);
            this.setSyncStatus('offline', 'Offline (using local data)');
            return { status: 'offline' };
        }
    }

    // Never sent without a login. The table itself only exists once it is owner-only.
    async _syncCheckins() {
        this.checkinsInCloud = false;
        if (!(await db.getUserEmail())) return { status: 'signin_needed', changed: false };
        const res = await db.fetchCheckins();
        if (res.status !== 'ok') return { status: res.status, changed: false };
        const { changed, toPush } = checkins.mergeRows(res.rows);
        const pushRes = await db.upsertCheckins(toPush);
        this.checkinsInCloud = pushRes.status === 'ok';
        return { status: pushRes.status, changed };
    }

    // Shortly after the last answer, so a check-in is one upload rather than ten
    _queueCheckinSync() {
        if (!this._isBrowserRuntime()) return;
        clearTimeout(this._checkinTimer);
        this._checkinTimer = setTimeout(async () => {
            try {
                const res = await this._syncCheckins();
                if (res.changed) this.setSyncStatus('synced', 'Synced with Supabase', true);
            } catch (e) {
                console.warn('Check-ins will sync later:', e);
            }
        }, 1500);
    }

    getUserEmail() {
        return db.getUserEmail();
    }

    async signIn(email, password) {
        const res = await db.signIn(email, password);
        if (res.status === 'ok') await this.syncFromCloud();
        return res;
    }

    async signOut() {
        await db.signOut();
        this.checkinsInCloud = false;
        await this.syncFromCloud();
    }

    init() {
        // Load or initialize exercises
        const storedExercises = localStorage.getItem(STORAGE_KEYS.EXERCISES);
        if (storedExercises) {
            try {
                this.exercises = JSON.parse(storedExercises);
            } catch (e) {
                console.error("Error parsing exercises, resetting to defaults", e);
                this.exercises = JSON.parse(JSON.stringify(DEFAULT_EXERCISES));
                this.saveExercises();
            }
        } else {
            this.exercises = JSON.parse(JSON.stringify(DEFAULT_EXERCISES));
            this.saveExercises();
        }
        this._startImageRecord();

        // Load or initialize settings
        const storedSettings = localStorage.getItem(STORAGE_KEYS.SETTINGS);
        if (storedSettings) {
            try {
                this.settings = withDefaultSettings(JSON.parse(storedSettings));
                // Default to compact mode as requested by user
                this.settings.extraLargeText = false;
                this.saveSettings();
            } catch (e) {
                this.settings = { ...DEFAULT_SETTINGS };
                this.saveSettings();
            }
        } else {
            this.settings = { ...DEFAULT_SETTINGS };
            this.saveSettings();
        }

        // Load sessions history
        const storedSessions = localStorage.getItem(STORAGE_KEYS.SESSIONS);
        if (storedSessions) {
            try {
                this.sessions = JSON.parse(storedSessions);
            } catch (e) {
                console.error("Error parsing sessions, initializing empty", e);
                this.sessions = [];
                this.saveSessions();
            }
        } else {
            this.sessions = [];
            this.saveSessions();
        }

        // Load active in-progress workout if any
        const storedActive = localStorage.getItem(STORAGE_KEYS.ACTIVE_WORKOUT);
        if (storedActive) {
            try {
                this.activeWorkout = JSON.parse(storedActive);
            } catch (e) {
                this.activeWorkout = null;
                localStorage.removeItem(STORAGE_KEYS.ACTIVE_WORKOUT);
            }
        } else {
            this.activeWorkout = null;
        }

        // Load routines (Workout A / B are the starting point; fully editable)
        const storedRoutines = localStorage.getItem(STORAGE_KEYS.ROUTINES);
        this.routines = null;
        if (storedRoutines) {
            try {
                const parsed = JSON.parse(storedRoutines);
                if (Array.isArray(parsed) && parsed.length > 0) this.routines = parsed;
            } catch (e) {
                this.routines = null;
            }
        }
        if (!this.routines) {
            this.routines = buildDefaultRoutines(this.exercises);
            this.saveRoutines(false);
        }
        this.configUpdatedAt = localStorage.getItem(STORAGE_KEYS.CONFIG_UPDATED_AT) || null;
        this.addPlanOnce();
        this.addFourDayPlan();

        // Load body measurements history
        const storedBody = localStorage.getItem(STORAGE_KEYS.BODY_ENTRIES);
        if (storedBody) {
            try {
                this.bodyEntries = JSON.parse(storedBody);
                if (!Array.isArray(this.bodyEntries)) this.bodyEntries = [];
            } catch (e) {
                this.bodyEntries = [];
                this.saveBodyEntries();
            }
        } else {
            this.bodyEntries = [];
            this.saveBodyEntries();
        }
    }

    saveBodyEntries() {
        localStorage.setItem(STORAGE_KEYS.BODY_ENTRIES, JSON.stringify(this.bodyEntries));
    }

    // =========================================================================
    // EXERCISE IMAGES – protected
    // Which image each exercise shows is kept in its own record: { id: { url, type, at } }.
    // Only setExerciseImage() changes it, and only the exercise editor calls that. The mediaUrl
    // on an exercise is a copy, refreshed on every save, so sync, app updates, a restored
    // backup or a data reset can't replace or remove an image. An empty url means the user
    // removed the image. Between devices, the user's newest choice for each exercise wins.
    // =========================================================================

    // Always read from storage, so another open tab's change is never written over
    _readImages() {
        try {
            const data = JSON.parse(localStorage.getItem(STORAGE_KEYS.EXERCISE_IMAGES) || '{}');
            return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
        } catch (e) {
            return {};
        }
    }

    _writeImages(images) {
        localStorage.setItem(STORAGE_KEYS.EXERCISE_IMAGES, JSON.stringify(images));
    }

    // v6.5 starts with no images, as Harj asked. The earlier choices are noted under
    // REMOVED_IMAGES (the files stay on the phone too), so they can be brought back.
    _startImageRecord() {
        if (localStorage.getItem(STORAGE_KEYS.EXERCISE_IMAGES) === null) {
            const old = {};
            Object.values(this.exercises).forEach(ex => {
                if (ex.mediaUrl) old[ex.id] = { url: ex.mediaUrl, type: ex.mediaType || '' };
            });
            if (localStorage.getItem(STORAGE_KEYS.REMOVED_IMAGES) === null) {
                localStorage.setItem(STORAGE_KEYS.REMOVED_IMAGES, JSON.stringify({ at: Date.now(), images: old }));
            }
            this._writeImages({});
        }
        this.saveExercises();
    }

    // When the old images were cleared on this device (ms)
    getImagesClearedAt() {
        try {
            return Number(JSON.parse(localStorage.getItem(STORAGE_KEYS.REMOVED_IMAGES)).at) || 0;
        } catch (e) {
            return 0;
        }
    }

    _applyImages() {
        const images = this._readImages();
        Object.values(this.exercises).forEach(ex => {
            const img = images[ex.id];
            ex.mediaUrl = (img && img.url) || '';
            ex.mediaType = (img && img.url && img.type) || '';
        });
    }

    // The user picked, replaced or (empty url) removed an exercise's image
    setExerciseImage(id, url, type = '') {
        const images = this._readImages();
        const prev = images[id];
        if (((prev && prev.url) || '') === (url || '')) return;
        images[id] = { url: url || '', type: url ? type : '', at: Math.max(Date.now(), ((prev && prev.at) || 0) + 1) };
        this._writeImages(images);
    }

    // Takes in images from the cloud or a backup. Only a newer choice by the user counts.
    // Returns true when this device knows something the other copy doesn't.
    _mergeImages(incoming) {
        const other = incoming && typeof incoming === 'object' ? incoming : {};
        const images = this._readImages();
        let changed = false;
        Object.entries(other).forEach(([id, img]) => {
            if (!img || typeof img.url !== 'string' || !Number(img.at)) return;
            // "idb:" files exist only on the device that saved them
            if (img.url.startsWith('idb:')) return;
            if (images[id] && images[id].at >= img.at) return;
            images[id] = { url: img.url, type: img.type || '', at: img.at };
            changed = true;
        });
        if (changed) {
            this._writeImages(images);
            this.saveExercises();
        }
        return Object.entries(images).some(([id, img]) => !other[id] || !(other[id].at >= img.at));
    }

    saveExercises() {
        this._applyImages();
        localStorage.setItem(STORAGE_KEYS.EXERCISES, JSON.stringify(this.exercises));
    }

    // Makes sure the PureHim 6-day plan is present (fixed ids, so it is never duplicated and a
    // deleted day, which is archived, stays deleted). Once per device, it also retires Workout A/B:
    // they are archived, not removed, so their history and lift weights are kept.
    addPlanOnce() {
        const changed = this.addPureHimPlan();
        const flagKey = 'ss_plans_added_v1';
        let done = [];
        try { done = JSON.parse(localStorage.getItem(flagKey) || '[]'); } catch (e) { done = []; }
        if (done.includes('purehim_replace_ab_v1')) return changed;
        const plan = this.routines.filter(r => r.id.startsWith('r_purehim_') && !r.archived);
        let retired = false;
        if (plan.length) {
            this.routines.forEach(r => {
                if ((r.id === 'A' || r.id === 'B') && !r.archived) { r.archived = true; retired = true; }
            });
            // plan days first, in Mon–Sat order
            const rest = this.routines.filter(r => !r.id.startsWith('r_purehim_'));
            this.routines = [...this.routines.filter(r => r.id.startsWith('r_purehim_')), ...rest];
            this.saveRoutines();
        }
        done.push(PUREHIM_PLAN_KEY, 'purehim_replace_ab_v1');
        localStorage.setItem(flagKey, JSON.stringify(done));
        return changed || retired;
    }

    addPureHimPlan() {
        let changed = false;
        Object.entries(PUREHIM_EXERCISES).forEach(([id, f]) => {
            if (this.exercises[id]) return;
            const ex = {
                id, name: f.name, startingWeight: 0, currentWeight: 0,
                increment: f.increment, defaultSets: 3, defaultReps: 12, consecutiveFailures: 0,
                custom: true, archived: false, notes: f.notes || '', mediaUrl: '', mediaType: '',
                startFrom: 'last', equipment: f.equipment, minWeight: 0
            };
            this.exercises[id] = ex;
            this._runCloudOp(() => db.upsertExercise(ex));
            changed = true;
        });
        Object.entries(PUREHIM_BUILTIN_NOTES).forEach(([id, notes]) => {
            const ex = this.exercises[id];
            if (ex && !ex.notes) { ex.notes = notes; changed = true; }
        });
        PUREHIM_ROUTINES.forEach(r => {
            if (this.routines.some(x => x.id === r.id)) return;
            this.routines.push({
                id: r.id, name: r.name, archived: false,
                exercises: r.exercises.filter(([exId]) => this.exercises[exId]).map(([exerciseId, sets, reps]) => ({ exerciseId, sets, reps }))
            });
            changed = true;
        });
        if (changed) {
            this.saveExercises();
            this.saveRoutines();
        }
        return changed;
    }

    // Adds the 4-day plan and archives the PureHim days (their history is kept). Only when the
    // plan isn't there yet, so later edits, deletes and un-archiving are left alone. It doesn't
    // mark the config as changed: _syncConfig compares with the cloud first, so a device opened
    // later can't write the default plan over edits made on another one.
    addFourDayPlan() {
        const missing = FOUR_DAY_ROUTINES.filter(r => !this.routines.some(x => x.id === r.id));
        if (!missing.length) return false;
        const purehimNotes = { ...PUREHIM_BUILTIN_NOTES };
        Object.entries(PUREHIM_EXERCISES).forEach(([id, f]) => { purehimNotes[id] = f.notes; });

        Object.entries(FOUR_DAY_EXERCISES).forEach(([id, f]) => {
            const restart = { at: FOUR_DAY_START, weight: f.weight, hold: f.hold || 0 };
            const ex = this.exercises[id];
            if (ex) {
                ex.archived = false;
                ex.restart = restart;
                ex.startFrom = f.auto ? 'progression' : 'last';
                // the user's own notes stay
                if (!ex.notes || ex.notes === purehimNotes[id]) ex.notes = f.notes;
                if (!this.getLastExercisePerformance(id)) {
                    ex.currentWeight = f.weight;
                    ex.consecutiveFailures = 0;
                }
                return;
            }
            this.exercises[id] = {
                id, name: f.name, startingWeight: f.weight, currentWeight: f.weight,
                increment: f.increment, defaultSets: 3, defaultReps: 10, consecutiveFailures: 0,
                custom: true, archived: false, notes: f.notes, mediaUrl: '', mediaType: '',
                startFrom: f.auto ? 'progression' : 'last', equipment: f.equipment,
                minWeight: f.equipment === 'barbell' ? 20 : 0, restart
            };
        });

        const added = missing.map(r => ({
            id: r.id, name: r.name, archived: false, easeIn: FOUR_DAY_EASE_IN,
            exercises: r.exercises.map(([exerciseId, sets, reps]) => ({ exerciseId, sets, reps }))
        }));
        this.routines.forEach(r => { if (r.id.startsWith('r_purehim_')) r.archived = true; });
        this.routines = [...added, ...this.routines];
        this.saveExercises();
        this.saveRoutines(false);
        return true;
    }

    // Sets to do for a routine's exercise: at most 2 while the routine is being eased into
    getRoutineSets(routine, item) {
        return this.isEasingIn(routine) ? Math.min(2, Number(item.sets) || 2) : item.sets;
    }

    isEasingIn(routine) {
        return Boolean(routine && routine.easeIn) &&
            this.sessions.filter(s => s.workoutType === routine.id).length < routine.easeIn;
    }

    saveRoutines(touch = true) {
        localStorage.setItem(STORAGE_KEYS.ROUTINES, JSON.stringify(this.routines));
        if (touch) this._touchConfig();
    }

    // =========================================================================
    // APP CONFIG (routines, exercise GIFs/notes, text size) – synced as one JSON row
    // =========================================================================

    getConfigSnapshot() {
        const exerciseMeta = {};
        Object.values(this.exercises).forEach(ex => {
            const meta = {};
            EXERCISE_META_FIELDS.forEach(f => {
                if (ex[f] !== undefined) meta[f] = ex[f];
            });
            exerciseMeta[ex.id] = meta;
        });
        return {
            version: 1,
            routines: this.routines,
            exerciseMeta,
            exerciseImages: this._readImages(),
            textScale: this.settings.textScale || 1,
            theme: this.settings.theme === 'dark' ? 'dark' : 'light',
            showExerciseMedia: this.settings.showExerciseMedia !== false
        };
    }

    applyConfigSnapshot(data) {
        if (!data || typeof data !== 'object') return;
        if (Array.isArray(data.routines) && data.routines.length > 0) {
            this.routines = data.routines;
            localStorage.setItem(STORAGE_KEYS.ROUTINES, JSON.stringify(this.routines));
        }
        if (data.exerciseMeta && typeof data.exerciseMeta === 'object') {
            Object.entries(data.exerciseMeta).forEach(([id, meta]) => {
                if (!this.exercises[id]) return;
                const prev = this.exercises[id];
                const next = { ...prev };
                EXERCISE_META_FIELDS.forEach(f => { delete next[f]; });
                this.exercises[id] = { ...next, ...meta };
            });
            this.saveExercises();
        }
        if (data.textScale) this.settings.textScale = this.clampTextScale(data.textScale);
        if (data.theme === 'dark' || data.theme === 'light') this.settings.theme = data.theme;
        if (data.showExerciseMedia !== undefined) this.settings.showExerciseMedia = data.showExerciseMedia !== false;
        this.saveSettings();
    }

    _touchConfig() {
        this.configUpdatedAt = new Date().toISOString();
        localStorage.setItem(STORAGE_KEYS.CONFIG_UPDATED_AT, this.configUpdatedAt);
        this._runCloudOp(() => this._pushConfig());
    }

    // Saving replaces the whole cloud row, so first take in any newer images it holds
    async _pushConfig() {
        const res = await db.fetchConfig();
        if (res.status !== 'ok') return res;
        if (res.config && res.config.data) this._mergeImages(res.config.data.exerciseImages);
        return db.upsertConfig(this.getConfigSnapshot(), this.configUpdatedAt);
    }

    async _syncConfig() {
        const res = await db.fetchConfig();
        if (res.status !== 'ok') return { status: res.status, changed: false };
        if (!res.config) {
            // Nothing in the cloud yet: seed it with this device's setup
            const stamp = this.configUpdatedAt || new Date().toISOString();
            await db.upsertConfig(this.getConfigSnapshot(), stamp);
            return { status: 'ok', changed: false };
        }
        const cloudTime = new Date(res.config.updatedAt || 0).getTime();
        const localTime = new Date(this.configUpdatedAt || 0).getTime();
        const before = JSON.stringify(this.getConfigSnapshot());
        const cloudMissesImages = this._mergeImages(res.config.data && res.config.data.exerciseImages);
        if (cloudTime > localTime) {
            this.applyConfigSnapshot(res.config.data);
            this.configUpdatedAt = res.config.updatedAt;
            localStorage.setItem(STORAGE_KEYS.CONFIG_UPDATED_AT, this.configUpdatedAt);
            // put this device's images back into the cloud copy too
            if (cloudMissesImages) this._touchConfig();
            // an older copy from another device may predate the plan: add it back
            this.addPureHimPlan();
            if (this.addFourDayPlan()) this._touchConfig();
            return { status: 'ok', changed: before !== JSON.stringify(this.getConfigSnapshot()) };
        }
        if (localTime > cloudTime) {
            await db.upsertConfig(this.getConfigSnapshot(), this.configUpdatedAt);
        } else if (cloudMissesImages || !FOUR_DAY_ROUTINES.every(r =>
            ((res.config.data && res.config.data.routines) || []).some(x => x.id === r.id))) {
            this._touchConfig();
        }
        return { status: 'ok', changed: before !== JSON.stringify(this.getConfigSnapshot()) };
    }

    clampTextScale(val) {
        const n = Number(val);
        if (!Number.isFinite(n)) return 1;
        return Math.min(TEXT_SCALE_MAX, Math.max(TEXT_SCALE_MIN, Math.round(n * 100) / 100));
    }

    setTextScale(val) {
        this.settings.textScale = this.clampTextScale(val);
        this.saveSettings();
        this._touchConfig();
        return this.settings.textScale;
    }

    setTheme(theme) {
        this.settings.theme = theme === 'dark' ? 'dark' : 'light';
        this.saveSettings();
        this._touchConfig();
    }

    setShowExerciseMedia(show) {
        this.settings.showExerciseMedia = Boolean(show);
        this.saveSettings();
        this._touchConfig();
    }

    // =========================================================================
    // EXERCISE LIBRARY
    // =========================================================================

    getLibraryExercises() {
        return Object.values(this.exercises)
            .filter(ex => !ex.archived)
            .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    }

    createExercise(fields) {
        const name = String(fields.name || '').trim();
        if (!name) throw new Error('Exercise name is required');
        let id = 'custom_' + slugify(name);
        while (this.exercises[id]) id = 'custom_' + slugify(name) + '_' + Math.random().toString(36).slice(2, 6);
        const weight = Math.max(0, Number(fields.currentWeight ?? fields.startingWeight) || 0);
        const ex = {
            id,
            name,
            startingWeight: weight,
            currentWeight: weight,
            increment: getIncrement(fields),
            defaultSets: Math.max(1, parseInt(fields.defaultSets, 10) || 3),
            defaultReps: Math.max(1, parseInt(fields.defaultReps, 10) || 10),
            consecutiveFailures: 0,
            custom: true,
            archived: false,
            notes: fields.notes || '',
            startFrom: fields.startFrom === 'progression' ? 'progression' : 'last',
            equipment: EQUIPMENT_TYPES.some(t => t.id === fields.equipment) ? fields.equipment : 'other',
            minWeight: Number(fields.minWeight) || 0
        };
        this.exercises[id] = ex;
        if (fields.mediaUrl) this.setExerciseImage(id, fields.mediaUrl, fields.mediaType);
        this.saveExercises();
        this._runCloudOp(() => db.upsertExercise(ex));
        this._touchConfig();
        return ex;
    }

    // Edit any exercise (built-in or custom), including its notes. Pass mediaUrl only when the
    // user changed the image; without it the image is left alone.
    saveExerciseDetails(id, fields) {
        const ex = this.exercises[id];
        if (!ex) return null;
        const next = { ...ex };
        if (fields.name !== undefined && String(fields.name).trim()) next.name = String(fields.name).trim();
        if (fields.defaultSets !== undefined) next.defaultSets = Math.max(1, parseInt(fields.defaultSets, 10) || next.defaultSets);
        if (fields.defaultReps !== undefined) next.defaultReps = Math.max(1, parseInt(fields.defaultReps, 10) || next.defaultReps);
        if (fields.increment !== undefined) next.increment = getIncrement(fields);
        if (fields.currentWeight !== undefined && Number.isFinite(Number(fields.currentWeight))) {
            next.currentWeight = Math.max(0, Number(fields.currentWeight));
            if (next.restart) next.restart = { ...next.restart, weight: next.currentWeight };
        }
        if (fields.minWeight !== undefined && Number.isFinite(Number(fields.minWeight))) next.minWeight = Math.max(0, Number(fields.minWeight));
        if (fields.equipment !== undefined && EQUIPMENT_TYPES.some(t => t.id === fields.equipment)) next.equipment = fields.equipment;
        ['notes', 'startFrom'].forEach(f => {
            if (fields[f] !== undefined) next[f] = fields[f] || '';
        });
        if (fields.mediaUrl !== undefined) this.setExerciseImage(id, fields.mediaUrl, fields.mediaType);
        this.exercises[id] = next;
        this.saveExercises();
        this._runCloudOp(() => db.upsertExercise(next));
        this._touchConfig();
        return next;
    }

    // Hides the exercise from the library and routines; history is kept
    archiveExercise(id) {
        const ex = this.exercises[id];
        if (!ex) return;
        ex.archived = true;
        this.saveExercises();
        this.routines.forEach(r => {
            r.exercises = r.exercises.filter(item => item.exerciseId !== id);
        });
        this.saveRoutines();
    }

    // =========================================================================
    // ROUTINES
    // =========================================================================

    getRoutines(includeArchived = false) {
        return this.routines.filter(r => includeArchived || !r.archived);
    }

    getRoutine(id) {
        return this.routines.find(r => r.id === id) || null;
    }

    getRoutineName(id) {
        const r = this.getRoutine(id);
        if (r) return r.name;
        return id ? `Workout ${id}` : 'Workout';
    }

    saveRoutine(routine) {
        const name = String(routine.name || '').trim() || 'New Workout';
        const items = (routine.exercises || [])
            .filter(item => this.exercises[item.exerciseId])
            .map(item => ({
                exerciseId: item.exerciseId,
                sets: Math.max(1, parseInt(item.sets, 10) || this.exercises[item.exerciseId].defaultSets || 3),
                reps: Math.max(1, parseInt(item.reps, 10) || this.exercises[item.exerciseId].defaultReps || 5)
            }));
        let existing = routine.id ? this.getRoutine(routine.id) : null;
        if (existing) {
            existing.name = name;
            existing.exercises = items;
            existing.archived = false;
        } else {
            let id = 'r_' + slugify(name);
            while (this.getRoutine(id)) id = 'r_' + slugify(name) + '_' + Math.random().toString(36).slice(2, 6);
            existing = { id, name, archived: false, exercises: items };
            this.routines.push(existing);
        }
        this.saveRoutines();
        return existing;
    }

    // Archived rather than removed so old sessions still show the routine's name
    deleteRoutine(id) {
        const r = this.getRoutine(id);
        if (!r) return;
        if (this.getRoutines().length <= 1) throw new Error('Keep at least one routine');
        r.archived = true;
        this.saveRoutines();
    }

    moveRoutine(id, direction) {
        const active = this.getRoutines();
        const idx = active.findIndex(r => r.id === id);
        const target = active[idx + direction];
        if (idx < 0 || !target) return;
        const a = this.routines.indexOf(active[idx]);
        const b = this.routines.indexOf(target);
        [this.routines[a], this.routines[b]] = [this.routines[b], this.routines[a]];
        this.saveRoutines();
    }

    saveSettings() {
        localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(this.settings));
    }

    saveSessions() {
        localStorage.setItem(STORAGE_KEYS.SESSIONS, JSON.stringify(this.sessions));
    }

    saveActiveWorkout() {
        if (this.activeWorkout) {
            localStorage.setItem(STORAGE_KEYS.ACTIVE_WORKOUT, JSON.stringify(this.activeWorkout));
        } else {
            localStorage.removeItem(STORAGE_KEYS.ACTIVE_WORKOUT);
        }
    }

    getExercises() {
        return this.exercises;
    }

    getExercise(id) {
        return this.exercises[id] || null;
    }

    updateExercise(id, updates) {
        if (this.exercises[id]) {
            this.exercises[id] = { ...this.exercises[id], ...updates };
            this.saveExercises();
            this._runCloudOp(() => db.upsertExercise(this.exercises[id]));
            if (Object.keys(updates).some(k => EXERCISE_META_FIELDS.includes(k))) this._touchConfig();
        }
    }

    getSettings() {
        return this.settings;
    }

    updateSettings(newSettings) {
        this.settings = { ...this.settings, ...newSettings };
        this.saveSettings();
        this._runCloudOp(() => db.upsertSettings(this.settings));
    }

    getSessions() {
        // Return sorted newest first
        return [...this.sessions].sort((a, b) => new Date(b.date) - new Date(a.date));
    }

    getSessionById(id) {
        return this.sessions.find(s => s.id === id) || null;
    }

    saveSessionRecord(session) {
        const existingIdx = this.sessions.findIndex(s => s.id === session.id);
        if (existingIdx >= 0) {
            this.sessions[existingIdx] = session;
        } else {
            this.sessions.unshift(session);
        }
        this.saveSessions();
        this._runCloudOp(async () => {
            const res = await db.upsertSession(session);
            // Custom routines need the one-off SQL; the session stays local and retries on next sync
            if (res && res.status === 'setup_needed') this._needsRoutineSql = true;
            if (res && res.status === 'ok' && !['A', 'B'].includes(session.workoutType)) this._needsRoutineSql = false;
            return res;
        });
    }

    deleteSessionRecord(id) {
        this.sessions = this.sessions.filter(s => s.id !== id);
        this.saveSessions();
        this._runCloudOp(() => db.deleteSession(id));
    }

    // Determine the next scheduled routine: the one after the last session's routine, in order
    getNextWorkoutType() {
        const active = this.getRoutines();
        if (active.length === 0) return 'A';
        if (this.sessions.length === 0) return active[0].id;
        const lastSession = this.getSessions()[0];
        const idx = active.findIndex(r => r.id === lastSession.workoutType);
        if (idx < 0) return active[0].id;
        return active[(idx + 1) % active.length].id;
    }

    getLastSession() {
        const sorted = this.getSessions();
        return sorted.length > 0 ? sorted[0] : null;
    }

    // Get previous performance of an exercise
    getLastExercisePerformance(exerciseId) {
        const sorted = this.getSessions();
        // After a restart at a new weight, older sessions are history only
        const restart = this.exercises[exerciseId] && this.exercises[exerciseId].restart;
        const since = restart ? new Date(restart.at).getTime() : 0;
        for (const session of sorted) {
            if (new Date(session.date).getTime() < since) break;
            const exData = session.exercises.find(e => e.exerciseId === exerciseId);
            if (exData && exData.sets && exData.sets.length > 0) {
                return {
                    date: session.date,
                    workoutType: session.workoutType,
                    weight: exData.weight,
                    sets: exData.sets,
                    completedSuccessfully: exData.completedSuccessfully,
                    endedEarly: Boolean(exData.endedEarly)
                };
            }
        }
        return null;
    }

    // Check if an exercise needs a deload recommendation
    getDeloadRecommendation(exerciseId) {
        const ex = this.exercises[exerciseId];
        if (!ex) return null;
        if (ex.consecutiveFailures >= (this.settings.maxFailuresBeforeDeload || 3)) {
            const deloadPct = (this.settings.deloadPercentage || 10) / 100;
            const reduced = ex.currentWeight * (1 - deloadPct);
            // Round to nearest 2.5 or 1 kg depending on increment
            const inc = getIncrement(ex);
            const step = inc <= 1.0 ? (inc > 0 ? 1.0 : 0.5) : 2.5;
            const suggestedDeloadWeight = Math.max(getMinWeight(ex), Math.round(reduced / step) * step);
            return {
                needed: true,
                currentWeight: ex.currentWeight,
                suggestedWeight: suggestedDeloadWeight,
                failures: ex.consecutiveFailures
            };
        }
        return null;
    }

    // Mark Rippetoe's Starting Strength Novice Linear Progression suggested weight
    getSuggestedWeight(exerciseId) {
        const ex = this.exercises[exerciseId] || DEFAULT_EXERCISES[exerciseId];
        if (!ex) return null;

        const inc = getIncrement(ex);
        const step = inc <= 1.0 ? (inc > 0 ? 1.0 : 0.5) : 2.5;
        const minW = getMinWeight(ex);
        const lastPerf = this.getLastExercisePerformance(exerciseId);
        const deloadInfo = this.getDeloadRecommendation(exerciseId);

        // Count completed sessions for this lift
        let sessionCount = 0;
        for (const s of this.sessions) {
            if (s.exercises && s.exercises.some(e => e.exerciseId === exerciseId)) {
                sessionCount++;
            }
        }

        // Exercise-specific Rippetoe Starting Strength guidance
        const rippetoeGuides = {
            squat: `SS Novice LP (3×5): Add ${inc} kg each workout (Workout A or B); rest 3–5 min between heavy sets`,
            bench_press: `SS Upper LP (3×5): Add ${inc} kg per session`,
            overhead_press: `SS Press LP (3×5): Add ${inc} kg per session; rest 3–5 min for full recovery`,
            deadlift: `SS Deadlift LP (1×5): Single heavy work set; add ${inc} kg each session (Workout A or B)`,
            power_clean: `SS Power Clean (5×3): Fast explosive reps; add ${inc} kg per session`
        };
        const rippetoeTip = rippetoeGuides[exerciseId] || `SS Linear Progression: +${inc} kg when all reps completed`;

        // Rule 1: 3 consecutive failures → 10% Starting Strength reset/deload
        if (deloadInfo && deloadInfo.needed) {
            const delta = Number((deloadInfo.suggestedWeight - ex.currentWeight).toFixed(2));
            return {
                exerciseId,
                suggestedWeight: deloadInfo.suggestedWeight,
                lastWeight: lastPerf ? Number(lastPerf.weight) : ex.currentWeight,
                delta,
                status: 'deload',
                badgeText: `SS RESET (-10%)`,
                reason: `${deloadInfo.failures} failed sessions — Rippetoe 10% deload to ${deloadInfo.suggestedWeight} kg`,
                rippetoeTip
            };
        }

        // Rule 2: First session (no recorded history yet)
        if (!lastPerf) {
            return {
                exerciseId,
                suggestedWeight: Number(ex.restart ? ex.restart.weight : ex.currentWeight),
                lastWeight: null,
                delta: 0,
                status: 'first',
                badgeText: 'SS STARTING WEIGHT',
                reason: ex.custom
                    ? 'First session — pick a weight you can do with good form for every rep'
                    : 'Day 1 baseline — warm up from empty bar (20 kg) & add weight until bar speed slows slightly',
                rippetoeTip
            };
        }

        const lastWeight = Number(lastPerf.weight);
        const daysSinceLast = Math.floor((Date.now() - new Date(lastPerf.date).getTime()) / (1000 * 60 * 60 * 24));

        // Rule 3: Last session PASSED (all prescribed reps met)
        if (lastPerf.completedSuccessfully) {
            // Layoff check (≥ 14 days away): Rippetoe recommends ~10% lighter return
            if (daysSinceLast >= 14) {
                const layoffWeight = Math.max(minW, Math.round((lastWeight * 0.9) / step) * step);
                return {
                    exerciseId,
                    suggestedWeight: layoffWeight,
                    lastWeight,
                    delta: Number((layoffWeight - lastWeight).toFixed(2)),
                    status: 'layoff',
                    badgeText: `SS RETURN (-10%)`,
                    reason: `${daysSinceLast} days since last session — Starting Strength 10% light return`,
                    rippetoeTip
                };
            }

            // First sessions after a restart stay at the starting weight
            const hold = (ex.restart && ex.restart.hold) || 0;
            const done = hold ? this.sessions.filter(s => new Date(s.date) >= new Date(ex.restart.at) &&
                s.exercises.some(e => e.exerciseId === exerciseId)).length : 0;
            if (done < hold) {
                return {
                    exerciseId,
                    suggestedWeight: lastWeight,
                    lastWeight,
                    delta: 0,
                    status: 'repeat',
                    badgeText: 'SAME WEIGHT',
                    reason: `Settling in: session ${done + 1} of ${hold} at ${lastWeight} kg, then +${inc} kg`,
                    rippetoeTip
                };
            }

            const nextWeight = Number((lastWeight + inc).toFixed(2));
            return {
                exerciseId,
                suggestedWeight: nextWeight,
                lastWeight,
                delta: inc,
                status: 'progress',
                badgeText: `+${inc} KG PROGRESSION`,
                reason: `Passed ${lastWeight} kg last session (Workout ${lastPerf.workoutType || '?'}) → add ${inc} kg (Starting Strength LP)`,
                rippetoeTip
            };
        }

        // Rule 4: Last session FAILED (< 3 consecutive failures) → Repeat same weight
        return {
            exerciseId,
            suggestedWeight: lastWeight,
            lastWeight,
            delta: 0,
            status: 'repeat',
            badgeText: 'REPEAT WEIGHT',
            reason: lastPerf.endedEarly
                ? `Not all sets were done at ${lastWeight} kg last session, so repeat the weight`
                : `Missed target reps at ${lastWeight} kg last session (Workout ${lastPerf.workoutType || '?'}) — repeat weight & rest 3–5 min`,
            rippetoeTip
        };
    }

    // Start a new workout session (applies Mark Rippetoe's Starting Strength suggested weights)
    startWorkout(type) {
        const routine = this.getRoutine(type);
        if (!routine) throw new Error(`Invalid workout type: ${type}`);
        const items = routine.exercises.filter(item => this.exercises[item.exerciseId] || DEFAULT_EXERCISES[item.exerciseId]);
        if (items.length === 0) throw new Error(`${routine.name} has no exercises yet`);

        const exercisesData = items.map(item => this.buildWorkoutExercise(item.exerciseId, this.getRoutineSets(routine, item), item.reps));

        this.activeWorkout = {
            id: 'session_' + Date.now(),
            workoutType: routine.id,
            workoutName: routine.name,
            date: new Date().toISOString(),
            currentExerciseIndex: 0,
            currentSetIndex: 0,
            exercises: exercisesData,
            notes: '',
            isFinished: false
        };

        this.saveActiveWorkout();
        return this.activeWorkout;
    }

    // How the next session's weights are chosen: 'progression' (Starting Strength, +increment
    // after a full success) or 'last' (start exactly where you left off last time)
    getStartMode(ex) {
        if (ex && (ex.startFrom === 'last' || ex.startFrom === 'progression')) return ex.startFrom;
        return ex && ex.custom ? 'last' : 'progression';
    }

    // One exercise slot for the active workout, prefilled from last time
    buildWorkoutExercise(exId, setsCount, repsCount) {
        const ex = this.exercises[exId] || DEFAULT_EXERCISES[exId];
        const suggestion = this.getSuggestedWeight(exId);
        const nSets = Math.max(1, parseInt(setsCount, 10) || ex.defaultSets || 3);
        const nReps = Math.max(1, parseInt(repsCount, 10) || ex.defaultReps || 5);
        const last = this.getLastExercisePerformance(exId);
        const lastWarm = last ? (last.sets || []).filter(st => st.isWarmup) : [];
        const lastWork = last ? (last.sets || []).filter(st => !st.isWarmup) : [];
        const mode = this.getStartMode(ex);

        let targetWeight = suggestion ? suggestion.suggestedWeight : ex.currentWeight;
        if (mode === 'last' && lastWork.length > 0) {
            targetWeight = Number(lastWork[lastWork.length - 1].weight) || 0;
        }

        const sets = [];
        // Warm-ups you did last time come back automatically
        lastWarm.forEach((st, i) => {
            sets.push({
                setNumber: i + 1,
                targetReps: Number(st.targetReps) || Number(st.actualReps) || 5,
                actualReps: Number(st.actualReps) || Number(st.targetReps) || 5,
                weight: Math.min(Number(st.weight) || 0, targetWeight || Number(st.weight) || 0),
                completed: false,
                isWarmup: true
            });
        });
        for (let i = 0; i < nSets; i++) {
            let weight = targetWeight;
            if (mode === 'last' && lastWork.length > 0) {
                const prev = lastWork[Math.min(i, lastWork.length - 1)];
                weight = Number(prev.weight) || 0;
            }
            sets.push({
                setNumber: i + 1,
                targetReps: nReps,
                actualReps: nReps,
                weight,
                completed: false,
                isWarmup: false
            });
        }

        const reason = mode === 'last' && lastWork.length > 0
            ? `Starting from last session: ${lastWork.map(st => `${st.weight}×${st.actualReps}`).join(', ')}`
            : (suggestion ? suggestion.reason : '');

        return {
            exerciseId: exId,
            name: ex.name,
            weight: targetWeight,
            suggestedWeight: targetWeight,
            startMode: mode,
            suggestionStatus: suggestion ? suggestion.status : 'first',
            suggestionBadge: suggestion ? suggestion.badgeText : 'SS WEIGHT',
            suggestionReason: reason,
            rippetoeTip: suggestion ? suggestion.rippetoeTip : '',
            targetSets: nSets,
            targetReps: nReps,
            sets: sets,
            completedSuccessfully: false
        };
    }

    getActiveWorkout() {
        return this.activeWorkout;
    }

    clearActiveWorkout() {
        this.activeWorkout = null;
        localStorage.removeItem(STORAGE_KEYS.ACTIVE_WORKOUT);
    }

    // Record a completed set in the active workout
    recordCurrentSet(actualReps, actualWeight) {
        if (!this.activeWorkout) {
            // If activeWorkout is null, initialize recommended workout automatically
            const nextType = this.getNextWorkoutType();
            this.startWorkout(nextType);
        }

        let exIdx = Number(this.activeWorkout.currentExerciseIndex) || 0;
        let setIdx = Number(this.activeWorkout.currentSetIndex) || 0;

        // Bounds safety check on exercise index
        if (exIdx >= this.activeWorkout.exercises.length) {
            exIdx = 0;
            this.activeWorkout.currentExerciseIndex = 0;
        }

        const currentEx = this.activeWorkout.exercises[exIdx];
        if (!currentEx || currentEx.sets.length === 0) return null;

        // Bounds safety check on set index
        if (setIdx >= currentEx.sets.length) {
            const firstIncomplete = currentEx.sets.findIndex(s => !s.completed);
            setIdx = firstIncomplete >= 0 ? firstIncomplete : currentEx.sets.length - 1;
            this.activeWorkout.currentSetIndex = setIdx;
        }

        const currentSet = currentEx.sets[setIdx];
        if (currentSet) {
            currentSet.actualReps = Number(actualReps);
            currentSet.weight = Number(actualWeight);
            currentSet.completed = true;
        }

        // Working weight follows the working sets only (warm-ups never move it)
        if (currentSet && !currentSet.isWarmup) {
            currentEx.weight = Number(actualWeight);
            // Carry the new weight to the working sets still to do
            currentEx.sets.forEach(s => {
                if (!s.completed && !s.isWarmup) s.weight = Number(actualWeight);
            });
        }

        // Check if all sets for this exercise are completed
        const workingSets = currentEx.sets.filter(s => !s.isWarmup);
        const allCompleted = currentEx.sets.every(s => s.completed);
        const allMetTarget = workingSets.length > 0 && workingSets.every(s => s.completed && s.actualReps >= s.targetReps);
        currentEx.completedSuccessfully = allMetTarget;

        let movedToNextExercise = false;
        const completedSetNumber = setIdx + 1;

        // Advance to the next set still to do in this exercise, else the next unfinished exercise
        const nextInThis = currentEx.sets.findIndex(s => !s.completed);
        if (nextInThis >= 0) {
            this.activeWorkout.currentSetIndex = nextInThis;
        } else {
            const exercises = this.activeWorkout.exercises;
            let nextEx = -1;
            for (let k = 1; k <= exercises.length; k++) {
                const idx = (exIdx + k) % exercises.length;
                if (idx !== exIdx && exercises[idx].sets.some(s => !s.completed)) { nextEx = idx; break; }
            }
            if (nextEx >= 0) {
                this.activeWorkout.currentExerciseIndex = nextEx;
                const firstOpen = exercises[nextEx].sets.findIndex(s => !s.completed);
                this.activeWorkout.currentSetIndex = Math.max(0, firstOpen);
                movedToNextExercise = true;
            }
        }

        this.saveActiveWorkout();
        return {
            activeWorkout: this.activeWorkout,
            completedSetNumber: completedSetNumber,
            completedExerciseName: currentEx.name,
            completedWarmup: Boolean(currentSet && currentSet.isWarmup),
            isExerciseDone: allCompleted,
            movedToNextExercise: movedToNextExercise,
            isWorkoutDone: this.isWorkoutComplete()
        };
    }

    // Update weight for the selected set (and the working sets still to do)
    updateExerciseWeight(newWeight) {
        if (!this.activeWorkout) return;
        const exIdx = this.activeWorkout.currentExerciseIndex;
        const currentEx = this.activeWorkout.exercises[exIdx];
        if (!currentEx) return;
        const w = Math.max(0, Number(newWeight));
        const selected = currentEx.sets[this.activeWorkout.currentSetIndex];

        if (selected && selected.isWarmup) {
            selected.weight = w;
        } else {
            currentEx.weight = w;
            currentEx.sets.forEach((s, idx) => {
                if (s.isWarmup) return;
                if (!s.completed || idx === this.activeWorkout.currentSetIndex) {
                    s.weight = w;
                }
            });
        }

        this.saveActiveWorkout();
    }

    // Renumber sets: warm-ups first (W1, W2…), then working sets 1, 2, 3…
    _normalizeSets(ex) {
        const warm = ex.sets.filter(s => s.isWarmup);
        const work = ex.sets.filter(s => !s.isWarmup);
        ex.sets = [...warm, ...work];
        let w = 0;
        let n = 0;
        ex.sets.forEach(s => {
            if (s.isWarmup) s.setNumber = ++w;
            else s.setNumber = ++n;
        });
        ex.targetSets = work.length;
    }

    // Add a set to the current exercise mid-workout (working or warm-up)
    addSetToCurrentExercise(isWarmup = false) {
        const w = this.activeWorkout;
        if (!w) return null;
        const ex = w.exercises[w.currentExerciseIndex];
        if (!ex) return null;
        const working = ex.sets.filter(s => !s.isWarmup);
        const lastWorking = working[working.length - 1];
        const workingWeight = Number(ex.weight) || (lastWorking ? Number(lastWorking.weight) : 0);
        let newSet;
        if (isWarmup) {
            const warm = ex.sets.filter(s => s.isWarmup);
            // Each extra warm-up climbs toward the working weight: 40%, 60%, 80%…
            const pct = Math.min(0.8, 0.4 + warm.length * 0.2);
            const def = this.exercises[ex.exerciseId] || {};
            const rounded = Math.round((workingWeight * pct) / 2.5) * 2.5;
            // Never below the empty bar for barbell lifts, never above the working weight
            const weight = Math.max(Math.min(getMinWeight(def), workingWeight), rounded);
            const reps = warm.length === 0 ? 8 : 5;
            newSet = { setNumber: 0, targetReps: reps, actualReps: reps, weight, completed: false, isWarmup: true };
        } else {
            const reps = lastWorking ? Number(lastWorking.targetReps) : (Number(ex.targetReps) || 5);
            newSet = { setNumber: 0, targetReps: reps, actualReps: reps, weight: workingWeight, completed: false, isWarmup: false };
        }
        ex.sets.push(newSet);
        this._normalizeSets(ex);
        w.currentSetIndex = ex.sets.indexOf(newSet);
        this.saveActiveWorkout();
        return newSet;
    }

    removeSetFromCurrentExercise(setIdx) {
        const w = this.activeWorkout;
        if (!w) return;
        const ex = w.exercises[w.currentExerciseIndex];
        if (!ex || !ex.sets[setIdx]) return;
        if (ex.sets.length <= 1) throw new Error('An exercise needs at least one set');
        ex.sets.splice(setIdx, 1);
        this._normalizeSets(ex);
        const firstOpen = ex.sets.findIndex(s => !s.completed);
        w.currentSetIndex = firstOpen >= 0 ? firstOpen : Math.min(setIdx, ex.sets.length - 1);
        this.saveActiveWorkout();
    }

    toggleWarmupForSet(setIdx) {
        const w = this.activeWorkout;
        if (!w) return;
        const ex = w.exercises[w.currentExerciseIndex];
        const set = ex && ex.sets[setIdx];
        if (!set) return;
        if (!set.isWarmup && ex.sets.filter(s => !s.isWarmup).length <= 1) {
            throw new Error('Keep at least one working set');
        }
        set.isWarmup = !set.isWarmup;
        this._normalizeSets(ex);
        w.currentSetIndex = ex.sets.indexOf(set);
        this.saveActiveWorkout();
    }

    // The same set from the last session (warm-up N ↔ warm-up N, working N ↔ working N)
    getPreviousSet(exerciseId, set, allSets) {
        const last = this.getLastExercisePerformance(exerciseId);
        if (!last || !Array.isArray(last.sets)) return null;
        const sameKind = (list, warm) => list.filter(s => Boolean(s.isWarmup) === warm);
        const pos = sameKind(allSets, Boolean(set.isWarmup)).indexOf(set);
        const prevList = sameKind(last.sets, Boolean(set.isWarmup));
        return prevList[pos] || null;
    }

    // Check if all sets in all exercises are completed
    isWorkoutComplete() {
        if (!this.activeWorkout) return false;
        return this.activeWorkout.exercises.every(ex => 
            ex.sets.every(s => s.completed)
        );
    }

    // Finish and commit the active workout to history + trigger progression
    finishActiveWorkout() {
        if (!this.activeWorkout) return null;

        const workout = this.activeWorkout;

        // Ended early: exercises never started are left out, so they don't count as failed
        workout.exercises = workout.exercises.filter(ex => ex.sets.some(s => s.completed && !s.isWarmup));
        if (workout.exercises.length === 0) {
            this.clearActiveWorkout();
            return null;
        }

        workout.isFinished = true;
        workout.date = new Date().toISOString();

        // Calculate total workout volume
        workout.totalVolume = this.calculateWorkoutVolume(workout);

        // Process progression for each exercise
        workout.exercises.forEach(exData => {
            const exId = exData.exerciseId;

            // Working sets only (excluding warmups if any)
            const workingSets = exData.sets.filter(s => !s.isWarmup);
            const loggedSets = workingSets.filter(s => s.completed);
            const metTarget = loggedSets.every(s => s.actualReps >= s.targetReps);
            const success = metTarget && loggedSets.length === workingSets.length;
            exData.completedSuccessfully = success;
            // Stopped before the last set without missing a rep: repeat the weight, but it's not a failure
            exData.endedEarly = metTarget && !success;
            // Working sets that were never done don't go into history
            exData.sets = exData.sets.filter(s => s.completed || s.isWarmup);

            const exDef = this.exercises[exId];
            if (!exDef) return;

            if (success) {
                // Progression Rule 1: Increase next working weight
                const increment = getIncrement(exDef);
                const nextWeight = (Number(exData.weight) || exDef.currentWeight) + increment;
                exDef.currentWeight = Number(nextWeight.toFixed(2));
                exDef.consecutiveFailures = 0; // reset failures streak
            } else {
                // Progression Rule 2 & 3: Failed repetitions, repeat same weight next time
                if (!exData.endedEarly) exDef.consecutiveFailures = (exDef.consecutiveFailures || 0) + 1;
                // keep current weight
                exDef.currentWeight = Number(exData.weight) || exDef.currentWeight;
            }
        });

        // Save updated exercises progression
        this.saveExercises();
        this._runCloudOp(() => db.upsertExercises(this.exercises));

        // Save session to history (also pushes session & sets to Supabase)
        this.saveSessionRecord(workout);

        // Clear active workout
        this.clearActiveWorkout();

        return workout;
    }

    // Volume Calculations
    calculateSetVolume(set) {
        if (set.isWarmup) return 0;
        return (Number(set.weight) || 0) * (Number(set.actualReps) || 0);
    }

    calculateExerciseVolume(exerciseData) {
        return exerciseData.sets.reduce((sum, set) => {
            if (set.completed && !set.isWarmup) {
                return sum + this.calculateSetVolume(set);
            }
            return sum;
        }, 0);
    }

    calculateWorkoutVolume(session) {
        return session.exercises.reduce((sum, ex) => {
            return sum + this.calculateExerciseVolume(ex);
        }, 0);
    }

    // Get volume for this calendar week (Monday to Sunday)
    getVolumeThisWeek() {
        const now = new Date();
        const startOfWeek = new Date(now);
        // Set to Monday of current week
        const day = startOfWeek.getDay();
        const diff = (day === 0 ? -6 : 1) - day;
        startOfWeek.setDate(startOfWeek.getDate() + diff);
        startOfWeek.setHours(0, 0, 0, 0);

        return this.sessions.reduce((sum, s) => {
            const sDate = new Date(s.date);
            if (sDate >= startOfWeek && sDate <= now) {
                return sum + (s.totalVolume || this.calculateWorkoutVolume(s));
            }
            return sum;
        }, 0);
    }

    // Get volume for this calendar month
    getVolumeThisMonth() {
        const now = new Date();
        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

        return this.sessions.reduce((sum, s) => {
            const sDate = new Date(s.date);
            if (sDate >= startOfMonth && sDate <= now) {
                return sum + (s.totalVolume || this.calculateWorkoutVolume(s));
            }
            return sum;
        }, 0);
    }

    // Get overall accumulated volume across all sessions
    getTotalVolumeAllTime() {
        return this.sessions.reduce((sum, s) => {
            return sum + (s.totalVolume || this.calculateWorkoutVolume(s));
        }, 0);
    }

    // Stats for an individual exercise
    getExerciseStats(exerciseId) {
        const ex = this.exercises[exerciseId] || DEFAULT_EXERCISES[exerciseId];
        const historyData = [];

        // Sessions containing this exercise (sorted oldest to newest for graphing)
        const sortedOldest = [...this.sessions].sort((a, b) => new Date(a.date) - new Date(b.date));

        let highestWeight = ex.startingWeight || 0;
        let successfulSessionsCount = 0;

        sortedOldest.forEach(session => {
            const exRecord = session.exercises.find(e => e.exerciseId === exerciseId);
            if (exRecord && exRecord.sets && exRecord.sets.length > 0) {
                const maxSetWeight = Math.max(...exRecord.sets.map(s => Number(s.weight) || 0));
                if (exRecord.completedSuccessfully) {
                    successfulSessionsCount++;
                    if (maxSetWeight > highestWeight) {
                        highestWeight = maxSetWeight;
                    }
                }
                historyData.push({
                    date: session.date,
                    weight: exRecord.weight || maxSetWeight,
                    success: exRecord.completedSuccessfully,
                    sets: exRecord.sets
                });
            }
        });

        // Use the same unified next-weight suggestion shown on the Workout A/B buttons
        const suggestion = this.getSuggestedWeight(exerciseId);
        const currentWeight = suggestion ? suggestion.suggestedWeight : ex.currentWeight;
        const startingWeight = ex.startingWeight;
        const totalIncrease = Math.max(0, currentWeight - startingWeight);

        return {
            exerciseId,
            name: ex.name,
            currentWeight,
            startingWeight,
            highestWeight,
            totalIncrease,
            successfulSessionsCount,
            totalSessionsCount: historyData.length,
            history: historyData
        };
    }

    // =========================================================================
    // BODY WEIGHT, FAT & MEASUREMENTS (Stored canonically in metric: kg / % / cm)
    // =========================================================================

    getBodyEntries() {
        return [...this.bodyEntries].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    }

    getBodyEntryByDate(dateKey) {
        return this.bodyEntries.find(e => e.date === dateKey || e.id === dateKey) || null;
    }

    getLatestBodyValue(field) {
        const sorted = this.getBodyEntries();
        for (const entry of sorted) {
            if (entry[field] !== null && entry[field] !== undefined && !isNaN(Number(entry[field]))) {
                return { value: Number(entry[field]), date: entry.date };
            }
        }
        return null;
    }

    saveBodyEntry(dateKey, partialValues) {
        const existingIdx = this.bodyEntries.findIndex(e => e.date === dateKey || e.id === dateKey);
        const now = new Date().toISOString();
        const fields = BODY_FIELDS;

        let entry;
        if (existingIdx >= 0) {
            entry = { ...this.bodyEntries[existingIdx], updatedAt: now };
        } else {
            entry = {
                id: dateKey,
                date: dateKey,
                weightKg: null,
                bodyFatPct: null,
                chestCm: null,
                waistCm: null,
                hipsCm: null,
                updatedAt: now
            };
        }

        fields.forEach(f => {
            if (Object.prototype.hasOwnProperty.call(partialValues, f)) {
                const v = partialValues[f];
                entry[f] = (v === null || v === undefined || isNaN(Number(v))) ? null : Number(Number(v).toFixed(2));
            }
        });

        if (existingIdx >= 0) {
            this.bodyEntries[existingIdx] = entry;
        } else {
            this.bodyEntries.unshift(entry);
        }

        this.bodyEntries.sort((a, b) => String(b.date).localeCompare(String(a.date)));
        this.saveBodyEntries();
        this._runCloudOp(() => db.upsertBodyEntry(entry));
        return entry;
    }

    /**
     * Adds old readings ([{ date, values }]). A figure already saved for a day is never changed;
     * only empty ones are filled. Each imported figure is listed in the entry's phoneOnly, which
     * keeps it out of the cloud, because the tables there can be read without a login.
     */
    importBodyHistory(rows, { dryRun = false } = {}) {
        const byDate = new Map(this.bodyEntries.map(e => [e.date, e]));
        const before = new Set(byDate.keys());
        const changed = new Set();
        rows.forEach(({ date, values }) => {
            const old = byDate.get(date) || {
                id: date, date, weightKg: null, bodyFatPct: null, chestCm: null, waistCm: null, hipsCm: null,
                updatedAt: new Date().toISOString()
            };
            const fill = BODY_FIELDS.filter(f => Number(values[f]) > 0 && (old[f] === null || old[f] === undefined));
            if (fill.length === 0) return;
            const entry = { ...old, phoneOnly: [...new Set([...(old.phoneOnly || []), ...fill])] };
            fill.forEach(f => { entry[f] = Number(values[f]); });
            byDate.set(date, entry);
            changed.add(date);
        });
        const dates = new Set(rows.map(r => r.date));
        const added = [...changed].filter(d => !before.has(d)).length;
        const result = { added, filled: changed.size - added, kept: dates.size - changed.size };
        if (!dryRun && changed.size) {
            this.bodyEntries = [...byDate.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)));
            this.saveBodyEntries();
        }
        return result;
    }

    countPhoneOnlyBody() {
        return this.bodyEntries.filter(e => e.phoneOnly).length;
    }

    // Takes the imported figures out again; days with nothing else on them go too
    removePhoneOnlyBody() {
        this.bodyEntries = this.bodyEntries.map(e => {
            if (!e.phoneOnly) return e;
            const { phoneOnly, ...entry } = e;
            phoneOnly.forEach(f => { entry[f] = null; });
            return BODY_FIELDS.some(f => entry[f] !== null && entry[f] !== undefined) ? entry : null;
        }).filter(Boolean);
        this.saveBodyEntries();
    }

    deleteBodyEntry(entryId) {
        this.bodyEntries = this.bodyEntries.filter(e => e.id !== entryId && e.date !== entryId);
        this.saveBodyEntries();
        this._runCloudOp(() => db.deleteBodyEntry(entryId));
    }

    getBodyMetricStats(field) {
        const valid = this.getBodyEntries()
            .filter(e => e[field] !== null && e[field] !== undefined && !isNaN(Number(e[field])))
            .map(e => ({ date: e.date, value: Number(e[field]) }));

        if (valid.length === 0) {
            return { latest: null, starting: null, change: null, count: 0 };
        }

        const latest = valid[0].value;
        const starting = valid[valid.length - 1].value;
        const change = Number((latest - starting).toFixed(2));
        return {
            latest,
            starting,
            change,
            count: valid.length
        };
    }

    // Backup & Restore
    exportData() {
        return JSON.stringify({
            version: 2,
            exportedAt: new Date().toISOString(),
            exercises: this.exercises,
            sessions: this.sessions,
            settings: this.settings,
            bodyEntries: this.bodyEntries,
            routines: this.routines,
            exerciseImages: this._readImages(),
            checkins: checkins.exportData()
        }, null, 2);
    }

    importData(jsonString) {
        try {
            const data = JSON.parse(jsonString);
            if (!data.exercises || !data.sessions) {
                throw new Error("Invalid backup file: Missing exercises or sessions.");
            }
            this.exercises = data.exercises;
            this._mergeImages(data.exerciseImages);
            checkins.importData(data.checkins);
            this.sessions = data.sessions;
            if (data.settings) {
                this.settings = withDefaultSettings(data.settings);
            }
            if (Array.isArray(data.bodyEntries)) {
                this.bodyEntries = data.bodyEntries;
            }
            this.routines = Array.isArray(data.routines) && data.routines.length > 0
                ? data.routines
                : buildDefaultRoutines(this.exercises);
            this.saveRoutines();
            this.saveExercises();
            this.saveSessions();
            this.saveSettings();
            this.saveBodyEntries();
            this._runCloudOp(async () => {
                await db.upsertExercises(this.exercises);
                await db.upsertSettings(this.settings);
                for (const s of this.sessions) {
                    await db.upsertSession(s);
                }
                for (const b of this.bodyEntries) {
                    await db.upsertBodyEntry(b);
                }
                return { status: 'ok' };
            });
            return true;
        } catch (e) {
            console.error("Failed to import data:", e);
            throw e;
        }
    }

    resetAllData(syncCloud = false) {
        this.exercises = JSON.parse(JSON.stringify(DEFAULT_EXERCISES));
        this.sessions = [];
        this.bodyEntries = [];
        this.settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
        this.activeWorkout = null;
        this.routines = buildDefaultRoutines(this.exercises);
        // Workout data goes; exercise images and the login (sb-…) stay
        const loginKeys = Object.keys(localStorage).filter(k => k.startsWith('sb-'));
        const keep = [STORAGE_KEYS.EXERCISE_IMAGES, STORAGE_KEYS.REMOVED_IMAGES, ...loginKeys].map(k => [k, localStorage.getItem(k)]);
        localStorage.clear();
        keep.forEach(([k, v]) => { if (v !== null) localStorage.setItem(k, v); });
        this.saveRoutines();
        this.saveExercises();
        this.saveSessions();
        this.saveBodyEntries();
        this.saveSettings();
        if (syncCloud) {
            this._runCloudOp(async () => {
                const res = await db.clearAllCloudData();
                if (res.status !== 'ok') return res;
                await db.upsertExercises(this.exercises);
                await db.upsertSettings(this.settings);
                return { status: 'ok' };
            });
        }
    }
}

export const store = new Store();
