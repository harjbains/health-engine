/**
 * Body measurements are shown in inches by default and stored in cm (v6.9)
 * Run: node test-inches.mjs
 */
const KEY = 'ss_settings_v1';
const mem = {};
global.localStorage = {
    getItem: (k) => (k in mem ? mem[k] : null),
    setItem: (k, v) => { mem[k] = String(v); },
    removeItem: (k) => { delete mem[k]; },
    clear: () => { Object.keys(mem).forEach(k => delete mem[k]); }
};
mem[KEY] = JSON.stringify({ bodyMeasureUnit: 'cm', bodyWeightUnit: 'st_lb', restTimerSeconds: 90, theme: 'dark' });

const { store } = await import('./js/store.js');
const { formatBodyValue, fromDisplayValue } = await import('./js/scale-dial.js');

let failed = 0;
function assert(cond, msg) {
    if (cond) console.log('✅', msg);
    else { console.error('❌', msg); failed++; }
}
const unit = () => store.getSettings().bodyMeasureUnit;

assert(unit() === 'in', 'A phone that saved cm as the old default moves to inches');
const s = store.getSettings();
assert(s.bodyWeightUnit === 'st_lb' && s.restTimerSeconds === 90 && s.theme === 'dark', 'Other settings stay as they were');
assert(JSON.parse(mem[KEY]).bodyMeasureUnit === 'in', 'The move to inches is saved');

store.updateSettings({ bodyMeasureUnit: 'cm' });
store.init();
assert(unit() === 'cm', 'Choosing cm afterwards is kept after a restart');

store.saveBodyEntry('2026-12-01', { waistCm: 92 });
const old = store.exportData();
const backup = JSON.parse(typeof old === 'string' ? old : JSON.stringify(old));
assert(backup.settings.bodyMeasureUnit === 'cm', 'A backup holds the chosen unit');
store.importData(JSON.stringify(backup));
assert(unit() === 'cm', 'A new backup restores the chosen unit');
delete backup.settings.inchesDefault;
store.importData(JSON.stringify(backup));
assert(unit() === 'in', 'A backup from before v6.9 opens in inches');

const waist = store.getBodyEntries().find(e => e.date === '2026-12-01').waistCm;
assert(waist === 92, 'The saved reading itself is unchanged');
assert(formatBodyValue(waist, 'waist', unit()) === '36.2 in', 'A reading saved as 92 cm reads 36.2 in');
assert(Math.abs(fromDisplayValue(36, 'waist', 'in') - 91.44) < 1e-9, '36 in is stored as 91.44 cm');

store.resetAllData();
assert(unit() === 'in', 'A fresh start uses inches');

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
