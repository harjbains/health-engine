/**
 * Daily, weekly and monthly check-ins: records and the figures worked out from them.
 *
 * Check-ins are saved on this device first. They go to Supabase only while the owner is signed in,
 * into a table that private_login_supabase.sql creates as owner-only (see store._syncCheckins).
 * Body weight, waist, chest and hips stay in the existing body records, and workouts in the
 * existing workout log. Nothing here copies them.
 */

const STORAGE_KEY = 'ss_checkins_v1';
const SECTIONS = ['days', 'weeks', 'months'];

export const TREADMILL_ID = 'custom_treadmill_walk';

export const PAIN_LEVELS = [
    { id: 'none', label: 'None' },
    { id: 'mild', label: 'Mild discomfort' },
    { id: 'persistent', label: 'Persistent or getting worse' },
    { id: 'significant', label: 'Significant or new symptoms' }
];

export const PAIN_AREAS = ['Neck', 'Shoulder', 'Elbow', 'Wrist', 'Upper back', 'Lower back', 'Chest', 'Hip', 'Knee', 'Ankle'];

// Parts of the daily check-in that can be hidden. Hidden to start with; earlier answers are kept.
export const OPTIONAL_PARTS = [
    { id: 'evening', label: 'Evening check-in' },
    { id: 'energy', label: 'Energy' },
    { id: 'soreness', label: 'Muscle soreness' },
    { id: 'pain', label: 'Pain' }
];

export const MISSED_REASONS = [
    { id: 'tired', label: 'Too tired' },
    { id: 'pain', label: 'Pain or injury' },
    { id: 'ill', label: 'Ill' },
    { id: 'time', label: 'No time' },
    { id: 'other', label: 'Other' }
];

export const BENCHMARK_LIFTS = [
    { id: 'bench_press', label: 'Bench press' },
    { id: 'custom_incline_bench_press', label: 'Incline bench' },
    { id: 'custom_seated_shoulder_press', label: 'Shoulder press' },
    { id: 'custom_chest_supported_row', label: 'Row' },
    { id: 'custom_box_squat', label: 'Box squat' },
    { id: 'custom_deadlift_from_pins', label: 'Deadlift from pins' }
];

// ---------------------------------------------------------------------------
// Dates: local 'YYYY-MM-DD' keys, weeks run Monday to Sunday
// ---------------------------------------------------------------------------

