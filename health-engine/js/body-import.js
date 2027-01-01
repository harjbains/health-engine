/**
 * Brings in an old list of weights and measurements, pasted as text, one reading per line:
 *   05 Mar 2021 200.0 C 42.0 B 40.5 W 41.0
 * C = chest, B = waist, W = hips, all optional. Headings, dividers and notes are ignored.
 * Nothing is saved until the preview is accepted, and the readings stay on this device
 * (see phoneOnly in store.js).
 */
import { store } from './store.js';
import { BODY_METRICS, fromDisplayValue, formatBodyValue } from './scale-dial.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const LETTERS = { C: 'chest', B: 'waist', W: 'hips' };
const METRICS = ['weight', 'chest', 'waist', 'hips'];

const pad = (n) => String(n).padStart(2, '0');

function dateKey(year, month, day) {
    const d = new Date(Date.UTC(year, month - 1, day));
    const real = d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
    return real ? `${year}-${pad(month)}-${pad(day)}` : null;
}

// "46,5" -> 46.5, "47..0" -> 47, "47." -> 47. `odd` is set when the text wasn't a plain number.
function readNumber(text) {
    const value = Number(text.replace(/,/g, '.').replace(/\.{2,}/g, '.').replace(/\.$/, ''));
    return { value, odd: !/^\d+(\.\d+)?$/.test(text) };
}

/**
 * Returns { rows, skipped }. A row is { date, values: { weightKg, … }, notes: [], checkDate, line }.
 * `skipped` holds lines that start with a date but couldn't be read.
 */
export function parseBodyList(text, { weightUnit = 'lbs', lengthUnit = 'in', today } = {}) {
    const rows = [];
    const skipped = [];
    let headingYear = null;

    String(text || '').split(/\r?\n/).forEach(raw => {
        const line = raw.replace(/\u00a0/g, ' ').trim();
        const heading = line.match(/^((?:19|20)\d{2})$/);
        if (heading) { headingYear = Number(heading[1]); return; }

        const m = line.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\.?,?\s+(\d{4})(?!\d)(.*)$/i);
        if (!m) return;
        const month = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
        const notes = [];
        let checkDate = false;
        let year = Number(m[3]);
        // A date from before the year heading it sits under is a slip of the finger
        if (headingYear && year < headingYear) {
            notes.push(`The list says ${year}, but this is under ${headingYear}`);
            year = headingYear;
            checkDate = true;
        }
        const date = month ? dateKey(year, month, Number(m[1])) : null;

        const values = {};
        const put = (metric, numberText) => {
            const { value, odd } = readNumber(numberText);
            const meta = BODY_METRICS[metric];
            const unit = metric === 'weight' ? weightUnit : lengthUnit;
            const canonical = fromDisplayValue(value, metric, unit);
            if (!Number.isFinite(canonical) || canonical < meta.minMetric || canonical > meta.maxMetric) {
                notes.push(`${meta.label} ${numberText} left out, it doesn't look right`);
                return;
            }
            if (odd) notes.push(`${meta.label} "${numberText}" read as ${value.toFixed(1)}`);
            values[meta.field] = Number(canonical.toFixed(2));
        };
        const rest = m[4].split('--')[0];
        const weight = rest.match(/^\s*(\d[\d.,]*)/);
        if (weight) put('weight', weight[1]);
        for (const [, letter, n] of rest.matchAll(/([CBW])\s*[:=]?\s*(\d[\d.,]*)/gi)) put(LETTERS[letter.toUpperCase()], n);

        if (!date || (today && date > today) || Object.keys(values).length === 0) {
            skipped.push(line);
            return;
        }
        rows.push({ date, values, notes, checkDate, line });
    });

    // The list runs in date order, so one that breaks the order may have the wrong year
    for (let i = 0; i + 1 < rows.length; i++) {
        if (rows[i].date <= rows[i + 1].date) continue;
        const odd = i === 0 || rows[i + 1].date >= rows[i - 1].date ? rows[i] : rows[i + 1];
        if (!odd.checkDate) odd.notes.push('Out of date order in the list');
        odd.checkDate = true;
    }
    return { rows, skipped };
}

function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    const { cls, text, ...rest } = props;
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    Object.entries(rest).forEach(([k, v]) => node.setAttribute(k, v));
    node.append(...children);
    return node;
}

