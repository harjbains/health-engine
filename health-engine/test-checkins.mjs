/**
 * Tests for the daily, weekly and monthly check-ins (v6.6)
 * Run: node test-checkins.mjs
 */
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost/' });
global.window = dom.window;
global.document = dom.window.document;
global.localStorage = dom.window.localStorage;

const { store } = await import('./js/store.js');
const c = await import('./js/checkins.js');
const { checkins } = c;

let failed = 0;
function assert(cond, msg) {
    if (cond) console.log('✅', msg);
    else { console.error('❌', msg); failed++; }
}

const work = (weight, reps, extra = {}) => ({ weight, actualReps: reps, targetReps: 8, completed: true, isWarmup: false, ...extra });
const at = (key, hour = 18) => { const d = c.fromDateKey(key); d.setHours(hour); return d.toISOString(); };
const session = (key, exercises, workoutType = 'r_x') => ({ id: 's_' + key, date: at(key), workoutType, exercises });

// Dates
assert(c.weekStartOf('2026-12-27') === '2026-12-21', 'A Sunday belongs to the week that began on Monday');
assert(c.weekStartOf('2026-12-28') === '2026-12-28', 'A Monday starts a new week');
assert(c.addDays('2026-12-31', 1) === '2027-01-01', 'Days carry over the new year');
assert(c.addMonths('2026-01', -1) === '2025-12', 'Months carry over the new year');
assert(c.monthRange('2028-02').to === '2028-02-29', 'Month end handles a leap year');

// Saving
checkins.saveDay('2026-12-21', { sleepHours: 7, soreness: 0, pain: 'none' });
checkins.saveDay('2026-12-21', { energy: 4 });
assert(checkins.getDay('2026-12-21').sleepHours === 7 && checkins.getDay('2026-12-21').energy === 4, 'Answers add to the same day');
assert(checkins.getDay('2026-12-21').soreness === 0, 'Zero soreness is a real answer');
checkins.saveDay('2026-12-21', { energy: null });
assert(!('energy' in checkins.getDay('2026-12-21')), 'A cleared answer is not recorded, rather than zero');
checkins.saveDay('2026-12-22', { sleepHours: 8, protein: 160, cardioMin: 30, distanceKm: 2.5, pain: 'mild', painAreas: ['Knee'], workout: 'missed', missedReason: 'tired' });
checkins.saveDay('2026-12-23', { protein: 120, workout: 'missed', missedReason: 'pain' });

// Week
const sessions = [
    session('2026-12-21', [
        { exerciseId: 'bench_press', sets: [work(40, 5, { isWarmup: true }), work(60, 8), work(60, 7), work(60, 0, { completed: false })] },
        { exerciseId: c.TREADMILL_ID, sets: [work(0, 20)] }
    ]),
    session('2026-12-22', [{ exerciseId: 'squat', sets: [work(80, 8)] }])
];
const bodyEntries = [
    { date: '2026-12-21', weightKg: 85, bodyFatPct: null },
    { date: '2026-12-22', weightKg: 84, bodyFatPct: 20 },
    { date: '2026-12-20', weightKg: 90, bodyFatPct: null }
];
const src = { ...checkins.exportData(), sessions, bodyEntries, proteinTarget: 150 };
const w = c.summarise(src, '2026-12-21', '2026-12-27', '2026-12-24');
assert(w.dayCount === 4, 'Days still to come are not counted as missing');
assert(w.weight.avg === 84.5 && w.weight.n === 2, 'Weekly weight averages this week\'s weigh-ins only');
assert(w.sleepHours.avg === 7.5 && w.sleepHours.n === 2, 'Sleep average uses the recorded days');
assert(w.water === null, 'Nothing recorded gives no figure, not zero');
assert(w.proteinDays === 1, 'Days on the protein target are counted');
assert(w.sets === 3, 'Working sets leave out warm-ups, unfinished sets and the treadmill');
assert(w.treadmill === 20 && w.cardio === 50, 'Cardio adds treadmill minutes from the log to other cardio');
assert(w.missed.length === 1 && w.missed[0].date === '2026-12-23', 'A missed answer is ignored once a workout is logged that day');
assert(w.pain.length === 1 && w.painAnswers === 2, 'Pain reports and answers are kept apart');

