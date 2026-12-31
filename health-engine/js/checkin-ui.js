/**
 * Check-ins screen and its row on Home.
 *   Day:   three taps (sleep, energy, pain). Weight and workout come from their own records.
 *   Week:  a recap worked out from the days, plus one tap.
 *   Month: the detailed one, with measurements, habits, strength and a written review.
 * Answers save as they are entered. Records and calculations live in checkins.js.
 */

import { store } from './store.js';
import { playClickFeedback } from './audio.js';
import { formatBodyValue, formatBodyDelta, toDisplayValue, fromDisplayValue } from './scale-dial.js';
import {
    checkins, summarise, loggedWorkout, benchmarkProgress, measurementHistory, nextCheckin, isDayDone,
    toDateKey, fromDateKey, addDays, addMonths, weekStartOf, monthRange,
    PAIN_LEVELS, PAIN_AREAS, MISSED_REASONS, BENCHMARK_LIFTS
} from './checkins.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Monthly habit boxes: accepted range and unit.
// Ids match the daily averages in summarise(), so earlier daily entries show as a guide.
const HABITS = {
    sleepHours: { label: 'Sleep a night', unit: 'hours', min: 0, max: 24, eg: '7.5' },
    protein: { label: 'Protein a day', unit: 'g', min: 0, max: 600, eg: '150', whole: true },
    water: { label: 'Water a day', unit: 'litres', min: 0, max: 20, eg: '2.5' },
    walkingMin: { label: 'Walking a week', unit: 'min', min: 0, max: 5000, eg: '120', whole: true, hint: 'Outside your logged workouts' },
    restingHr: { label: 'Resting heart rate', unit: 'bpm', min: 25, max: 220, eg: '58', whole: true, optional: true },
    calories: { label: 'Calories a day', unit: 'kcal', min: 0, max: 15000, eg: '2500', whole: true, optional: true },
    fibre: { label: 'Fibre a day', unit: 'g', min: 0, max: 200, eg: '30', whole: true, optional: true }
};

const WEEK_FEEL = [{ id: 'tough', label: 'Tough' }, { id: 'ok', label: 'OK' }, { id: 'good', label: 'Good' }];

// Answers the v6.6 daily check-in asked for. No longer asked, still shown on the days that have them.
const EARLIER_ANSWERS = [
    ['sleepHours', 'Sleep', 'h'], ['soreness', 'Soreness', 'of 10'], ['restingHr', 'Resting heart rate', 'bpm'],
    ['cardioMin', 'Other cardio', 'min'], ['distanceKm', 'Walking', 'km'], ['protein', 'Protein', 'g'],
    ['water', 'Water', 'L'], ['calories', 'Calories', 'kcal'], ['fibre', 'Fibre', 'g'], ['eveningEnergy', 'Evening energy', 'of 5']
];

// key = metric in scale-dial.js; own = kept in the monthly check-in (no column in body records)
const MEASUREMENTS = [
    { id: 'waistCm', label: 'Waist' },
    { id: 'chestCm', label: 'Chest' },
    { id: 'hipsCm', label: 'Hips' },
    { id: 'armCm', label: 'Upper arm', own: true },
    { id: 'thighCm', label: 'Thigh', own: true },
    { id: 'calfCm', label: 'Calf', own: true, optional: true }
];

const parseNumber = (raw) => {
    const text = String(raw).trim().replace(',', '.');
    return text === '' ? null : Number(text);
};

const fmtDate = (key, opts) => fromDateKey(key).toLocaleDateString(undefined, opts);

