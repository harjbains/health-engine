/**
 * Starting Strength Tracker - Supabase Database Sync Layer
 * Uses the same Supabase project as Uber Engine with dedicated ss_* tables.
 * Gracefully degrades to localStorage when offline.
 */

const SUPABASE_URL = "https://doaokmhdfwdwtkwxxksx.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_r_oYKrDrzU-BGgNIerSu9w_DSLnSTLJ";

let client = null;
let initPromise = null;

function isMissingTableError(error) {
    if (!error) return false;
    const msg = String(error.message || '').toLowerCase();
    const code = String(error.code || '');
    return (
        code === '42P01' ||
        code === 'PGRST205' ||
        msg.includes('does not exist') ||
        msg.includes('could not find the table') ||
        msg.includes('schema cache')
    );
}

// 42501 = no permission: the tables are private and this device isn't signed in as the owner
function errorStatus(error) {
    if (isMissingTableError(error)) return 'setup_needed';
    return String((error && error.code) || '') === '42501' ? 'signin_needed' : 'error';
}

export async function getDbClient() {
    if (client) return client;
    if (typeof window === 'undefined') return null;

    if (!initPromise) {
        initPromise = (async () => {
            try {
                // Prefer UMD global if already loaded by script tag
                if (window.supabase && typeof window.supabase.createClient === 'function') {
                    client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
                    return client;
                }
                // Otherwise load ESM module dynamically (same CDN as Uber Engine)
                const mod = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
                if (mod && typeof mod.createClient === 'function') {
                    client = mod.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
                    return client;
                }
            } catch (err) {
                console.warn("Supabase unavailable (likely offline):", err.message);
            }
            return null;
        })();
    }

    const resolved = await initPromise;
    if (!resolved) {
        // Allow retry on next sync attempt if previously offline
        initPromise = null;
    }
    return resolved;
}

export const BODY_FIELDS = ['weightKg', 'bodyFatPct', 'chestCm', 'waistCm', 'hipsCm'];