const showDate = (key) => {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};
const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export class BodyImportUI {
    constructor(app) {
        this.app = app;
        this.parsed = null;
        const byId = (id) => document.getElementById(id);
        this.text = byId('body-import-text');
        this.weightUnit = byId('body-import-weight-unit');
        this.lengthUnit = byId('body-import-length-unit');
        this.stepPaste = byId('body-import-paste');
        this.stepPreview = byId('body-import-preview');
        this.message = byId('body-import-message');
        this.btnRemove = byId('btn-body-import-remove');

        byId('btn-open-body-import').addEventListener('click', () => this.open());
        byId('btn-body-import-check').addEventListener('click', () => this.check());
        this.btnRemove.addEventListener('click', () => this.removeImported());
    }

    open() {
        this.showPaste();
        this.app.openModal('modal-body-import');
    }

    showPaste(message = '') {
        this.message.textContent = message;
        this.stepPaste.hidden = false;
        this.stepPreview.hidden = true;
        this.btnRemove.hidden = store.countPhoneOnlyBody() === 0;
        this.stepPaste.closest('.modal-content').scrollTop = 0;
    }

    check() {
        const now = new Date();
        const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
        this.parsed = parseBodyList(this.text.value, {
            weightUnit: this.weightUnit.value, lengthUnit: this.lengthUnit.value, today
        });
        if (this.parsed.rows.length === 0) {
            this.showPaste('No readings found. Each line needs a date and a weight, like "5 Mar 2021 200.0".');
            return;
        }
        this.today = today;
        this.renderPreview();
        this.stepPaste.hidden = true;
        this.stepPreview.hidden = false;
        this.stepPreview.closest('.modal-content').scrollTop = 0;
    }

    renderPreview() {
        const { rows, skipped } = this.parsed;
        const lengthUnit = this.lengthUnit.value;
        const weightUnit = this.weightUnit.value;
        const summary = el('p', { cls: 'bi-summary' });
        const save = el('button', { cls: 'btn btn-success', type: 'button' });
        const refresh = () => {
            const r = store.importBodyHistory(rows, { dryRun: true });
            const bits = [`${count(r.added, 'new day')} to add`];
            if (r.filled) bits.push(`${count(r.filled, 'day')} already in the app with gaps to fill`);
            if (r.kept) bits.push(`${count(r.kept, 'day')} already complete`);
            summary.textContent = `${count(rows.length, 'reading')} found. ${bits.join(', ')}. Readings already in the app are not changed.`;
            save.textContent = r.added + r.filled ? `IMPORT ${count(r.added + r.filled, 'DAY', 'DAYS')}` : 'NOTHING NEW TO IMPORT';
            save.disabled = r.added + r.filled === 0;
        };

        const parts = [summary];
        const toCheck = rows.filter(r => r.notes.length);
        if (toCheck.length || skipped.length) {
            parts.push(el('div', { cls: 'bi-head', text: 'Please check' }));
            toCheck.forEach(row => {
                const box = el('div', { cls: 'bi-check' }, [
                    el('b', { text: showDate(row.date) }), el('span', { text: row.notes.join('. ') + '.' })
                ]);
                if (row.checkDate) {
                    const input = el('input', { type: 'date', value: row.date, max: this.today, 'aria-label': 'Correct date' });
                    input.addEventListener('change', () => {
                        if (!input.value || input.value > this.today) { input.value = row.date; return; }
                        row.date = input.value;
                        this.renderPreview();
                    });
                    box.append(input);
                }
                parts.push(box);
            });
            skipped.forEach(line => parts.push(el('div', { cls: 'bi-check' }, [
                el('b', { text: 'Not read' }), el('span', { text: line })
            ])));
        }

        const cell = (row, metric) => {
            const v = row.values[BODY_METRICS[metric].field];
            const unit = metric === 'weight' ? weightUnit : lengthUnit;
            return el('td', { text: v === undefined ? '–' : formatBodyValue(v, metric, unit).replace(/\s*(lbs?|kg|in|cm)$/, '') });
        };
        const sorted = [...rows].sort((a, b) => b.date.localeCompare(a.date));
        const unitText = weightUnit === 'lbs' ? 'lb' : 'kg';
        parts.push(
            el('div', { cls: 'bi-head', text: 'All readings' }),
            el('table', { cls: 'bi-table' }, [
                el('thead', {}, [el('tr', {}, ['Date', `Weight ${unitText}`, `Chest ${lengthUnit}`, `Waist ${lengthUnit}`, `Hips ${lengthUnit}`].map(t => el('th', { text: t })))]),
                el('tbody', {}, sorted.map(row => el('tr', {}, [el('td', { text: showDate(row.date) }), ...METRICS.map(m => cell(row, m))])))
            ])
        );

        const back = el('button', { cls: 'btn btn-secondary', type: 'button', text: 'BACK TO THE LIST' });
        back.addEventListener('click', () => this.showPaste());
        save.addEventListener('click', () => this.save());
        parts.push(el('div', { cls: 'bi-actions' }, [save, back]));
        this.stepPreview.replaceChildren(...parts);
        refresh();
    }

    save() {
        const r = store.importBodyHistory(this.parsed.rows);
        this.text.value = '';
        this.parsed = null;
        this.showPaste(`Done. ${count(r.added + r.filled, 'day')} imported. See them under Body, on the graph with ALL selected.`);
        this.app.renderView(this.app.currentView);
    }

    removeImported() {
        const n = store.countPhoneOnlyBody();
        if (!confirm(`Remove the imported figures from ${count(n, 'day')}? Your other readings stay.`)) return;
        store.removePhoneOnlyBody();
        this.showPaste('Imported figures removed.');
        this.app.renderView(this.app.currentView);
    }
}
