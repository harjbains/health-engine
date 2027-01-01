/**
 * Importing an old list of weights and measurements (v6.10). All figures here are made up.
 * Run: node test-body-import.mjs
 */
const mem = {};
global.localStorage = {
    getItem: (k) => (k in mem ? mem[k] : null),
    setItem: (k, v) => { mem[k] = String(v); },
    removeItem: (k) => { delete mem[k]; },
    clear: () => { Object.keys(mem).forEach(k => delete mem[k]); }
};
const { store } = await import('./js/store.js');
const { db } = await import('./js/db.js');
const { parseBodyList } = await import('./js/body-import.js');

let failed = 0;
function assert(cond, msg) {
    if (cond) console.log('✅', msg);
    else { console.error('❌', msg); failed++; }
}
const opts = { today: '2024-06-01' };

const { rows, skipped } = parseBodyList(`2 Jan 2015 200.0

Lost 1st in 3 months
12 Aug 2019 190.0

05 Mar 2018 195.5 C 42.5 B 40.0 W 41.0
#########
2020
01 Feb 2010 180.0 C40.0 B 39..0 W
1 Mar 2020 181.0 C 40,5 B 39. W 40.5
----[ New plan ]----
4 Apr 2021  182.0 -- After a trip --
31 Feb 2022 180.0
1 Jul 2030 180.0
5 May 2022 1800.0 C 41.0`, opts);
const on = (d) => rows.find(r => r.date === d);

assert(rows.length === 7, 'Reads each dated line and ignores headings, dividers and notes');
assert(Math.abs(on('2015-01-02').values.weightKg - 90.72) < 0.001, 'Pounds are stored as kg');
const full = on('2018-03-05').values;
assert(full.chestCm === 107.95 && full.waistCm === 101.6 && full.hipsCm === 104.14, 'C, B and W are chest, waist and hips, inches stored as cm');
assert(on('2020-02-01') && on('2020-02-01').checkDate, 'A year earlier than its heading uses the heading and is flagged');
assert(on('2020-02-01').values.waistCm === 99.06 && !('hipsCm' in on('2020-02-01').values), 'A double dot is read and a missing value stays empty');
const slips = on('2020-03-01');
assert(slips.values.chestCm === 102.87 && slips.values.waistCm === 99.06 && slips.notes.length === 2, 'A comma and a trailing dot are read and pointed out');
assert(on('2019-08-12').checkDate && !on('2018-03-05').checkDate && !on('2015-01-02').checkDate, 'Only the line that breaks the date order is flagged');
assert(Object.keys(on('2021-04-04').values).length === 1 && on('2021-04-04').notes.length === 0, 'A note after the weight is ignored');
assert(skipped.length === 2, 'Impossible and future dates are reported, not imported');
assert(!('weightKg' in on('2022-05-05').values) && on('2022-05-05').notes.length === 1, 'A weight that cannot be right is left out and pointed out');
assert(parseBodyList('1 Jan 2020 90.0 C 100', { ...opts, weightUnit: 'kg', lengthUnit: 'cm' }).rows[0].values.chestCm === 100, 'Kilograms and centimetres work too');

// Saving
store.saveBodyEntry('2018-03-05', { weightKg: 70, waistCm: 80 });
const dry = store.importBodyHistory(rows, { dryRun: true });
assert(dry.added === 6 && dry.filled === 1 && store.getBodyEntries().length === 1, 'The preview counts without saving');
store.importBodyHistory(rows);
const kept = store.getBodyEntryByDate('2018-03-05');
assert(kept.weightKg === 70 && kept.waistCm === 80 && kept.chestCm === 107.95, 'Saved figures stay, only the gaps are filled');
const again = store.importBodyHistory(rows);
assert(again.added === 0 && again.filled === 0 && store.getBodyEntries().length === 7, 'Importing twice adds nothing');

// Nothing imported may reach the cloud
const sent = [];
global.window = { supabase: { createClient: () => ({ from: () => ({ upsert: async (r) => { sent.push(...r); return {}; } }) }) } };
for (const e of store.getBodyEntries()) await db.upsertBodyEntry(e);
assert(sent.length === 1 && sent[0].id === '2018-03-05' && sent[0].weight_kg === 70 && sent[0].chest_cm === null && sent[0].hips_cm === null,
    'Only the figure that was not imported is uploaded');

// Sync with a newer cloud copy of a day that also holds imported figures
store._isBrowserRuntime = () => true;
store._syncConfig = async () => ({ status: 'ok', changed: false });
for (const k of ['upsertExercises', 'upsertExercise', 'upsertSettings']) db[k] = async () => ({ status: 'ok' });
db.fetchAllData = async () => ({
    status: 'ok', sessions: [], exercises: {}, settings: null,
    bodyEntries: [{ id: '2018-03-05', date: '2018-03-05', weightKg: 71, bodyFatPct: null, chestCm: null, waistCm: 80, hipsCm: null, updatedAt: '2999-01-01T00:00:00Z' }]
});
sent.length = 0;
await store.syncFromCloud();
const synced = store.getBodyEntryByDate('2018-03-05');
assert(synced.weightKg === 71 && synced.chestCm === 107.95 && synced.phoneOnly.length === 2, 'A newer cloud reading is taken and the imported figures stay');
assert(store.getBodyEntries().length === 7 && sent.length === 0, 'A sync keeps the imported days and uploads none of them');

// A day changed here while offline is sent, without the imported figures and without blanking the cloud's own
db.fetchAllData = async () => ({
    status: 'ok', sessions: [], exercises: {}, settings: null,
    bodyEntries: [{ id: '2018-03-05', date: '2018-03-05', weightKg: 70, bodyFatPct: null, chestCm: 100, waistCm: 80, hipsCm: null, updatedAt: '2018-03-05T00:00:00Z' }]
});
await store.syncFromCloud();
assert(sent.length === 1 && sent[0].weight_kg === 71 && sent[0].chest_cm === 100 && sent[0].hips_cm === null, 'A newer day is uploaded without imported figures or lost cloud readings');
sent.length = 0;

// Backup, edit, undo
const backup = store.exportData();
store.importData(backup);
assert(store.countPhoneOnlyBody() === 7, 'A restored backup keeps the imported figures marked');
store.saveBodyEntry('2015-01-02', { weightKg: 91 });
assert(store.getBodyEntryByDate('2015-01-02').phoneOnly.includes('weightKg'), 'Correcting an imported figure keeps it on the device');
store.removePhoneOnlyBody();
const left = store.getBodyEntries();
assert(left.length === 1 && left[0].weightKg === 71 && left[0].chestCm === null && !left[0].phoneOnly, 'Removing the import leaves the other readings');

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