export const db = {
    isMissingTableError,

    // ----- Private login (one owner, created in the Supabase dashboard) -----

    async getUserEmail() {
        const sb = await getDbClient();
        if (!sb) return null;
        const { data } = await sb.auth.getSession();
        return (data && data.session && data.session.user && data.session.user.email) || null;
    },

    async signIn(email, password) {
        const sb = await getDbClient();
        if (!sb) return { status: 'offline' };
        const { error } = await sb.auth.signInWithPassword({ email, password });
        return error ? { status: 'error', code: error.code, error: error.message } : { status: 'ok' };
    },

    // This device only; other devices stay signed in
    async signOut() {
        const sb = await getDbClient();
        if (sb) await sb.auth.signOut({ scope: 'local' });
    },

    // ----- Check-ins: private_login_supabase.sql creates this table, already owner-only -----

    async fetchCheckins() {
        const sb = await getDbClient();
        if (!sb) return { status: 'offline' };
        const rows = [];
        const page = 1000; // the most rows Supabase returns at once by default
        for (let from = 0; ; from += page) {
            const { data, error } = await sb.from('ss_checkins').select('id, data').order('id').range(from, from + page - 1);
            if (error) return { status: errorStatus(error), error: error.message };
            rows.push(...data);
            if (data.length < page) return { status: 'ok', rows };
        }
    },

    async upsertCheckins(rows) {
        if (rows.length === 0) return { status: 'ok' };
        const sb = await getDbClient();
        if (!sb) return { status: 'offline' };
        const { error } = await sb.from('ss_checkins').upsert(rows, { onConflict: 'id' });
        return error ? { status: errorStatus(error), error: error.message } : { status: 'ok' };
    },

    async fetchAllData() {
        const sb = await getDbClient();
        if (!sb) return { status: 'offline' };

        const [exRes, sessRes, setRes, bodyRes] = await Promise.all([
            sb.from('ss_exercises').select('*'),
            sb.from('ss_sessions').select('*').order('session_date', { ascending: false }),
            sb.from('ss_settings').select('*').eq('id', 'default').maybeSingle(),
            sb.from('ss_body_measurements').select('*').order('entry_date', { ascending: false })
        ]);

        const firstErr = exRes.error || sessRes.error || setRes.error;
        if (firstErr) {
            return { status: errorStatus(firstErr), error: firstErr.message };
        }

        // Body measurements table is optional if user hasn't run updated SQL yet
        let bodyEntries = null;
        if (!bodyRes.error && Array.isArray(bodyRes.data)) {
            bodyEntries = bodyRes.data.map(row => ({
                id: row.id,
                date: row.entry_date || row.id,
                weightKg: row.weight_kg !== null && row.weight_kg !== undefined ? Number(row.weight_kg) : null,
                bodyFatPct: row.body_fat_pct !== null && row.body_fat_pct !== undefined ? Number(row.body_fat_pct) : null,
                chestCm: row.chest_cm !== null && row.chest_cm !== undefined ? Number(row.chest_cm) : null,
                waistCm: row.waist_cm !== null && row.waist_cm !== undefined ? Number(row.waist_cm) : null,
                hipsCm: row.hips_cm !== null && row.hips_cm !== undefined ? Number(row.hips_cm) : null,
                updatedAt: row.updated_at || new Date().toISOString()
            }));
        }

        // Convert rows to local store format
        const exercises = {};
        (exRes.data || []).forEach(row => {
            exercises[row.id] = {
                id: row.id,
                name: row.name,
                startingWeight: Number(row.starting_weight),
                currentWeight: Number(row.current_weight),
                increment: Number(row.increment),
                defaultSets: Number(row.default_sets),
                defaultReps: Number(row.default_reps),
                consecutiveFailures: Number(row.consecutive_failures) || 0,
                updatedAt: row.updated_at
            };
        });

        const sessions = (sessRes.data || []).map(row => ({
            id: row.id,
            workoutType: row.workout_type,
            date: row.session_date,
            totalVolume: Number(row.total_volume) || 0,
            exercises: Array.isArray(row.exercises) ? row.exercises : [],
            notes: row.notes || '',
            isFinished: true
        }));

        let settings = null;
        if (setRes.data) {
            settings = {
                extraLargeText: Boolean(setRes.data.extra_large_text),
                restTimerSeconds: Number(setRes.data.rest_timer_seconds) || 180,
                deloadPercentage: Number(setRes.data.deload_percentage) || 10,
                maxFailuresBeforeDeload: Number(setRes.data.max_failures_before_deload) || 3,
                soundEnabled: Boolean(setRes.data.sound_enabled),
                vibrateEnabled: Boolean(setRes.data.vibrate_enabled),
                units: setRes.data.units || 'kg'
            };
        }

        return {
            status: 'ok',
            exercises,
            sessions,
            settings,
            bodyEntries
        };
    },

    async upsertExercises(exercisesMap) {
        const sb = await getDbClient();
        if (!sb) return { status: 'offline' };

        const now = new Date().toISOString();
        const rows = Object.values(exercisesMap).map(ex => ({
            id: ex.id,
            name: ex.name,
            starting_weight: Number(ex.startingWeight) || 0,
            current_weight: Number(ex.currentWeight) || 0,
            increment: Number(ex.increment) || 2.5,
            default_sets: Number(ex.defaultSets) || 3,
            default_reps: Number(ex.defaultReps) || 5,
            consecutive_failures: Number(ex.consecutiveFailures) || 0,
            updated_at: now
        }));

        if (rows.length === 0) return { status: 'ok' };

        const { error } = await sb.from('ss_exercises').upsert(rows, { onConflict: 'id' });
        if (error) {
            return {
                status: errorStatus(error),
                error: error.message
            };
        }
        return { status: 'ok' };
    },

    async upsertExercise(ex) {
        if (!ex || !ex.id) return { status: 'ok' };
        return this.upsertExercises({ [ex.id]: ex });
    },

    async upsertSession(session) {
        const sb = await getDbClient();
        if (!sb) return { status: 'offline' };

        const now = new Date().toISOString();
        const sessionRow = {
            id: session.id,
            workout_type: session.workoutType,
            session_date: session.date,
            total_volume: Number(session.totalVolume) || 0,
            exercises: session.exercises || [],
            notes: session.notes || '',
            updated_at: now
        };

        const { error: sessErr } = await sb
            .from('ss_sessions')
            .upsert([sessionRow], { onConflict: 'id' });

        if (sessErr) {
            // 23514 = check constraint: custom routine ids need custom_routines_supabase.sql
            const needsRoutineSql = String(sessErr.code) === '23514' || String(sessErr.message || '').includes('workout_type');
            return {
                status: needsRoutineSql ? 'setup_needed' : errorStatus(sessErr),
                error: sessErr.message
            };
        }

        // Also store individual sets in ss_sets for relational querying
        const setRows = [];
        (session.exercises || []).forEach((ex, exIdx) => {
            (ex.sets || []).forEach((s, setIdx) => {
                setRows.push({
                    id: `${session.id}_${exIdx + 1}_${setIdx + 1}`,
                    session_id: session.id,
                    exercise_id: ex.exerciseId,
                    exercise_name: ex.name,
                    exercise_order: exIdx + 1,
                    set_number: Number(s.setNumber) || (setIdx + 1),
                    target_reps: Number(s.targetReps) || 5,
                    actual_reps: Number(s.actualReps) || 0,
                    weight_kg: Number(s.weight) || 0,
                    completed: Boolean(s.completed),
                    is_warmup: Boolean(s.isWarmup),
                    session_date: session.date
                });
            });
        });

        if (setRows.length > 0) {
            const { error: setsErr } = await sb
                .from('ss_sets')
                .upsert(setRows, { onConflict: 'id' });
            if (setsErr && !isMissingTableError(setsErr)) {
                console.warn("Could not sync ss_sets rows:", setsErr.message);
            }
        }

        return { status: 'ok' };
    },

    async deleteSession(sessionId) {
        const sb = await getDbClient();
        if (!sb) return { status: 'offline' };

        const { error } = await sb.from('ss_sessions').delete().eq('id', sessionId);
        if (error) {
            return {
                status: errorStatus(error),
                error: error.message
            };
        }
        return { status: 'ok' };
    },

    async upsertSettings(settings) {
        const sb = await getDbClient();
        if (!sb) return { status: 'offline' };

        const row = {
            id: 'default',
            extra_large_text: Boolean(settings.extraLargeText),
            rest_timer_seconds: Number(settings.restTimerSeconds) || 180,
            deload_percentage: Number(settings.deloadPercentage) || 10,
            max_failures_before_deload: Number(settings.maxFailuresBeforeDeload) || 3,
            sound_enabled: Boolean(settings.soundEnabled),
            vibrate_enabled: Boolean(settings.vibrateEnabled),
            units: settings.units || 'kg',
            updated_at: new Date().toISOString()
        };

        const { error } = await sb.from('ss_settings').upsert([row], { onConflict: 'id' });
        if (error) {
            return {
                status: errorStatus(error),
                error: error.message
            };
        }
        return { status: 'ok' };
    },

    async upsertBodyEntry(saved) {
        // Imported history (phoneOnly fields) never leaves this device
        const held = saved.phoneOnly || [];
        const entry = { ...saved };
        held.forEach(f => { entry[f] = null; });
        if (held.length && BODY_FIELDS.every(f => entry[f] === null || entry[f] === undefined)) return { status: 'ok' };

        const sb = await getDbClient();
        if (!sb) return { status: 'offline' };

        const row = {
            id: entry.id,
            entry_date: entry.date,
            weight_kg: entry.weightKg !== null && entry.weightKg !== undefined ? Number(entry.weightKg) : null,
            body_fat_pct: entry.bodyFatPct !== null && entry.bodyFatPct !== undefined ? Number(entry.bodyFatPct) : null,
            chest_cm: entry.chestCm !== null && entry.chestCm !== undefined ? Number(entry.chestCm) : null,
            waist_cm: entry.waistCm !== null && entry.waistCm !== undefined ? Number(entry.waistCm) : null,
            hips_cm: entry.hipsCm !== null && entry.hipsCm !== undefined ? Number(entry.hipsCm) : null,
            updated_at: entry.updatedAt || new Date().toISOString()
        };

        const { error } = await sb.from('ss_body_measurements').upsert([row], { onConflict: 'id' });
        if (error) {
            if (isMissingTableError(error)) {
                // Table not yet created on Supabase; keep core sync clean
                return { status: 'ok' };
            }
            return { status: errorStatus(error), error: error.message };
        }
        return { status: 'ok' };
    },

    async deleteBodyEntry(entryId) {
        const sb = await getDbClient();
        if (!sb) return { status: 'offline' };

        const { error } = await sb.from('ss_body_measurements').delete().eq('id', entryId);
        if (error) {
            if (isMissingTableError(error)) return { status: 'ok' };
            return { status: errorStatus(error), error: error.message };
        }
        return { status: 'ok' };
    },

    // Routines, exercise GIFs/notes and text size, stored as one JSON row (optional table)
    async fetchConfig() {
        const sb = await getDbClient();
        if (!sb) return { status: 'offline' };
        const { data, error } = await sb.from('ss_app_config').select('*').eq('id', 'default').maybeSingle();
        if (error) {
            return { status: errorStatus(error), error: error.message };
        }
        return {
            status: 'ok',
            config: data ? { data: data.data, updatedAt: data.updated_at } : null
        };
    },

    async upsertConfig(configData, updatedAt) {
        const sb = await getDbClient();
        if (!sb) return { status: 'offline' };
        const { error } = await sb.from('ss_app_config').upsert([{
            id: 'default',
            data: configData,
            updated_at: updatedAt || new Date().toISOString()
        }], { onConflict: 'id' });
        if (error) {
            return { status: errorStatus(error), error: error.message };
        }
        return { status: 'ok' };
    },

    // Upload an exercise GIF/video to the public exercise-media bucket; returns its URL
    async uploadExerciseMedia(file, exerciseId) {
        const sb = await getDbClient();
        if (!sb || !sb.storage) return { status: 'offline' };
        const ext = (String(file.name || '').split('.').pop() || 'gif').toLowerCase().replace(/[^a-z0-9]/g, '') || 'gif';
        const path = `${exerciseId || 'exercise'}/${Date.now()}.${ext}`;
        const { error } = await sb.storage.from('exercise-media').upload(path, file, {
            contentType: file.type || undefined,
            upsert: false, // never write over a file that is already there
            cacheControl: '31536000'
        });
        if (error) return { status: 'error', error: error.message };
        const { data } = sb.storage.from('exercise-media').getPublicUrl(path);
        return { status: 'ok', url: data && data.publicUrl };
    },

    async clearAllCloudData() {
        const sb = await getDbClient();
        if (!sb) return { status: 'offline' };

        const { error } = await sb.from('ss_sessions').delete().neq('id', '');
        if (error) {
            return {
                status: errorStatus(error),
                error: error.message
            };
        }
        // Best-effort clear body measurements if table exists
        await sb.from('ss_body_measurements').delete().neq('id', '');
        if (await this.getUserEmail()) await sb.from('ss_checkins').delete().neq('id', '');
        return { status: 'ok' };
    }
};
