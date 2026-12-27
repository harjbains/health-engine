/**
 * Tests for custom routines, custom exercises and text size (v4.0)
 * Run: node test-custom-routines.mjs
 */
import { JSDOM } from 'jsdom';

const dom = new JSDOM(`<!DOCTYPE html><html><body></body></html>`, { url: 'http://localhost/' });
global.window = dom.window;
global.document = dom.window.document;
const mem = {};
global.localStorage = {
    getItem: (k) => (k in mem ? mem[k] : null),
    setItem: (k, v) => { mem[k] = String(v); },
    removeItem: (k) => { delete mem[k]; },
    clear: () => { Object.keys(mem).forEach(k => delete mem[k]); }
};

const { store } = await import('./js/store.js');

let failed = 0;
function assert(cond, msg) {
    if (cond) console.log('✅', msg);
    else { console.error('❌', msg); failed++; }
}

store.resetAllData(false);

// Defaults: A and B routines, A first
assert(store.getRoutines().map(r => r.id).join(',') === 'A,B', 'Default routines are Workout A and B');
assert(store.getNextWorkoutType() === 'A', 'First workout is A');

// Custom exercise
const goblet = store.createExercise({
    name: 'Goblet Squat', defaultSets: 3, defaultReps: 12, currentWeight: 16, increment: 2,
    notes: 'Elbows inside knees', mediaUrl: 'https://example.com/goblet.gif', mediaType: 'image'
});
assert(goblet.id.startsWith('custom_') && goblet.custom, 'Custom exercise gets a custom_ id');
assert(store.getLibraryExercises().some(e => e.id === goblet.id), 'Custom exercise is in the library');

const plank = store.createExercise({ name: 'Push Up', defaultSets: 3, defaultReps: 15, currentWeight: 0, increment: 0 });
assert(plank.increment === 0, 'Increment of 0 is kept (not replaced by 2.5)');

// Custom routine
const legs = store.saveRoutine({
    name: 'Legs Day',
    exercises: [{ exerciseId: goblet.id, sets: 4, reps: 10 }, { exerciseId: plank.id, sets: 2, reps: 20 }]
});
assert(store.getRoutines().length === 3, 'Routine added');

// Rotation A -> B -> Legs -> A
function runWorkout(type, success = true) {
    store.startWorkout(type);
    const w = store.getActiveWorkout();
    w.exercises.forEach(ex => ex.sets.forEach(s => { s.completed = true; s.actualReps = success ? s.targetReps : 0; }));
    store.saveActiveWorkout();
    // make sure each session gets a distinct, increasing date
    const s = store.finishActiveWorkout();
    return s;
}
const sA = runWorkout('A');
sA.date = new Date(Date.now() - 3000).toISOString();
const sB = runWorkout('B');
sB.date = new Date(Date.now() - 2000).toISOString();
assert(store.getNextWorkoutType() === legs.id, 'After B comes the custom routine');

store.startWorkout(legs.id);
const active = store.getActiveWorkout();
assert(active.workoutName === 'Legs Day', 'Active workout carries the routine name');
assert(active.exercises[0].sets.length === 4 && active.exercises[0].targetReps === 10, 'Per-routine sets and reps are used');
assert(active.exercises[0].weight === 16, 'Custom exercise starts at its set weight');
active.exercises.forEach(ex => ex.sets.forEach(s => { s.completed = true; s.actualReps = s.targetReps; }));
store.saveActiveWorkout();
const sL = store.finishActiveWorkout();
assert(sL.workoutType === legs.id, 'Session stores the routine id');
assert(store.getNextWorkoutType() === 'A', 'Rotation wraps back to Workout A');
assert(store.getRoutineName(sL.workoutType) === 'Legs Day', 'History can resolve the routine name');

const gobletSug = store.getSuggestedWeight(goblet.id);
assert(gobletSug.suggestedWeight === 18, 'Custom exercise progresses by its own increment (16 -> 18)');
const pushSug = store.getSuggestedWeight(plank.id);
assert(pushSug.suggestedWeight === 0 && pushSug.delta === 0, 'Bodyweight exercise with 0 increment stays at 0');

// Deload floor for custom exercises is 0, not the 20 kg bar
store.updateExercise(goblet.id, { consecutiveFailures: 3, currentWeight: 10 });
const deload = store.getDeloadRecommendation(goblet.id);
assert(deload && deload.suggestedWeight < 20, 'Custom exercise deload is not forced up to 20 kg');
store.updateExercise(goblet.id, { consecutiveFailures: 0, currentWeight: 18 });

// Edit details incl. media
store.saveExerciseDetails('squat', { mediaUrl: 'https://example.com/squat.mp4', mediaType: 'video', notes: 'Knees out' });
assert(store.getExercise('squat').mediaUrl.endsWith('squat.mp4'), 'Built-in exercise can get a demo video');

// Config snapshot round trip (what syncs between devices)
const snap = JSON.parse(JSON.stringify(store.getConfigSnapshot()));
assert(snap.exerciseMeta.squat.notes === 'Knees out' && snap.routines.length === 3, 'Config snapshot holds routines and exercise extras');

