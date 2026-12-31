/**
 * Check-ins screen (Day / Week / Month) and its row on Home.
 * Answers save as they are entered. Records and calculations live in checkins.js.
 */

import { store } from './store.js';
import { playClickFeedback } from './audio.js';
import { formatBodyValue, formatBodyDelta, toDisplayValue, fromDisplayValue } from './scale-dial.js';
import {
    checkins, summarise, loggedWorkout, benchmarkProgress, measurementHistory, nextCheckin,
    toDateKey, fromDateKey, addDays, addMonths, weekStartOf, monthRange,
    PAIN_LEVELS, PAIN_AREAS, MISSED_REASONS, BENCHMARK_LIFTS, OPTIONAL_PARTS
} from './checkins.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Daily number boxes: accepted range and unit
const NUMBER_FIELDS = {
    sleepHours: { label: 'Sleep', unit: 'hours', min: 0, max: 24, eg: '7.5' },
    restingHr: { label: 'Resting heart rate', unit: 'bpm', min: 25, max: 220, eg: '58', whole: true, optional: true },
    steps: { label: 'Steps', unit: 'steps', min: 0, max: 100000, eg: '4000', whole: true, optional: true },
    cardioMin: { label: 'Other cardio', unit: 'min', min: 0, max: 900, eg: '30', whole: true },
    distanceKm: { label: 'Walking distance', unit: 'km', min: 0, max: 150, eg: '3', optional: true },
    protein: { label: 'Protein', unit: 'g', min: 0, max: 600, eg: '150', whole: true },
    water: { label: 'Water', unit: 'litres', min: 0, max: 20, eg: '2.5' },
    calories: { label: 'Calories', unit: 'kcal', min: 0, max: 15000, eg: '2500', whole: true, optional: true },
    fibre: { label: 'Fibre', unit: 'g', min: 0, max: 200, eg: '30', whole: true, optional: true }
};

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
        const today = src.days[toDateKey()] || {};
        const titles = {
            morning: src.shown.evening ? 'Morning check-in' : 'Daily check-in', evening: 'Evening check-in',
            week: 'Weekly review', month: 'Monthly review', none: 'Check-ins'
        };
        const subs = {
            morning: 'About 2 minutes', evening: 'About 2 minutes',
            week: 'Your week is ready to look over', month: 'Measurements and progress'
        };
        document.getElementById('home-checkin-title').textContent = titles[this.next.type];
        document.getElementById('home-checkin-sub').textContent = subs[this.next.type]
            || (src.shown.evening
                ? `Today: morning ${today.morningDoneAt ? 'done' : 'not done'}, evening ${today.eveningDoneAt ? 'done' : 'not done'}`
                : 'Done for today');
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
        if (target && target.type === 'evening') {
            document.getElementById('ci-evening').scrollIntoView();
        }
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

    dayNumber(field, day) {
        return this.numberField(field, NUMBER_FIELDS[field], day[field], `data-number="${field}"`);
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

    card(title, body, id = '') {
        return `<section class="fx-card ci-card" ${id ? `id="${id}"` : ''}><h2 class="ci-title">${esc(title)}</h2>${body}</section>`;
    }

    storageNote() {
        return `<p class="ci-foot">${store.checkinsInCloud
            ? 'Check-ins sync privately with your login, and are part of your backup file in Settings.'
            : 'Check-ins are kept on this device only and are part of your backup file in Settings. Weight, waist, chest and hips sync with your body records as before.'}</p>`;
    }

    weightUnit() {
        return (store.getSettings().bodyWeightUnit || 'kg') === 'kg' ? 'kg' : 'lbs';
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
        return this.periodBar(title, fmtDate(this.date, { weekday: 'short', day: 'numeric', month: 'long' }), !isToday)
            + this.morningHtml(day)
            + (isToday ? this.plannedHtml() : '')
            + (checkins.getShown().evening ? this.eveningHtml(day) : '')
            + this.partsHtml()
            + this.storageNote();
    }

    partsHtml() {
        const shown = checkins.getShown();
        return `<details class="ci-parts" ${this.partsOpen ? 'open' : ''}><summary>Show or hide sections</summary>
            <div class="ci-chips" role="group" aria-label="Sections to show">${OPTIONAL_PARTS.map(p => `
                <button id="ci-part-${p.id}" type="button" class="ci-chip ${shown[p.id] ? 'on' : ''}" aria-pressed="${shown[p.id]}" data-act="part" data-value="${p.id}">${esc(p.label)}</button>`).join('')}</div>
            <small class="ci-note">Hidden sections keep their earlier answers.</small></details>`;
    }

    morningHtml(day) {
        const parts = checkins.getShown();
        const entry = store.getBodyEntryByDate(this.date);
        const unit = this.weightUnit();
        const hasWeight = entry && Number(entry.weightKg) > 0;
        const shown = hasWeight ? toDisplayValue(entry.weightKg, 'weight', unit).toFixed(1) : '';
        const pain = day.pain && day.pain !== 'none';
        return this.card(parts.evening ? 'Morning' : 'Daily check-in', `
            ${this.numberField('weight', { label: 'Body weight', unit: unit === 'kg' ? 'kg' : 'lb', eg: unit === 'kg' ? '85.2' : '187.8' }, shown, 'data-weight="1"', hasWeight ? 'From your body records' : 'Fills in after your scale sends it, or type it')}
            ${this.dayNumber('sleepHours', day)}
            ${this.scaleField('sleepQuality', 'Sleep quality', 1, 5, day.sleepQuality, 'Poor', 'Great')}
            ${this.dayNumber('restingHr', day)}
            ${this.dayNumber('steps', day)}
            ${parts.energy ? this.scaleField('energy', 'Energy', 1, 5, day.energy, 'Drained', 'Full') : ''}
            ${parts.soreness ? this.scaleField('soreness', 'Muscle soreness from training', 0, 10, day.soreness, 'None', 'Extreme') : ''}
            ${parts.pain ? `<div class="ci-field"><div class="ci-label">Pain or discomfort<small class="ci-note">Joint pain, sharp pain or an injury. Not normal muscle soreness.</small></div>
                ${this.chips('pain', PAIN_LEVELS, day.pain, { label: 'Pain or discomfort' })}</div>
            ${pain ? this.painHtml(day) : ''}` : ''}
            ${this.notesField('day', 'morningNotes', day.morningNotes, 'Notes', 'Anything worth remembering')}
            ${this.doneButton('morningDoneAt', day, parts.evening ? 'Finish morning check-in' : 'Finish check-in')}`, 'ci-morning');
    }

    painHtml(day) {
        const messages = {
            mild: 'Stop any exercise that makes it worse, and note tomorrow whether it has changed.',
            persistent: 'Leave out any movement that brings it on. See a doctor or physiotherapist if it isn\'t settling.',
            significant: 'Don\'t train through this. Stop and have it checked by a doctor before you train again.'
        };
        const severe = day.pain === 'significant' || day.pain === 'persistent' || day.painAffects === 'yes';
        const text = day.painAffects === 'yes' && day.pain === 'mild'
            ? 'It is changing how you move, so don\'t train the affected area today. See a doctor or physiotherapist if it isn\'t settling.'
            : messages[day.pain];
        return `<div class="ci-field"><div class="ci-label">Where?</div>
                ${this.chips('painAreas', PAIN_AREAS.map(a => ({ id: a, label: a })), day.painAreas || [], { label: 'Where is the pain?' })}
                <input id="ci-painOther" class="ci-text" data-notes="painOther" data-scope="day" type="text" maxlength="200" autocomplete="off" aria-label="Another place, or which side" placeholder="Another place, or which side" value="${esc(day.painOther)}"></div>
            <div class="ci-field"><div class="ci-label">Does it affect normal movement?</div>
                ${this.chips('painAffects', [{ id: 'no', label: 'No' }, { id: 'yes', label: 'Yes' }], day.painAffects, { label: 'Does it affect normal movement?' })}</div>
            <div class="ci-alert ${severe ? 'severe' : ''}" role="status"><strong>${esc(text)}</strong>
                <span>Chest pain or pressure, trouble breathing, fainting, or sudden weakness or numbness needs emergency help now.</span></div>`;
    }

    plannedHtml() {
        const active = store.getActiveWorkout();
        const logged = loggedWorkout(store.getSessions(), this.date, id => store.getRoutine(id));
        if (logged) return '';
        const routine = store.getRoutine(active && !active.isFinished ? active.workoutType : store.getNextWorkoutType());
        if (!routine) return '';
        const names = routine.exercises.map(i => store.getExercise(i.exerciseId)).filter(Boolean).map(ex => ex.name);
        return this.card(active && !active.isFinished ? 'Workout in progress' : 'Next workout', `
            <p class="ci-plan-name">${esc(routine.name)}</p>
            <p class="ci-plan-list">${esc(names.join(', ') || 'No exercises yet')}</p>
            <button id="ci-open-workout" type="button" class="fx-link-btn" data-act="workout" data-value="${esc(routine.id)}">Open workout</button>`);
    }

    eveningHtml(day) {
        const logged = loggedWorkout(store.getSessions(), this.date, id => store.getRoutine(id));
        let workout;
        if (logged) {
            const names = logged.sessions.map(s => store.getRoutineName(s.workoutType)).join(' + ');
            const parts = [`${logged.exercises} exercise${logged.exercises === 1 ? '' : 's'}`, `${logged.sets} set${logged.sets === 1 ? '' : 's'}`];
            if (logged.treadmill) parts.push(`${logged.treadmill} min treadmill`);
            workout = `<div class="ci-logged"><strong>${logged.status === 'yes' ? 'Completed' : 'Partly completed'}: ${esc(names)}</strong>
                <span>${esc(parts.join(', '))}. From your workout log.</span></div>`;
        } else {
            workout = `${this.chips('workout', [
                { id: 'rest', label: 'Rest day' }, { id: 'missed', label: 'Missed it' }, { id: 'trained', label: 'Trained, not logged' }
            ], day.workout, { label: 'Workout' })}
            <small class="ci-note">No workout is logged for this day.</small>
            ${day.workout === 'missed' ? `<div class="ci-sub"><div class="ci-label">Why?</div>${this.chips('missedReason', MISSED_REASONS, day.missedReason, { label: 'Why was it missed?' })}</div>` : ''}`;
        }
        return this.card('Evening', `
            <div class="ci-field"><div class="ci-label">Workout</div>${workout}</div>
            ${this.numberField('cardioMin', NUMBER_FIELDS.cardioMin, day.cardioMin, 'data-number="cardioMin"',
                logged && logged.treadmill ? 'Leave out the treadmill, it is already counted' : 'Walks or anything not in your workout log')}
            ${this.dayNumber('distanceKm', day)}
            ${this.dayNumber('protein', day)}
            ${this.dayNumber('water', day)}
            ${this.dayNumber('calories', day)}
            ${this.dayNumber('fibre', day)}
            ${this.scaleField('eveningEnergy', 'Energy', 1, 5, day.eveningEnergy, 'Drained', 'Full')}
            ${this.notesField('day', 'eveningNotes', day.eveningNotes, 'Notes', 'How did today go?')}
            ${this.doneButton('eveningDoneAt', day, 'Finish evening check-in')}`, 'ci-evening');
    }

    doneButton(field, record, label) {
        return record[field]
            ? '<p class="ci-done">✓ Done. Any changes save as you make them.</p>'
            : `<button id="ci-${field}" type="button" class="fx-primary ci-finish" data-act="done" data-field="${field}">${esc(label)}</button>`;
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
        const planned = store.getRoutines().length;
        const done = w.loggedSessions + w.unloggedSessions;

        return this.periodBar(title, range, !current)
            + this.card('Body', this.bodyStats(w, prev, 'last week') + this.latestWaist(end))
            + this.card('Training', `<div class="ci-stats">
                ${this.stat('Workouts', `${done} of ${planned}`, `${Math.min(100, Math.round((done / Math.max(1, planned)) * 100))}%${current ? ' so far' : ''}${w.unloggedSessions ? `, ${w.unloggedSessions} not logged` : ''}`)}
                ${this.stat('Working sets', String(w.sets), `Last week ${prev.sets}`)}
                ${this.stat('Cardio', `${w.cardio} min`, `Treadmill ${w.treadmill}, other ${w.otherCardio}`)}
                ${checkins.getShown().evening ? this.stat('Walking distance', w.distanceKm ? `${w.distanceKm.toFixed(1)} km` : null) : ''}
            </div>`)
            + this.card('Recovery', this.recoveryStats(w))
            + (checkins.getShown().evening ? this.card('Nutrition', this.nutritionStats(w)) : '')
            + this.missingHtml(w)
            + this.card('Your review', `
                ${this.notesField('week', 'weekNotes', record.weekNotes, 'What went well, and what will you change?', 'Your own notes for this week')}
                ${this.doneButton('reviewedAt', record, 'Mark week as reviewed')}`)
            + this.storageNote();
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

    latestWaist(end) {
        const e = store.getBodyEntries().find(x => x.date <= end && Number(x.waistCm) > 0);
        return `<div class="ci-stats">${this.stat('Latest waist', e ? formatBodyValue(e.waistCm, 'waist', this.lengthUnit()) : null, e ? fmtDate(e.date, { day: 'numeric', month: 'short' }) : '')}</div>`;
    }

    recoveryStats(s) {
        const n = s.dayCount;
        const shown = checkins.getShown();
        const levels = Object.fromEntries(PAIN_LEVELS.map(p => [p.id, p.label]));
        const reasons = Object.fromEntries(MISSED_REASONS.map(r => [r.id, r.label.toLowerCase()]));
        const pain = (shown.pain ? s.pain : []).map(d => {
            const where = [...(d.painAreas || []), d.painOther].filter(Boolean).join(', ');
            return `<li>${esc(fmtDate(d.date, { weekday: 'short', day: 'numeric', month: 'short' }))}: ${esc(levels[d.pain] || d.pain)}${where ? ` (${esc(where)})` : ''}${d.painAffects === 'yes' ? ', affecting movement' : ''}</li>`;
        }).join('');
        const missed = s.missed.map(d => `<li>${esc(fmtDate(d.date, { weekday: 'short', day: 'numeric', month: 'short' }))}: missed workout${d.missedReason ? `, ${esc(reasons[d.missedReason] || d.missedReason)}` : ''}</li>`).join('');
        return `<div class="ci-stats">
                ${this.avgStat('Sleep', s.sleepHours, 1, ' h', n)}
                ${this.avgStat('Sleep quality', s.sleepQuality, 1, ' of 5', n)}
                ${shown.energy ? this.avgStat('Energy', s.energy, 1, ' of 5', n) : ''}
                ${shown.soreness ? this.avgStat('Soreness', s.soreness, 1, ' of 10', n) : ''}
                ${this.avgStat('Resting heart rate', s.restingHr, 0, ' bpm', n)}
                ${this.avgStat('Steps a day', s.steps, 0, '', n)}
                ${shown.pain ? this.stat('Pain reports', s.painAnswers ? String(s.pain.length) : null, s.painAnswers ? `${s.painAnswers} of ${n} days answered` : '') : ''}
            </div>${pain || missed ? `<ul class="ci-list">${pain}${missed}</ul>` : ''}`;
    }

    nutritionStats(s) {
        const n = s.dayCount;
        const target = checkins.getProteinTarget();
        return `<div class="ci-stats">
                ${this.avgStat('Protein', s.protein, 0, ' g', n)}
                ${this.stat('Days on protein target', target && s.protein ? `${s.proteinDays} of ${s.protein.n}` : null, target ? `Target ${target} g` : 'Set a target below')}
                ${this.avgStat('Water', s.water, 1, ' L', n)}
                ${this.avgStat('Calories', s.calories, 0, ' kcal', n)}
                ${this.avgStat('Fibre', s.fibre, 0, ' g', n)}
            </div>
            ${this.numberField('proteinTarget', { label: 'Daily protein target', unit: 'g', eg: 'e.g. 150', whole: true }, target, 'data-target="1"')}`;
    }

    // Says plainly which daily answers the averages are missing
    missingHtml(s) {
        const shown = checkins.getShown();
        const gaps = [
            ['weight', s.weight, true], ['sleep', s.sleepHours, true], ['energy', s.energy, shown.energy], ['soreness', s.soreness, shown.soreness],
            ['protein', s.protein, shown.evening], ['water', s.water, shown.evening]
        ].filter(g => g[2]).map(([name, a]) => ({ name, missing: s.dayCount - (a ? a.n : 0) })).filter(g => g.missing > 0);
        if (gaps.length === 0) return '';
        return this.card('Missing information', `<p class="ci-plan-list">Averages only use the days you recorded. Days without an answer: ${
            esc(gaps.map(g => `${g.name} ${g.missing}`).join(', '))}.</p>`);
    }

    // ----- Month -----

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
            + this.card('Strength', this.strengthHtml())
            + this.card('Training', `<div class="ci-stats">
                ${this.stat('Workouts', String(m.loggedSessions + m.unloggedSessions), `${prevName} ${prev.loggedSessions + prev.unloggedSessions}`)}
                ${this.stat('Working sets', String(m.sets), `${prevName} ${prev.sets}`)}
                ${this.stat('Cardio', `${m.cardio} min`, `${prevName} ${prev.cardio} min`)}
                ${checkins.getShown().evening ? this.stat('Walking distance', m.distanceKm ? `${m.distanceKm.toFixed(1)} km` : null, prev.distanceKm ? `${prevName} ${prev.distanceKm.toFixed(1)} km` : '') : ''}
            </div>`)
            + this.card('Recovery', this.recoveryStats(m))
            + (checkins.getShown().evening ? this.card('Nutrition', this.nutritionStats(m)) : '')
            + this.missingHtml(m)
            + this.card('Your review', `
                ${this.notesField('month', 'worked', record.worked, 'What is working?', '')}
                ${this.notesField('month', 'notWorked', record.notWorked, 'What isn\'t working?', '')}
                ${this.notesField('month', 'nextPlan', record.nextPlan, 'Plan for next month', '')}
                ${this.doneButton('reviewedAt', record, 'Mark month as reviewed')}`)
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
        } else if (act === 'workout') {
            const active = store.getActiveWorkout();
            this.app.homeRoutineId = raw;
            this.app.renderView(active && !active.isFinished ? 'workout' : 'home');
            return;
        } else if (act === 'pick') {
            const value = /^\d+$/.test(raw) ? Number(raw) : raw;
            // Tapping the chosen answer again clears it
            const patch = { [field]: checkins.getDay(this.date)[field] === value ? null : value };
            if (field === 'pain' && (patch.pain === 'none' || patch.pain === null)) {
                Object.assign(patch, { painAreas: null, painOther: null, painAffects: null });
            }
            if (field === 'workout' && patch.workout !== 'missed') patch.missedReason = null;
            this.save('day', patch);
        } else if (act === 'toggle') {
            const list = checkins.getDay(this.date)[field] || [];
            const next = list.includes(raw) ? list.filter(v => v !== raw) : [...list, raw];
            this.save('day', { [field]: next.length ? next : null });
        } else if (act === 'part') {
            checkins.toggleShown(raw);
            this.partsOpen = true;
        } else if (act === 'done') {
            this.save(this.tab, { [field]: new Date().toISOString() });
            this.app.showToast(this.tab === 'day' ? 'Check-in saved' : 'Review saved');
        }
        this.render();
    }

    handleInput(el) {
        const { number, notes, scope, weight, target, measure } = el.dataset;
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
            const f = NUMBER_FIELDS[number];
            if (n !== null && !(n >= f.min && n <= f.max)) return reject(`${f.label}: enter ${f.min} to ${f.max} ${f.unit}`);
            const value = n !== null && f.whole ? Math.round(n) : n;
            this.save('day', { [number]: value });
            el.value = value ?? '';
        } else if (weight) {
            const kg = n === null ? null : fromDisplayValue(n, 'weight', this.weightUnit());
            if (kg !== null && !(kg > 20 && kg < 400)) return reject('Enter your weight, e.g. 85.2');
            store.saveBodyEntry(this.date, { weightKg: kg });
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
