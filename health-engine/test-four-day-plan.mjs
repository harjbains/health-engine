/** Tests for the 4-day plan (v6.7). Run: node test-four-day-plan.mjs */
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!DOCTYPE html>', { url: 'http://localhost/' });
global.window = dom.window;
global.document = dom.window.document;
const mem = {};
global.localStorage = {
    getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); },
    removeItem: k => { delete mem[k]; }, clear: () => Object.keys(mem).forEach(k => delete mem[k])
};
let failed = 0;
const assert = (c, m) => { console.log(c ? '✅' : '❌', m); if (!c) failed++; };

// An existing user: a 70 kg bench session before the plan started
mem.ss_sessions_v1 = JSON.stringify([{
    id: 'old', workoutType: 'r_purehim_mon', date: '2026-12-28T10:00:00.000Z', totalVolume: 0,
    exercises: [{ exerciseId: 'bench_press', name: 'Bench Press', weight: 70, completedSuccessfully: true,
        sets: [{ setNumber: 1, targetReps: 8, actualReps: 8, weight: 70, completed: true }] }]
}]);
const { store } = await import('./js/store.js');
const { db } = await import('./js/db.js');
const DAYS = ['r_4day_mon', 'r_4day_tue', 'r_4day_thu', 'r_4day_fri'];
const ids = () => store.getRoutines().map(r => r.id).join();

assert(ids() === DAYS.join(), 'Only the four new days are shown');
assert(store.getRoutines().every(r => r.exercises.length === 6), 'Six exercises a day');
assert(store.getRoutineName('r_purehim_mon').startsWith('Mon'), 'Old routines are archived, not lost');
assert(store.getNextWorkoutType() === 'r_4day_mon', 'Monday is up next');
assert(store.getSessions().length === 1, 'History is kept');
assert(store.getSuggestedWeight('bench_press').suggestedWeight === 55, 'Bench starts at 55 despite the old 70');

const log = [];
let clock = new Date('2027-01-04T10:00:00Z').getTime();
const RealDate = Date;
global.Date = class extends RealDate {
    constructor(...a) { super(...(a.length ? a : [clock])); }
    static now() { return clock; }
};
const DAY = 86400000;
for (let week = 1; week <= 8; week++) {
    [0, 1, 3, 4].forEach((d, i) => {
        clock = new RealDate('2027-01-04T10:00:00Z').getTime() + ((week - 1) * 7 + d) * DAY;
        const w = store.startWorkout(DAYS[i]);
        log.push({ week, day: i, sets: w.exercises.map(e => e.sets.length), w: Object.fromEntries(w.exercises.map(e => [e.exerciseId, e.weight])) });
        w.exercises.forEach(e => { e.completedSuccessfully = true; e.sets.forEach(s => { s.completed = true; s.actualReps = s.targetReps; }); });
        store.finishActiveWorkout();
    });
}
const series = (day, id) => log.filter(l => l.day === day).map(l => l.w[id]).join();
assert(series(0, 'bench_press') === '55,55,57.5,60,62.5,65,67.5,70', 'Bench: ' + series(0, 'bench_press'));
assert(series(1, 'custom_box_squat') === '40,40,42.5,45,47.5,50,52.5,55', 'Squat: ' + series(1, 'custom_box_squat'));
assert(series(3, 'custom_deadlift_from_pins') === '60,60,65,70,75,80,85,90', 'Deadlift: ' + series(3, 'custom_deadlift_from_pins'));
assert(series(0, 'custom_incline_bench_press') === '40,40,40,42,44,46,48,50' || series(0, 'custom_incline_bench_press') === '40,40,41,43,45,47,49,51', 'Incline: ' + series(0, 'custom_incline_bench_press'));
assert(series(0, 'custom_ez_bar_curl_4day') === Array(8).fill(20).join(), 'Curls stay until raised by hand');
assert(series(1, 'custom_db_lateral_raise') === Array(8).fill(2.5).join(), 'Raises start at 2.5');
assert(log[0].sets.every(n => n === 2) && log[4].sets.every(n => n === 2), 'Weeks 1-2 use 2 sets');
assert(log[8].sets.join() === '3,3,2,2,2,2', 'Week 3 uses the full sets');
global.Date = RealDate;

// Later edits and deletes survive reopening
store.deleteRoutine('r_4day_fri');
store.saveRoutine({ ...store.getRoutine('r_4day_tue'), name: 'My Tuesday' });
store.init();
assert(ids() === 'r_4day_mon,r_4day_tue,r_4day_thu' && store.getRoutine('r_4day_tue').name === 'My Tuesday', 'Edits and deletes survive reopening');

// Sync
let cloud; let pushed = 0;
db.fetchConfig = async () => ({ status: 'ok', config: JSON.parse(JSON.stringify(cloud)) });
db.upsertConfig = async (data, updatedAt) => { pushed++; cloud = { data: JSON.parse(JSON.stringify(data)), updatedAt }; return { status: 'ok' }; };
const edited = JSON.parse(JSON.stringify(store.getConfigSnapshot()));
const stale = JSON.parse(JSON.stringify(edited));
stale.routines = stale.routines.filter(r => !r.id.startsWith('r_4day_'));
stale.routines.forEach(r => { r.archived = !r.id.startsWith('r_purehim_'); });
Object.values(stale.exerciseMeta).forEach(m => { delete m.restart; });

const openStale = (at) => {
    localStorage.clear();
    localStorage.setItem('ss_plans_added_v1', JSON.stringify(['purehim_replace_ab_v1']));
    localStorage.setItem('ss_routines_v1', JSON.stringify(stale.routines));
    const ex = JSON.parse(JSON.stringify(store.exercises));
    Object.keys(ex).forEach(k => { delete ex[k].restart; });
    localStorage.setItem('ss_exercises_v1', JSON.stringify(ex));
    localStorage.setItem('ss_config_updated_at_v1', at);
    store.init();
};
cloud = { data: edited, updatedAt: '2027-02-01T00:00:00Z' };
openStale('2026-12-30T00:00:00Z');
await store._syncConfig();
assert(store.getRoutine('r_4day_tue').name === 'My Tuesday' && cloud.data.routines.some(r => r.name === 'My Tuesday'), 'A second device takes your edits rather than overwriting them');

store._runCloudOp = async fn => { await fn(); };
cloud = { data: stale, updatedAt: '2026-12-30T00:00:00Z' };
openStale('2026-12-30T00:00:00Z');
pushed = 0;
await store._syncConfig();
await new Promise(r => setTimeout(r, 20));
assert(pushed > 0 && DAYS.every(d => cloud.data.routines.some(r => r.id === d)), 'The first device sends the plan to the cloud');
cloud = { data: stale, updatedAt: '2027-03-01T00:00:00Z' };
openStale('2026-12-30T00:00:00Z');
await store._syncConfig();
assert(ids() === DAYS.join() && store.getSuggestedWeight('bench_press').suggestedWeight === 55, 'A newer cloud copy without the plan still gets it');

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log('All 4-day plan tests passed');