// Archive exercise removes it from routines but keeps history
store.archiveExercise(plank.id);
assert(!store.getLibraryExercises().some(e => e.id === plank.id), 'Removed exercise leaves the library');
assert(!store.getRoutine(legs.id).exercises.some(i => i.exerciseId === plank.id), 'Removed exercise leaves routines');
assert(store.getSessions().some(s => s.exercises.some(e => e.exerciseId === plank.id)), 'History still has the removed exercise');

// Delete routine keeps name for history
store.deleteRoutine(legs.id);
assert(store.getRoutines().length === 2, 'Deleted routine hidden from routines');
assert(store.getRoutineName(legs.id) === 'Legs Day', 'Deleted routine name still shows in history');

// Reorder
store.moveRoutine('B', -1);
assert(store.getRoutines()[0].id === 'B', 'Routines can be reordered');

// Text size
assert(store.setTextScale(1.35) === 1.35, 'Text size set to 135%');
assert(store.setTextScale(5) === 2, 'Text size clamps at 200%');
assert(store.setTextScale(0.2) === 0.9, 'Text size clamps at 90%');

// Backup round trip keeps routines
const backup = store.exportData();
store.resetAllData(false);
assert(store.getRoutines().length === 2 && store.getRoutines()[0].id === 'A', 'Reset restores default routines');
store.importData(backup);
assert(store.getRoutines()[0].id === 'B' && store.getRoutine(legs.id), 'Backup restore brings routines back');

// --- v4.0 logger: warm-ups, extra sets, start from last session ---
store.resetAllData(false);
const row = store.createExercise({ name: 'Cable Row', defaultSets: 3, defaultReps: 10, currentWeight: 30, increment: 2.5 });
assert(store.getStartMode(row) === 'last', 'Custom exercises start from last session by default');
assert(store.getStartMode(store.getExercise('squat')) === 'progression', 'Barbell lifts keep auto progression');
store.saveRoutine({ name: 'Pull', exercises: [{ exerciseId: row.id, sets: 3, reps: 10 }] });
const pull = store.getRoutines().find(r => r.name === 'Pull');
store.startWorkout(pull.id);
let wk = store.getActiveWorkout();
const warm = store.addSetToCurrentExercise(true);
assert(warm.isWarmup && wk.exercises[0].sets[0] === warm, 'Warm-up set goes before the working sets');
assert(warm.weight < 30, 'Warm-up weight is lighter than the working weight');
store.addSetToCurrentExercise(false);
assert(wk.exercises[0].sets.filter(s => !s.isWarmup).length === 4, 'Extra working set added mid-workout');
// log everything: warm-up 12x8, working 30, 32.5, 32.5, 30
const weights = [12, 30, 32.5, 32.5, 30];
wk.currentSetIndex = 0;
weights.forEach(wt => { const r = store.recordCurrentSet(wk.exercises[0].sets[wk.currentSetIndex].targetReps, wt); });
assert(store.isWorkoutComplete(), 'All sets logged in order');
assert(wk.exercises[0].weight === 30, 'Warm-ups never change the working weight');
store.finishActiveWorkout();
store.startWorkout(pull.id);
wk = store.getActiveWorkout();
const sets = wk.exercises[0].sets;
assert(sets[0].isWarmup && sets[0].weight === 12, 'Last warm-up comes back automatically');
assert(sets.filter(s => !s.isWarmup).map(s => s.weight).join(',') === '30,32.5,32.5', 'Working sets start from last session (per set)');
const prev = store.getPreviousSet(row.id, sets[2], sets);
assert(prev && prev.weight === 32.5, 'Previous column pairs set 2 with last set 2');
store.toggleWarmupForSet(1);
assert(sets.length === 4 && wk.exercises[0].sets.filter(s => s.isWarmup).length === 2, 'A working set can be re-marked as warm-up');
store.removeSetFromCurrentExercise(0);
assert(wk.exercises[0].sets.length === 3, 'A set can be removed');
store.clearActiveWorkout();

assert(store.getSettings().theme === 'light', 'Light theme is the default');
store.setTheme('dark');
assert(store.getConfigSnapshot().theme === 'dark', 'Theme syncs with the app config');

// --- v4.2 equipment + plates ---
const { getEquipment } = await import('./js/store.js');
const { computeLoading, describeSide } = await import('./js/plates.js');
assert(getEquipment(store.getExercise('squat')) === 'barbell', 'Squat counts as barbell by default');
const curl = store.createExercise({ name: 'EZ Curl', equipment: 'ez_bar' });
assert(getEquipment(curl) === 'ez_bar', 'Custom exercise keeps its equipment');
store.saveExerciseDetails(curl.id, { equipment: 'dumbbells' });
assert(getEquipment(store.getExercise(curl.id)) === 'dumbbells', 'Equipment can be changed');
assert(store.getConfigSnapshot().exerciseMeta[curl.id].equipment === 'dumbbells', 'Equipment syncs with the app config');
assert(describeSide(computeLoading(100).perSide) === '25 + 15', '100 kg = 25 + 15 each side');
assert(describeSide(computeLoading(96).perSide) === '25 + 10 + 2.5 + 0.5', '96 kg = 25 + 10 + 2.5 + 0.5 each side');
assert(computeLoading(20).perSide.length === 0, '20 kg is the empty bar');
assert(computeLoading(23).exact && describeSide(computeLoading(23).perSide) === '1 + 0.5', 'Micro plates cover small jumps');