// Workout log lookup
const routine = { exercises: [{ exerciseId: 'bench_press' }, { exerciseId: c.TREADMILL_ID }] };
assert(c.loggedWorkout(sessions, '2026-12-21', () => routine).status === 'yes', 'A full workout shows as completed');
assert(c.loggedWorkout(sessions, '2026-12-22', () => ({ exercises: [{ exerciseId: 'squat' }, { exerciseId: 'deadlift' }] })).status === 'partial', 'A workout with an exercise left out is partial');
assert(c.loggedWorkout(sessions, '2026-12-24', () => routine) === null, 'A day with no workout says so');

// Month
const lifts = [
    session('2026-10-05', [{ exerciseId: 'squat', sets: [work(60, 8)] }]),
    session('2026-11-05', [{ exerciseId: 'squat', sets: [work(70, 8), work(75, 5)] }]),
    session('2026-12-05', [{ exerciseId: 'squat', sets: [work(80, 6), work(80, 8), work(100, 3, { isWarmup: true })] }])
];
const p = c.benchmarkProgress(lifts, 'squat', '2026-12');
assert(p.start.weight === 60 && p.previous.weight === 75 && p.current.weight === 80 && p.current.reps === 8, 'Benchmark shows first, last month and this month');
assert(c.benchmarkProgress(lifts, 'overhead_press', '2026-12').current === null, 'A lift that was not logged has no result');
const h = c.measurementHistory([{ date: '2026-10-01', value: 95 }, { date: '2026-11-01', value: 93 }, { date: '2026-12-02', value: 92 }, { date: '2026-12-20', value: 91 }], '2026-12');
assert(h.current.value === 91 && h.previous.value === 93 && h.first.value === 95, 'Measurements compare with last time and the start');

// What Home offers
const when = (key, hour) => new Date(at(key, hour));
const blank = { days: {}, weeks: {}, months: {}, sessions: [], bodyEntries: [] };
assert(c.nextCheckin(blank, when('2026-12-23', 8)).type === 'morning', 'Morning check-in is offered in the morning');
assert(c.nextCheckin({ ...blank, shown: { evening: true } }, when('2026-12-23', 20)).type === 'evening', 'Evening check-in is offered in the evening when shown');
assert(c.nextCheckin(blank, when('2026-12-23', 20)).type === 'morning', 'With evening hidden, the one check-in is offered all day');
assert(Object.values(checkins.getShown()).every(v => v === false), 'Evening, energy, soreness and pain start hidden');
checkins.toggleShown('energy');
assert(checkins.getShown().energy && !checkins.getShown().pain, 'A hidden part can be brought back');
checkins.toggleShown('energy');

// Apple Health figures
const { parseHealthText } = await import('./js/health-import.js');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
assert(same(parseHealthText('sleep=6.4 hr&rhr=58 count/min&steps=2,577 count&steps_yesterday=3 120'), { sleepHours: 6.4, restingHr: 58, steps: 2577, stepsYesterday: 3120 }), 'Sleep, heart rate and steps are read');
assert(['6:24', '6h 24m', '384 min', '23040', '23,040 sec'].every(t => parseHealthText('sleep=' + t).sleepHours === 6.4), 'Sleep is read in hours, minutes or seconds');
assert(Math.round(parseHealthText('weight=296 lb').weightKg) === 134, 'Pounds become kilos');
assert(same(parseHealthText('sleep=&steps=abc&rhr=900'), {}) && same(parseHealthText('hello there'), {}), 'Missing, odd or unrelated text saves nothing');
const { latestOf, weekSoFar } = await import('./js/dashboard.js');
const dd = { '2026-12-22': { steps: 3000 }, '2026-12-23': { steps: 5000, cardioMin: 10 }, '2026-12-10': { sleepHours: 7 } };
assert(latestOf(dd, 'steps', '2026-12-24').value === 5000 && latestOf(dd, 'steps', '2026-12-24').week.avg === 4000, 'Dashboard shows the latest figure and the average');
assert(latestOf(dd, 'sleepHours', '2026-12-24') === null, 'Old figures are not shown as current');
const wk = weekSoFar(dd, sessions, '2026-12-23');
assert(wk.length === 7 && wk.filter(d => d.workout).length === 2 && wk[0].walk === 20 && wk[2].walk === 10, 'The week shows workouts and walks');
const done = { ...src, days: { ...src.days, '2026-12-27': { morningDoneAt: 'x', eveningDoneAt: 'x' } } };
assert(c.nextCheckin(done, when('2026-12-27', 20)).date === '2026-12-21', 'Sunday offers the weekly review');
assert(c.nextCheckin({ ...done, weeks: { '2026-12-21': { reviewedAt: 'x' } } }, when('2026-12-27', 20)).type === 'none', 'A finished review is not offered again');
const newYear = { ...src, days: { ...src.days, '2027-01-01': { morningDoneAt: 'x' } } };
const jan = c.nextCheckin(newYear, when('2027-01-01', 9));
assert(jan.type === 'month' && jan.date === '2026-12', 'The start of a month offers last month\'s review');