export function toDateKey(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Noon, so a clock change never moves the date
export function fromDateKey(key) {
    const [y, m, d] = String(key).split('-').map(Number);
    return new Date(y, m - 1, d || 1, 12);
}

export function addDays(key, n) {
    const d = fromDateKey(key);
    d.setDate(d.getDate() + n);
    return toDateKey(d);
}

export function weekStartOf(key) {
    return addDays(key, -((fromDateKey(key).getDay() + 6) % 7));
}

export function addMonths(monthKey, n) {
    const d = fromDateKey(`${monthKey}-01`);
    d.setMonth(d.getMonth() + n);
    return toDateKey(d).slice(0, 7);
}

export function monthRange(monthKey) {
    return { from: `${monthKey}-01`, to: addDays(`${addMonths(monthKey, 1)}-01`, -1) };
}

// ---------------------------------------------------------------------------
// Records. Always read from storage, so another open tab is never written over.
// ---------------------------------------------------------------------------

function readAll() {
    let data = null;
    try { data = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) { data = null; }
    const out = {
        version: 1,
        proteinTarget: (data && Number(data.proteinTarget)) || null,
        proteinTargetAt: (data && data.proteinTargetAt) || ''
    };
    out.shown = {};
    OPTIONAL_PARTS.forEach(p => { out.shown[p.id] = Boolean(data && data.shown && data.shown[p.id] === true); });
    SECTIONS.forEach(s => {
        out[s] = data && data[s] && typeof data[s] === 'object' && !Array.isArray(data[s]) ? data[s] : {};
    });
    return out;
}

function writeAll(data) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

// Told about answers entered on this device, so they can be synced
let changeListener = null;
function changed() {
    if (changeListener) changeListener();
}

// When an answer was given: its own time, or the record's for ones saved before v7.0
const META = ['updatedAt', '_at'];
function answerTime(rec, field) {
    return String((rec._at && rec._at[field]) || (field in rec ? rec.updatedAt : '') || '');
}

// Two copies of one record, answer by answer, so steps saved in Safari and a walk added in the
// home screen app on the same day both survive. The newer answer (or removal) wins.
function mergeRecords(a, b) {
    const out = { _at: {} };
    const fields = new Set([a, b].flatMap(r => [...Object.keys(r), ...Object.keys(r._at || {})]).filter(f => !META.includes(f)));
    fields.forEach(f => {
        const [ta, tb] = [answerTime(a, f), answerTime(b, f)];
        const from = ta !== tb ? (ta > tb ? a : b)
            : (JSON.stringify(a[f] ?? '') >= JSON.stringify(b[f] ?? '') ? a : b); // same pick on every device
        if (f in from) out[f] = from[f];
        out._at[f] = ta > tb ? ta : tb;
    });
    out.updatedAt = [a.updatedAt, b.updatedAt].map(t => String(t || '')).sort()[1];
    return out;
}

// The database may return the same record with its keys in another order
function sameContent(a, b) {
    const sorted = (v) => (v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v);
    return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}

function patchRecord(section, key, patch) {
    const all = readAll();
    const now = new Date().toISOString();
    const prev = all[section][key] || {};
    const at = {};
    Object.keys({ ...prev, ...(prev._at || {}) }).filter(f => !META.includes(f)).forEach(f => { at[f] = answerTime(prev, f); });
    Object.keys(patch).forEach(f => { at[f] = now; });
    const next = { ...prev, ...patch, updatedAt: now, _at: at };
    // An emptied answer is "not recorded", never zero
    Object.keys(next).forEach(k => { if (next[k] === null || next[k] === undefined || next[k] === '') delete next[k]; });
    all[section][key] = next;
    writeAll(all);
    changed();
    return next;
}

export const checkins = {
    getDay: (date) => readAll().days[date] || {},
    getDays: () => readAll().days,
    saveDay: (date, patch) => patchRecord('days', date, patch),
    getWeek: (weekStart) => readAll().weeks[weekStart] || {},
    saveWeek: (weekStart, patch) => patchRecord('weeks', weekStart, patch),
    getMonth: (month) => readAll().months[month] || {},
    getMonths: () => readAll().months,
    saveMonth: (month, patch) => patchRecord('months', month, patch),
    getShown: () => readAll().shown,
    toggleShown(id) {
        const all = readAll();
        all.shown[id] = !all.shown[id];
        writeAll(all);
    },
    getProteinTarget: () => readAll().proteinTarget,
    setProteinTarget(grams) {
        const all = readAll();
        all.proteinTarget = grams || null;
        all.proteinTargetAt = new Date().toISOString();
        writeAll(all);
        changed();
    },

    onChange(listener) { changeListener = listener; },

    // One cloud row per day, week and month, plus one for the protein target
    toRows() {
        const all = readAll();
        const rows = SECTIONS.flatMap(s => Object.entries(all[s]).map(([key, rec]) => (
            { id: `${s}:${key}`, data: rec, updated_at: rec.updatedAt }
        )));
        if (all.proteinTargetAt) {
            rows.push({
                id: 'target',
                data: { proteinTarget: all.proteinTarget, updatedAt: all.proteinTargetAt },
                updated_at: all.proteinTargetAt
            });
        }
        return rows;
    },

    // Takes in cloud rows (the newer copy of each answer wins). Returns whether anything here changed,
    // and the rows the cloud is missing or has a different copy of.
    mergeRows(rows) {
        const before = JSON.stringify(readAll());
        const incoming = { days: {}, weeks: {}, months: {} };
        const cloud = {};
        rows.forEach(({ id, data }) => {
            if (!data || typeof data !== 'object') return;
            cloud[id] = data;
            const [section, key] = String(id).split(':');
            if (id === 'target') {
                incoming.proteinTarget = data.proteinTarget;
                incoming.proteinTargetAt = data.updatedAt;
            } else if (incoming[section] && key) {
                incoming[section][key] = data;
            }
        });
        this.importData(incoming);
        return {
            changed: before !== JSON.stringify(readAll()),
            toPush: this.toRows().filter(r => !(r.id in cloud) || !sameContent(r.data, cloud[r.id]))
        };
    },

    exportData: readAll,

    // Restoring a backup: the newer copy of each answer is kept
    importData(incoming) {
        if (!incoming || typeof incoming !== 'object') return;
        const all = readAll();
        SECTIONS.forEach(s => {
            const other = incoming[s];
            if (!other || typeof other !== 'object' || Array.isArray(other)) return;
            Object.entries(other).forEach(([key, rec]) => {
                if (!/^\d{4}-\d{2}(-\d{2})?$/.test(key) || !rec || typeof rec !== 'object') return;
                const mine = all[s][key];
                const merged = mine ? mergeRecords(mine, rec) : rec;
                if (!mine || !sameContent(merged, mine)) all[s][key] = merged;
            });
        });
        const targetAt = String(incoming.proteinTargetAt || '');
        if (targetAt > all.proteinTargetAt || (!all.proteinTargetAt && !all.proteinTarget)) {
            all.proteinTarget = Number(incoming.proteinTarget) || null;
            all.proteinTargetAt = targetAt;
        }
        writeAll(all);
    }
};

// ---------------------------------------------------------------------------
// Figures from the workout log
// ---------------------------------------------------------------------------

const workingSets = (ex) => (ex.sets || []).filter(s => s.completed && !s.isWarmup);

function sessionsBetween(sessions, from, to) {
    return sessions.filter(s => {
        const key = toDateKey(new Date(s.date));
        return key >= from && key <= to;
    });
}

export function treadmillMinutes(session) {
    // The treadmill walk is logged as an exercise with its minutes entered as reps
    return (session.exercises || [])
        .filter(ex => ex.exerciseId === TREADMILL_ID)
        .reduce((sum, ex) => sum + workingSets(ex).reduce((n, s) => n + (Number(s.actualReps) || 0), 0), 0);
}

export function resistanceSets(session) {
    return (session.exercises || [])
        .filter(ex => ex.exerciseId !== TREADMILL_ID)
        .reduce((n, ex) => n + workingSets(ex).length, 0);
}

// What the workout log says about one day, or null when nothing was logged
export function loggedWorkout(sessions, date, getRoutine) {
    const list = sessionsBetween(sessions, date, date);
    if (list.length === 0) return null;
    let partial = false;
    let missing = 0;
    list.forEach(s => {
        const done = new Set((s.exercises || []).map(ex => ex.exerciseId));
        const routine = getRoutine(s.workoutType);
        missing += routine ? routine.exercises.filter(item => !done.has(item.exerciseId)).length : 0;
        if ((s.exercises || []).some(ex => ex.endedEarly)) partial = true;
    });
    return {
        sessions: list,
        status: partial || missing > 0 ? 'partial' : 'yes',
        missing,
        exercises: list.reduce((n, s) => n + (s.exercises || []).length, 0),
        sets: list.reduce((n, s) => n + resistanceSets(s), 0),
        treadmill: list.reduce((n, s) => n + treadmillMinutes(s), 0)
    };
}

// Heaviest working set in a period; more reps wins at the same weight
export function bestSet(sessions, exerciseId, from, to) {
    let best = null;
    sessionsBetween(sessions, from, to).forEach(s => {
        (s.exercises || []).filter(ex => ex.exerciseId === exerciseId).forEach(ex => {
            workingSets(ex).forEach(set => {
                const weight = Number(set.weight) || 0;
                const reps = Number(set.actualReps) || 0;
                if (reps < 1) return;
                if (!best || weight > best.weight || (weight === best.weight && reps > best.reps)) best = { weight, reps };
            });
        });
    });
    return best;
}

// The first session with this lift, then last month and this month
export function benchmarkProgress(sessions, exerciseId, monthKey) {
    const dates = sessions
        .filter(s => (s.exercises || []).some(ex => ex.exerciseId === exerciseId && workingSets(ex).length))
        .map(s => toDateKey(new Date(s.date)))
        .sort();
    const cur = monthRange(monthKey);
    const prev = monthRange(addMonths(monthKey, -1));
    const first = dates[0];
    return {
        start: first && first <= cur.to ? bestSet(sessions, exerciseId, first, first) : null,
        previous: bestSet(sessions, exerciseId, prev.from, prev.to),
        current: bestSet(sessions, exerciseId, cur.from, cur.to)
    };
}

// ---------------------------------------------------------------------------
// Week and month summaries
// ---------------------------------------------------------------------------

// { avg, n } or null, so a figure always carries how many days it rests on
export function average(values) {
    const nums = values.filter(v => v !== null && v !== undefined && v !== '').map(Number).filter(Number.isFinite);
    if (nums.length === 0) return null;
    return { avg: nums.reduce((a, b) => a + b, 0) / nums.length, n: nums.length };
}

/**
 * Everything recorded between two dates. Days after `today` are not counted as missing.
 * source: { days, sessions, bodyEntries, proteinTarget }
 */
export function summarise(source, from, to, today = toDateKey()) {
    const end = to < today ? to : today;
    const keys = [];
    for (let k = from; k <= end; k = addDays(k, 1)) keys.push(k);
    const days = keys.map(date => ({ date, ...(source.days[date] || {}) }));
    const body = source.bodyEntries.filter(e => e.date >= from && e.date <= end);
    const sessions = sessionsBetween(source.sessions, from, end);
    const loggedDates = new Set(sessions.map(s => toDateKey(new Date(s.date))));
    const sum = (list) => list.reduce((n, v) => n + (Number(v) || 0), 0);
    const avgOf = (field) => average(days.map(d => d[field]));

    // An answer about a missed workout stops counting once a workout is logged that day
    const unlogged = days.filter(d => !loggedDates.has(d.date));
    const missed = unlogged.filter(d => d.workout === 'missed');
    const treadmill = sum(sessions.map(treadmillMinutes));
    const otherCardio = sum(days.map(d => d.cardioMin));

    return {
        from, to, end,
        dayCount: keys.length,
        weight: average(body.map(e => (Number(e.weightKg) > 0 ? e.weightKg : null))),
        bodyFat: average(body.map(e => (Number(e.bodyFatPct) > 0 ? e.bodyFatPct : null))),
        sleepHours: avgOf('sleepHours'),
        sleepQuality: avgOf('sleepQuality'),
        restingHr: avgOf('restingHr'),
        steps: avgOf('steps'),
        soreness: avgOf('soreness'),
        energy: avgOf('energy'),
        protein: avgOf('protein'),
        calories: avgOf('calories'),
        water: avgOf('water'),
        fibre: avgOf('fibre'),
        proteinDays: source.proteinTarget
            ? days.filter(d => Number(d.protein) >= source.proteinTarget).length
            : null,
        loggedSessions: sessions.length,
        unloggedSessions: unlogged.filter(d => d.workout === 'trained').length,
        missed,
        sets: sum(sessions.map(resistanceSets)),
        treadmill,
        otherCardio,
        cardio: treadmill + otherCardio,
        distanceKm: sum(days.map(d => d.distanceKm)),
        pain: days.filter(d => d.pain && d.pain !== 'none'),
        painAnswers: days.filter(d => d.pain).length,
        mornings: days.filter(d => d.morningDoneAt).length,
        evenings: days.filter(d => d.eveningDoneAt).length
    };
}

export function hasRecords(s) {
    return s.loggedSessions > 0 || s.mornings > 0 || s.evenings > 0;
}

// Latest value of a body measurement in, and before, a month, plus the first one ever
export function measurementHistory(points, monthKey) {
    const { from, to } = monthRange(monthKey);
    const sorted = points
        .filter(p => p.value !== null && p.value !== undefined && Number(p.value) > 0 && p.date <= to)
        .sort((a, b) => a.date.localeCompare(b.date));
    const inMonth = sorted.filter(p => p.date >= from);
    const before = sorted.filter(p => p.date < from);
    return {
        current: inMonth[inMonth.length - 1] || null,
        previous: before[before.length - 1] || null,
        first: before[0] || null
    };
}

// Which check-in to offer on Home right now
export function nextCheckin(source, now = new Date()) {
    const today = toDateKey(now);
    const hour = now.getHours();
    const day = source.days[today] || {};
    const evening = Boolean(source.shown && source.shown.evening);
    // With the evening part hidden there is one check-in, offered all day
    if (!day.morningDoneAt && (hour < 15 || !evening)) return { type: 'morning', date: today };
    if (evening && !day.eveningDoneAt && hour >= 17) return { type: 'evening', date: today };

    const weekday = now.getDay();
    if (weekday === 0 || weekday === 1) {
        const week = weekStartOf(weekday === 0 ? today : addDays(today, -1));
        const s = summarise(source, week, addDays(week, 6), today);
        if (!(source.weeks[week] || {}).reviewedAt && hasRecords(s)) return { type: 'week', date: week };
    }
    const lastDay = addDays(today, 1).endsWith('-01');
    if (lastDay || now.getDate() <= 3) {
        const month = lastDay ? today.slice(0, 7) : addMonths(today.slice(0, 7), -1);
        const range = monthRange(month);
        const s = summarise(source, range.from, range.to, today);
        if (!(source.months[month] || {}).reviewedAt && hasRecords(s)) return { type: 'month', date: month };
    }
    return { type: 'none', date: today };
}