// Ending a workout early
store.resetAllData(false);
store.startWorkout('A');
const early = store.getActiveWorkout();
const [startedId, untouchedId] = early.exercises.map(e => e.exerciseId);
const startedWeight = early.exercises[0].weight;
const untouchedWeight = store.getSuggestedWeight(untouchedId).suggestedWeight;
store.recordCurrentSet(early.exercises[0].sets[0].targetReps, startedWeight);
const savedEarly = store.finishActiveWorkout();
assert(savedEarly.exercises.length === 1 && savedEarly.exercises[0].sets.length === 1, 'Ending early saves only the logged sets');
assert(store.getExercise(startedId).consecutiveFailures === 0, 'Ending early is not counted as a failed session');
assert(store.getSuggestedWeight(startedId).suggestedWeight === startedWeight, 'A part-done exercise repeats its weight');
assert(store.getSuggestedWeight(untouchedId).suggestedWeight === untouchedWeight, 'An exercise not started keeps its weight');

store.startWorkout('A');
const missed = store.getActiveWorkout().exercises[0].sets[0];
store.recordCurrentSet(missed.targetReps - 2, missed.weight);
store.finishActiveWorkout();
assert(store.getExercise(startedId).consecutiveFailures === 1, 'Missed reps still count as a failed session when ending early');

store.startWorkout('A');
const countBefore = store.getSessions().length;
assert(store.finishActiveWorkout() === null && store.getSessions().length === countBefore, 'A workout with nothing logged is not saved');
assert(store.getActiveWorkout() === null, 'No workout is left open');

// --- Exercise images are protected (v6.5) ---
const img = (id) => store.getExercise(id).mediaUrl;
const A1 = 'https://example.com/new-squat.gif';
store.saveExerciseDetails('squat', { mediaUrl: A1, mediaType: 'image' });
const goodSnap = JSON.parse(JSON.stringify(store.getConfigSnapshot()));

store.saveExerciseDetails('squat', { notes: 'New note' });
assert(img('squat') === A1, 'Editing other details leaves the image alone');
store.updateExercise('squat', { mediaUrl: '', increment: 5 });
assert(img('squat') === A1, 'Other code paths cannot clear an image');

store.applyConfigSnapshot({ exerciseMeta: { squat: { mediaUrl: 'https://example.com/old.gif', notes: 'x' } } });
assert(img('squat') === A1, 'A cloud copy from an older app version cannot replace an image');
store._mergeImages({ squat: { url: 'https://example.com/old.gif', type: 'image', at: 1 } });
assert(img('squat') === A1, 'An older choice from another device cannot replace an image');
store._mergeImages({ squat: { url: '', type: '', at: 1 } });
assert(img('squat') === A1, 'An older removal cannot delete an image');
assert(store._mergeImages({}) === true, 'A cloud copy without the image gets it back');

const backupWithout = JSON.parse(store.exportData ? store.exportData() : '{}');
Object.values(backupWithout.exercises).forEach(e => { e.mediaUrl = 'https://example.com/backup.gif'; });
delete backupWithout.exerciseImages;
store.importData(JSON.stringify(backupWithout));
assert(img('squat') === A1, 'Restoring an old backup keeps the image');
store.resetAllData(false);
assert(img('squat') === A1, 'Resetting all data keeps the image');
store.init();
assert(img('squat') === A1, 'Reopening the app keeps the image');

store.saveExerciseDetails('squat', { mediaUrl: '', mediaType: '' });
assert(img('squat') === '', 'The user can remove an image');
store._mergeImages(goodSnap.exerciseImages);
assert(img('squat') === '', 'A removed image does not come back from an older copy');
store._mergeImages({ squat: { url: A1, type: 'image', at: Date.now() + 5000 } });
assert(img('squat') === A1, 'A newer upload on another device arrives here');

// First open of v6.5: old images are cleared once, and noted so they can be restored
localStorage.removeItem('ss_exercise_images_v1');
localStorage.removeItem('ss_removed_images_v1');
const raw = JSON.parse(localStorage.getItem('ss_exercises_v1'));
raw.squat.mediaUrl = 'idb:m_1_old';
localStorage.setItem('ss_exercises_v1', JSON.stringify(raw));
store.init();
assert(img('squat') === '', 'Old images are cleared on the first open');
assert(JSON.parse(localStorage.getItem('ss_removed_images_v1')).images.squat.url === 'idb:m_1_old', 'Old choices are noted for a restore');
store.saveExerciseDetails('squat', { mediaUrl: A1, mediaType: 'image' });
store.init();
assert(img('squat') === A1, 'The clean-up never runs twice');

if (failed) {
    console.error(`\n${failed} test(s) failed`);
    process.exit(1);
}
console.log('\nAll custom routine tests passed');