// Backup and reset
checkins.saveMonth('2026-12', { armCm: 36 });
const backup = store.exportData();
checkins.saveDay('2026-12-22', { sleepHours: 6 });
const newer = checkins.exportData();
newer.days['2026-12-22'].updatedAt = '2099-01-01T00:00:00Z';
localStorage.setItem('ss_checkins_v1', JSON.stringify(newer));
store.importData(backup);
assert(checkins.getDay('2026-12-22').sleepHours === 6, 'Restoring an older backup keeps a newer answer');
store.resetAllData(false);
assert(Object.keys(checkins.getDays()).length === 0, 'Resetting all data clears check-ins');
store.importData(backup);
assert(checkins.getDay('2026-12-22').sleepHours === 8 && checkins.getMonth('2026-12').armCm === 36, 'A backup brings check-ins back');
const old = JSON.parse(backup);
delete old.checkins;
store.importData(JSON.stringify(old));
assert(checkins.getDay('2026-12-22').sleepHours === 8, 'A backup from before check-ins leaves them alone');
// Sync between devices: the newer copy of each record wins
const early = '2020-01-01T00:00:00Z';
const late = '2099-01-01T00:00:00Z';
checkins.setProteinTarget(150);
const merged = checkins.mergeRows([
    { id: 'days:2026-12-21', data: { sleepHours: 5, updatedAt: late } },
    { id: 'days:2026-12-22', data: { sleepHours: 1, updatedAt: early } },
    { id: 'target', data: { proteinTarget: 90, updatedAt: early } }
]);
const pushed = merged.toPush.map(r => r.id);
assert(merged.changed && checkins.getDay('2026-12-21').sleepHours === 5, 'A newer cloud answer arrives here');
assert(checkins.getDay('2026-12-22').sleepHours === 8 && checkins.getProteinTarget() === 150, 'An older cloud answer changes nothing');
assert(checkins.getDay('2026-12-21').soreness === 0, 'Answers the cloud copy lacks are kept');
assert(['days:2026-12-21', 'days:2026-12-22', 'months:2026-12', 'target'].every(id => pushed.includes(id)), 'Records the cloud lacks or has a different copy of are uploaded');
assert(checkins.mergeRows(checkins.toRows()).toPush.length === 0, 'Nothing is uploaded when both sides match');
const reordered = checkins.toRows().map(r => ({ ...r, data: Object.fromEntries(Object.entries(r.data).reverse()) }));
assert(checkins.mergeRows(reordered).toPush.length === 0, 'Key order from the database makes no difference');

// Safari (Shortcut) and the home screen app save different things on the same day
checkins.saveDay('2026-12-30', { cardioMin: 10, energy: 3 });
const phone = checkins.toRows();
const mine = localStorage.getItem('ss_checkins_v1');
localStorage.removeItem('ss_checkins_v1');
checkins.saveDay('2026-12-30', { steps: 4100 });
checkins.mergeRows(phone);
assert(checkins.getDay('2026-12-30').steps === 4100 && checkins.getDay('2026-12-30').cardioMin === 10, 'Two devices\' answers for one day are combined');
await new Promise(r => setTimeout(r, 5));
checkins.saveDay('2026-12-30', { energy: null });
checkins.mergeRows(phone);
assert(!('energy' in checkins.getDay('2026-12-30')), 'An answer cleared here does not come back from an older copy');
localStorage.setItem('ss_checkins_v1', mine);
localStorage.setItem('sb-test-auth-token', 'kept');
store.resetAllData(false);
assert(localStorage.getItem('sb-test-auth-token') === 'kept', 'Resetting all data keeps the login');

localStorage.setItem('ss_checkins_v1', 'not json');
assert(Object.keys(checkins.getDays()).length === 0, 'A damaged record does not break the app');
assert(!JSON.stringify(store.getConfigSnapshot()).includes('checkins'), 'Check-ins are not part of the cloud config');

if (failed) {
    console.error(`\n${failed} test(s) failed`);
    process.exit(1);
}
console.log('\nAll check-in tests passed');