export class CheckinUI {
    constructor(app) {
        this.app = app;
        this.tab = 'day';
        this.date = toDateKey();
        this.week = weekStartOf(this.date);
        this.month = this.date.slice(0, 7);
        this.root = document.getElementById('checkin-content');

        document.getElementById('home-checkin').addEventListener('click', () => {
            playClickFeedback();
            this.open(this.next);
        });
        document.getElementById('btn-checkin-back').addEventListener('click', () => {
            playClickFeedback();
            app.renderView('home');
        });
        document.querySelectorAll('[data-ci-tab]').forEach(btn => {
            btn.addEventListener('click', () => {
                playClickFeedback();
                this.tab = btn.dataset.ciTab;
                this.render();
                window.scrollTo(0, 0);
            });
        });
        this.root.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-act]');
            if (btn && !btn.disabled) this.handleTap(btn);
        });
        // Saving a box never redraws the page: that would swallow the tap that left the box
        this.root.addEventListener('change', (e) => this.handleInput(e.target));
    }

    source() {
        const all = checkins.exportData();
        return { ...all, sessions: store.getSessions(), bodyEntries: store.getBodyEntries() };
    }

    // True while the user is typing, so a background sync doesn't redraw the box
    isEditing() {
        return this.root.contains(document.activeElement) && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
    }

    // ----- Home row -----

    renderHomeRow() {
        const src = this.source();
        this.next = nextCheckin(src);
        const titles = { day: 'Daily check-in', week: 'Weekly recap', month: 'Monthly check-in', none: 'Check-ins' };
        const subs = {
            day: 'Three quick taps', week: 'See how your week went',
            month: 'Measurements and progress', none: 'Done for today'
        };
        document.getElementById('home-checkin-title').textContent = titles[this.next.type];
        document.getElementById('home-checkin-sub').textContent = subs[this.next.type];
        document.getElementById('home-checkin').classList.toggle('due', this.next.type !== 'none');
    }

    open(target) {
        const today = toDateKey();
        this.date = today;
        this.week = weekStartOf(today);
        this.month = today.slice(0, 7);
        this.tab = 'day';
        if (target && target.type === 'week') { this.tab = 'week'; this.week = target.date; }
        if (target && target.type === 'month') { this.tab = 'month'; this.month = target.date; }
        this.app.renderView('checkin');
    }

    // ----- Shared pieces -----

    render() {
        document.querySelectorAll('[data-ci-tab]').forEach(btn => {
            const on = btn.dataset.ciTab === this.tab;
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-pressed', String(on));
        });
        const y = window.scrollY;
        const focusId = this.root.contains(document.activeElement) ? document.activeElement.id : '';
        this.root.innerHTML = { day: () => this.dayHtml(), week: () => this.weekHtml(), month: () => this.monthHtml() }[this.tab]();
        const focused = focusId && document.getElementById(focusId);
        if (focused) focused.focus({ preventScroll: true });
        window.scrollTo(0, y);
    }

    periodBar(title, sub, canGoNext) {
        return `<div class="ci-period">
            <button id="ci-prev" type="button" class="ci-arrow" data-act="shift" data-value="-1" aria-label="Earlier">‹</button>
            <div class="ci-period-text"><strong>${esc(title)}</strong><span>${esc(sub)}</span></div>
            <button id="ci-next" type="button" class="ci-arrow" data-act="shift" data-value="1" aria-label="Later" ${canGoNext ? '' : 'disabled'}>›</button>
        </div>`;
    }

    chips(field, options, selected, { scale = false, label = '' } = {}) {
        const isOn = (v) => (Array.isArray(selected) ? selected.includes(v) : String(selected ?? '') === String(v));
        return `<div class="ci-chips ${scale ? 'ci-scale' : ''}" role="group" aria-label="${esc(label)}">${options.map(o => `
            <button id="ci-${field}-${esc(String(o.id).replace(/\W/g, '_'))}" type="button" class="ci-chip ${isOn(o.id) ? 'on' : ''}" aria-pressed="${isOn(o.id)}"
                data-act="${Array.isArray(selected) ? 'toggle' : 'pick'}" data-field="${field}" data-value="${esc(o.id)}">${esc(o.label)}</button>`).join('')}</div>`;
    }

    scaleField(field, label, from, to, value, low, high) {
        const options = [];
        for (let i = from; i <= to; i++) options.push({ id: i, label: i });
        return `<div class="ci-field"><div class="ci-label">${label}</div>
            ${this.chips(field, options, value, { scale: true, label })}
            <div class="ci-ends"><span>${low}</span><span>${high}</span></div></div>`;
    }

    numberField(id, f, value, attrs = '', note = '') {
        return `<label class="ci-number" for="ci-in-${id}">
            <span class="ci-label">${esc(f.label)}${f.optional ? ' <small>optional</small>' : ''}${note ? `<small class="ci-note">${esc(note)}</small>` : ''}</span>
            <span class="ci-input-wrap"><input id="ci-in-${id}" ${attrs} type="text" inputmode="${f.whole ? 'numeric' : 'decimal'}"
                autocomplete="off" placeholder="${esc(f.eg || '')}" value="${esc(value ?? '')}"><span class="ci-unit">${esc(f.unit)}</span></span></label>`;
    }

    notesField(scope, field, value, label, placeholder) {
        return `<div class="ci-field"><label class="ci-label" for="ci-${field}">${esc(label)}</label>
            <textarea id="ci-${field}" data-notes="${field}" data-scope="${scope}" rows="2" maxlength="2000" placeholder="${esc(placeholder)}">${esc(value)}</textarea></div>`;
    }

    stat(label, value, sub = '') {
        const missing = value === null || value === undefined;
        return `<div class="ci-stat ${missing ? 'missing' : ''}"><span class="ci-stat-label">${esc(label)}</span>
            <strong>${missing ? 'Not recorded' : esc(value)}</strong>${sub ? `<span class="ci-stat-sub">${esc(sub)}</span>` : ''}</div>`;
    }

    // An average with the number of days it rests on
    avgStat(label, a, digits, unit, dayCount) {
        return this.stat(label, a ? `${a.avg.toFixed(digits)}${unit}` : null, a ? `${a.n} of ${dayCount} day${dayCount === 1 ? '' : 's'}` : '');
    }

    card(title, body) {
        return `<section class="fx-card ci-card"><h2 class="ci-title">${esc(title)}</h2>${body}</section>`;
    }

    storageNote() {
        return `<p class="ci-foot">${store.checkinsInCloud
            ? 'Check-ins sync privately with your login, and are part of your backup file in Settings.'
            : 'Check-ins are kept on this device only and are part of your backup file in Settings. Weight, waist, chest and hips sync with your body records as before.'}</p>`;
    }

    lengthUnit() {
        return store.getSettings().bodyMeasureUnit === 'in' ? 'in' : 'cm';
    }

    // ----- Day -----

    dayHtml() {
        const today = toDateKey();
        const day = checkins.getDay(this.date);
        const isToday = this.date === today;
        const title = isToday ? 'Today' : this.date === addDays(today, -1) ? 'Yesterday' : fmtDate(this.date, { weekday: 'long' });
        const done = isDayDone(day);
        return this.periodBar(title, fmtDate(this.date, { weekday: 'short', day: 'numeric', month: 'long' }), !isToday)
            + `<section class="fx-card ci-card">
                ${this.scaleField('sleepQuality', 'How did you sleep?', 1, 5, day.sleepQuality, 'Badly', 'Great')}
                ${this.scaleField('energy', 'How is your energy?', 1, 5, day.energy, 'Drained', 'Full')}
                <div class="ci-field"><div class="ci-label">Any pain?<small class="ci-note">Not normal muscle soreness</small></div>
                    ${this.chips('pain', PAIN_LEVELS, day.pain, { label: 'Any pain?' })}</div>
                ${day.pain && day.pain !== 'none' ? this.painHtml(day) : ''}
                ${done ? `<p class="ci-done">✓ ${isToday ? 'Done for today' : 'Done'}</p>` : ''}
            </section>`
            + this.automaticHtml()
            + this.earlierHtml(day)
            + this.storageNote();
    }

    painHtml(day) {
        const messages = {
            mild: 'Stop any exercise that makes it worse or changes how you move.',
            persistent: 'Leave out any movement that brings it on. See a doctor or physiotherapist if it isn\'t settling.',
            significant: 'Don\'t train through this. Stop and have it checked by a doctor before you train again.'
        };
        return `<div class="ci-field"><div class="ci-label">Where?</div>
                ${this.chips('painAreas', PAIN_AREAS.map(a => ({ id: a, label: a })), day.painAreas || [], { label: 'Where is the pain?' })}</div>
            <div class="ci-alert ${day.pain === 'mild' ? '' : 'severe'}" role="status"><strong>${esc(messages[day.pain])}</strong>
                <span>Chest pain or pressure, trouble breathing, fainting, or sudden weakness or numbness needs emergency help now.</span></div>`;
    }

    // Weight and workout are never asked for: they are read from the scale and the workout log
    automaticHtml() {
        const entry = store.getBodyEntryByDate(this.date);
        const weight = entry && Number(entry.weightKg) > 0
            ? formatBodyValue(entry.weightKg, 'weight', store.getSettings().bodyWeightUnit || 'kg') : null;
        const logged = loggedWorkout(store.getSessions(), this.date, id => store.getRoutine(id));
        const names = logged ? logged.sessions.map(s => store.getRoutineName(s.workoutType)).join(' + ') : '';
        const parts = logged ? [`${logged.sets} set${logged.sets === 1 ? '' : 's'}`] : [];
        if (logged && logged.treadmill) parts.push(`${logged.treadmill} min treadmill`);
        if (logged && logged.status === 'partial') parts.push('partly completed');
        return this.card('Filled in for you', `<div class="ci-auto">
            <div><span>Weight</span><strong>${esc(weight || 'Not in yet')}</strong></div>
            <div><span>Workout</span><strong>${esc(names || 'None logged')}</strong>${parts.length ? `<small>${esc(parts.join(', '))}</small>` : ''}</div>
        </div>`);
    }

    earlierHtml(day) {
        const reasons = Object.fromEntries(MISSED_REASONS.map(r => [r.id, r.label.toLowerCase()]));
        const workouts = { rest: 'Rest day', trained: 'Trained, not logged', missed: `Missed workout${day.missedReason ? ` (${reasons[day.missedReason] || day.missedReason})` : ''}` };
        const lines = EARLIER_ANSWERS.filter(([f]) => day[f] !== undefined).map(([f, label, unit]) => `${label} ${day[f]} ${unit}`);
        if (workouts[day.workout]) lines.push(workouts[day.workout]);
        if (day.painOther) lines.push(`Pain: ${day.painOther}`);
        if (day.painAffects) lines.push(`Pain ${day.painAffects === 'yes' ? 'affected' : 'didn\'t affect'} movement`);
        [day.morningNotes, day.eveningNotes].filter(Boolean).forEach(note => lines.push(note));
        if (lines.length === 0) return '';
        return this.card('Also recorded', `<ul class="ci-list ci-list-first">${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>`);
    }

    // ----- Week -----

    weekHtml() {
        const today = toDateKey();
        const src = this.source();
        const end = addDays(this.week, 6);
        const w = summarise(src, this.week, end, today);
        const prev = summarise(src, addDays(this.week, -7), addDays(this.week, -1), today);
        const record = checkins.getWeek(this.week);
        const current = this.week === weekStartOf(today);
        const range = `${fmtDate(this.week, { day: 'numeric', month: 'short' })} to ${fmtDate(end, { day: 'numeric', month: 'short' })}`;
        const title = current ? 'This week' : this.week === addDays(weekStartOf(today), -7) ? 'Last week' : 'Week';
        const unit = store.getSettings().bodyWeightUnit || 'kg';
        const change = w.weight && prev.weight ? `${formatBodyDelta(w.weight.avg - prev.weight.avg, 'weight', unit)} from the week before` : '';

        return this.periodBar(title, range, !current)
            + `<section class="fx-card ci-card">
                <div class="ci-stats">
                    ${this.stat('Workouts', `${w.loggedSessions + w.unloggedSessions} of ${store.getRoutines().length}`, current ? 'So far' : '')}
                    ${this.stat('Cardio', `${w.cardio} min`)}
                    ${this.stat('Average weight', w.weight ? formatBodyValue(w.weight.avg, 'weight', unit) : null, change)}
                    ${this.avgStat('Sleep', w.sleepQuality, 1, ' of 5', w.dayCount)}
                    ${this.avgStat('Energy', w.energy, 1, ' of 5', w.dayCount)}
                    ${this.stat('Days with pain', w.painAnswers ? String(w.pain.length) : null, w.painAnswers ? `${w.painAnswers} of ${w.dayCount} days answered` : '')}
                </div>
                ${this.painList(w)}
                <div class="ci-field"><div class="ci-label">How did the week feel?</div>
                    ${this.chips('feel', WEEK_FEEL, record.feel, { label: 'How did the week feel?' })}</div>
                ${record.weekNotes ? `<p class="ci-plan-list">Your note: ${esc(record.weekNotes)}</p>` : ''}
                ${record.reviewedAt ? '<p class="ci-done">✓ Done</p>' : ''}
            </section>`
            + this.storageNote();
    }

    painList(s) {
        const levels = Object.fromEntries(PAIN_LEVELS.map(p => [p.id, p.label.toLowerCase()]));
        if (s.pain.length === 0) return '';
        return `<ul class="ci-list">${s.pain.map(d => {
            const where = [...(d.painAreas || []), d.painOther].filter(Boolean).join(', ') || 'Pain';
            return `<li>${esc(fmtDate(d.date, { weekday: 'short', day: 'numeric', month: 'short' }))}: ${esc(where)}, ${esc(levels[d.pain] || d.pain)}</li>`;
        }).join('')}</ul>`;
    }

    bodyStats(s, prev, prevName) {
        const unit = store.getSettings().bodyWeightUnit || 'kg';
        const value = (a, key, u) => (a ? formatBodyValue(a.avg, key, u) : null);
        const days = (a) => (a ? `${a.n} weigh-in${a.n === 1 ? '' : 's'}` : '');
        return `<div class="ci-stats">
            ${this.stat('Average weight', value(s.weight, 'weight', unit), days(s.weight))}
            ${this.stat(`Change from ${prevName}`, s.weight && prev.weight ? formatBodyDelta(s.weight.avg - prev.weight.avg, 'weight', unit) : null,
                prev.weight ? `Was ${value(prev.weight, 'weight', unit)}` : `No weight ${prevName}`)}
            ${this.stat('Average body fat', value(s.bodyFat, 'body_fat', 'pct'), s.bodyFat ? 'Scale estimate' : '')}
        </div>`;
    }

    recoveryStats(s) {
        const n = s.dayCount;
        return `<div class="ci-stats">
                ${this.avgStat('Sleep quality', s.sleepQuality, 1, ' of 5', n)}
                ${this.avgStat('Energy', s.energy, 1, ' of 5', n)}
                ${this.stat('Days with pain', s.painAnswers ? String(s.pain.length) : null, s.painAnswers ? `${s.painAnswers} of ${n} days answered` : '')}
            </div>${this.painList(s)}`;
    }

    // Typical figures for the month, asked once instead of every day
    habitsHtml(record, m) {
        const last = checkins.getMonth(addMonths(this.month, -1));
        const target = checkins.getProteinTarget();
        const boxes = Object.entries(HABITS).map(([id, f]) => {
            const daily = m[id];
            let note = f.hint || '';
            if (last[id] !== undefined) note = `Last month ${last[id]} ${f.unit}`;
            else if (daily) note = `Your daily entries average ${daily.avg.toFixed(f.whole ? 0 : 1)} ${f.unit} (${daily.n} day${daily.n === 1 ? '' : 's'})`;
            return this.numberField(id, f, record[id], `data-number="${id}"`, note);
        }).join('');
        return `<p class="ci-plan-list">Your best estimate for a typical day or week this month.</p>${boxes}
            ${this.numberField('proteinTarget', { label: 'Daily protein target', unit: 'g', eg: '150', whole: true, optional: true }, target, 'data-target="1"')}
            ${this.scaleField('soreness', 'Usual muscle soreness', 0, 10, record.soreness, 'None', 'Extreme')}`;
    }

    // ----- Month -----

    doneButton(field, record, label) {
        return record[field]
            ? '<p class="ci-done">✓ Done. Any changes save as you make them.</p>'
            : `<button id="ci-${field}" type="button" class="fx-primary ci-finish" data-act="done" data-field="${field}">${esc(label)}</button>`;
    }

    monthHtml() {
        const today = toDateKey();
        const src = this.source();
        const { from, to } = monthRange(this.month);
        const prevMonth = addMonths(this.month, -1);
        const prevRange = monthRange(prevMonth);
        const m = summarise(src, from, to, today);
        const prev = summarise(src, prevRange.from, prevRange.to, today);
        const record = checkins.getMonth(this.month);
        const current = this.month === today.slice(0, 7);
        const prevName = fmtDate(`${prevMonth}-01`, { month: 'long' });

        return this.periodBar(fmtDate(from, { month: 'long' }), String(fromDateKey(from).getFullYear()), !current)
            + this.card('Body', this.bodyStats(m, prev, prevName))
            + this.card('Measurements', `
                <p class="ci-plan-list">Measure at the same time of day, relaxed, with the tape in the same place. Use the same arm and leg each month.</p>
                ${MEASUREMENTS.map(x => this.measurementRow(x)).join('')}`)
            + this.card('Habits', this.habitsHtml(record, m))
            + this.card('Strength', this.strengthHtml())
            + this.card('Training', `<div class="ci-stats">
                ${this.stat('Workouts', String(m.loggedSessions + m.unloggedSessions), `${prevName} ${prev.loggedSessions + prev.unloggedSessions}`)}
                ${this.stat('Working sets', String(m.sets), `${prevName} ${prev.sets}`)}
                ${this.stat('Cardio', `${m.cardio} min`, `${prevName} ${prev.cardio} min`)}
            </div>`)
            + this.card('Recovery', this.recoveryStats(m))
            + this.card('Your review', `
                ${this.notesField('month', 'worked', record.worked, 'What is working?', '')}
                ${this.notesField('month', 'notWorked', record.notWorked, 'What isn\'t working?', '')}
                ${this.notesField('month', 'nextPlan', record.nextPlan, 'Plan for next month', '')}
                ${this.doneButton('reviewedAt', record, 'Finish monthly check-in')}`)
            + this.storageNote();
    }

    measurementPoints(x) {
        if (x.own) {
            return Object.entries(checkins.getMonths()).map(([month, rec]) => ({ date: `${month}-01`, value: rec[x.id] }));
        }
        return store.getBodyEntries().map(e => ({ date: e.date, value: e[x.id] }));
    }

    measurementRow(x) {
        const unit = this.lengthUnit();
        const h = measurementHistory(this.measurementPoints(x), this.month);
        const show = (p) => toDisplayValue(p.value, 'waist', unit).toFixed(1);
        const change = (p) => formatBodyDelta(h.current.value - p.value, 'waist', unit);
        let note = h.current ? 'First measurement' : 'Not measured yet';
        if (h.previous) {
            note = h.current ? `${change(h.previous)} from last time` : `Last time ${show(h.previous)} ${unit}`;
            if (h.current && h.first && h.first.date !== h.previous.date) note += `, ${change(h.first)} from the start`;
        }
        return this.numberField(x.id, { label: x.label, unit, optional: x.optional }, h.current ? show(h.current) : '', `data-measure="${x.id}"`, note);
    }

    strengthHtml() {
        const sessions = store.getSessions();
        const cell = (b) => (b ? `${b.weight} kg × ${b.reps}` : '–');
        const rows = BENCHMARK_LIFTS.map(lift => {
            const p = benchmarkProgress(sessions, lift.id, this.month);
            return `<tr><th scope="row">${esc(lift.label)}</th><td>${cell(p.start)}</td><td>${cell(p.previous)}</td><td><strong>${cell(p.current)}</strong></td></tr>`;
        }).join('');
        return `<div class="ci-table-wrap"><table class="ci-table"><thead><tr><th scope="col">Best set</th><th scope="col">First</th><th scope="col">Last month</th><th scope="col">This month</th></tr></thead><tbody>${rows}</tbody></table></div>
            <p class="ci-plan-list">Heaviest logged set, from your workout log. A dash means the lift wasn't logged.</p>`;
    }

    // ----- Saving -----

    save(scope, patch) {
        if (scope === 'week') return checkins.saveWeek(this.week, patch);
        if (scope === 'month') return checkins.saveMonth(this.month, patch);
        return checkins.saveDay(this.date, patch);
    }

    handleTap(btn) {
        playClickFeedback();
        const { act, field } = btn.dataset;
        const raw = btn.dataset.value;
        if (act === 'shift') {
            const n = Number(raw);
            if (this.tab === 'day') this.date = addDays(this.date, n);
            if (this.tab === 'week') this.week = addDays(this.week, n * 7);
            if (this.tab === 'month') this.month = addMonths(this.month, n);
        } else if (act === 'pick') {
            const record = { day: () => checkins.getDay(this.date), week: () => checkins.getWeek(this.week), month: () => checkins.getMonth(this.month) }[this.tab]();
            const value = /^\d+$/.test(raw) ? Number(raw) : raw;
            // Tapping the chosen answer again clears it
            const patch = { [field]: record[field] === value ? null : value };
            if (field === 'pain' && (patch.pain === 'none' || patch.pain === null)) {
                Object.assign(patch, { painAreas: null, painOther: null, painAffects: null });
            }
            // The one tap is the whole weekly check-in
            if (field === 'feel') patch.reviewedAt = patch.feel ? new Date().toISOString() : null;
            this.save(this.tab, patch);
        } else if (act === 'toggle') {
            const list = checkins.getDay(this.date)[field] || [];
            const next = list.includes(raw) ? list.filter(v => v !== raw) : [...list, raw];
            this.save('day', { [field]: next.length ? next : null });
        } else if (act === 'done') {
            this.save(this.tab, { [field]: new Date().toISOString() });
            this.app.showToast('Check-in saved');
        }
        this.render();
    }

    handleInput(el) {
        const { number, notes, scope, target, measure } = el.dataset;
        if (notes) {
            this.save(scope, { [notes]: el.value.trim() });
            return;
        }
        const n = parseNumber(el.value);
        const reject = (msg) => {
            this.app.showToast(msg);
            el.value = el.defaultValue;
        };
        if (number) {
            const f = HABITS[number];
            if (n !== null && !(n >= f.min && n <= f.max)) return reject(`${f.label}: enter ${f.min} to ${f.max} ${f.unit}`);
            const value = n !== null && f.whole ? Math.round(n) : n;
            this.save('month', { [number]: value });
            el.value = value ?? '';
        } else if (target) {
            if (n !== null && !(n >= 20 && n <= 600)) return reject('Enter a target from 20 to 600 g');
            checkins.setProteinTarget(n === null ? null : Math.round(n));
        } else if (measure) {
            const cm = n === null ? null : Number(fromDisplayValue(n, 'waist', this.lengthUnit()).toFixed(2));
            if (cm !== null && !(cm >= 10 && cm <= 250)) return reject('That measurement looks wrong, please check it');
            this.saveMeasurement(MEASUREMENTS.find(x => x.id === measure), cm);
        }
        el.defaultValue = el.value;
    }

    saveMeasurement(x, cm) {
        if (x.own) {
            checkins.saveMonth(this.month, { [x.id]: cm });
            return;
        }
        const { to } = monthRange(this.month);
        const today = toDateKey();
        const existing = measurementHistory(this.measurementPoints(x), this.month).current;
        // A new reading belongs to today. In a past month, or when clearing, change the one shown.
        const date = existing && (to < today || cm === null) ? existing.date : (to < today ? to : today);
        if (cm === null && !existing) return;
        store.saveBodyEntry(date, { [x.id]: cm });
    }
}
