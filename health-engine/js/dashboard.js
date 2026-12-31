/** Home dashboard: recovery tiles, treadmill walk and the week so far. */

import { store } from './store.js';
import { playClickFeedback } from './audio.js';
import { checkins, average, treadmillMinutes, toDateKey, fromDateKey, addDays, weekStartOf } from './checkins.js';
import { parseHealthText } from './health-import.js';

export const STEP_GOAL = 4000;
export const WALK_STEP = 10;

// Latest answer in the last 7 days, with the average of the days recorded
export function latestOf(days, field, today) {
    let latest = null;
    const values = [];
    for (let i = 0; i < 7; i++) {
        const date = addDays(today, -i);
        const v = days[date] && days[date][field];
        if (v === undefined || v === null) continue;
        values.push(v);
        if (!latest) latest = { value: Number(v), date };
    }
    return latest && { ...latest, week: average(values) };
}

export function weekSoFar(days, sessions, today) {
    const start = weekStartOf(today);
    return Array.from({ length: 7 }, (_, i) => {
        const date = addDays(start, i);
        const list = sessions.filter(s => toDateKey(new Date(s.date)) === date);
        const day = days[date] || {};
        return {
            date,
            today: date === today,
            workout: list.some(s => (s.exercises || []).length > 0) || day.workout === 'trained',
            walk: list.reduce((n, s) => n + treadmillMinutes(s), 0) + (Number(day.cardioMin) || 0)
        };
    });
}

export class Dashboard {
    constructor(app) {
        this.app = app;
        this.root = document.getElementById('home-dash');
        this.week = document.getElementById('home-week');
        this.root.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-dash]');
            if (!btn) return;
            playClickFeedback();
            const act = btn.dataset.dash;
            if (act === 'open') app.checkin.open();
            if (act === 'import') this.importFromClipboard();
            if (act === 'walk' || act === 'unwalk') this.addWalk(act === 'walk' ? WALK_STEP : -WALK_STEP);
        });
    }

    addWalk(minutes) {
        const today = toDateKey();
        const next = Math.max(0, (Number(checkins.getDay(today).cardioMin) || 0) + minutes);
        checkins.saveDay(today, { cardioMin: next || null });
        this.render();
    }

    async importFromClipboard() {
        let text = '';
        try {
            text = await navigator.clipboard.readText();
        } catch (e) {
            this.app.showToast('Tap Paste when iPhone asks');
            return;
        }
        this.importText(text);
    }

    importText(text) {
        const v = parseHealthText(text);
        const today = toDateKey();
        const saved = [];
        const body = {};
        if (v.weightKg) { body.weightKg = v.weightKg; saved.push('weight'); }
        if (v.bodyFatPct) { body.bodyFatPct = v.bodyFatPct; saved.push('body fat'); }
        if (Object.keys(body).length) store.saveBodyEntry(today, body);
        const day = {};
        if (v.sleepHours) { day.sleepHours = v.sleepHours; saved.push('sleep'); }
        if (v.restingHr) { day.restingHr = v.restingHr; saved.push('heart rate'); }
        if (v.steps !== undefined) { day.steps = v.steps; saved.push('steps'); }
        if (Object.keys(day).length) checkins.saveDay(today, day);
        if (v.stepsYesterday !== undefined) {
            checkins.saveDay(addDays(today, -1), { steps: v.stepsYesterday });
            if (v.steps === undefined) saved.push('steps');
        }
        if (!saved.length) {
            this.app.showToast('No Apple Health figures found. Run your Shortcut first.');
            return false;
        }
        this.app.renderView('home');
        this.app.showToast(`Saved: ${saved.join(', ')}`);
        return true;
    }

    render() {
        const today = toDateKey();
        const days = checkins.getDays();
        const when = (key) => (key === today ? 'Today' : key === addDays(today, -1) ? 'Yesterday'
            : fromDateKey(key).toLocaleDateString(undefined, { weekday: 'short' }));
        const tile = (label, field, show, avg) => {
            const l = latestOf(days, field, today);
            return `<button type="button" class="dash-tile" data-dash="open">
                <span class="fx-stat-label">${label}</span>
                <strong>${l ? show(l.value) : '–'}</strong>
                <span class="fx-stat-sub">${l ? when(l.date) : 'Tap to add'}</span>
                ${l && l.week.n > 1 ? `<span class="fx-stat-sub">Avg ${avg(l.week.avg)}</span>` : ''}
                ${field === 'steps' && l ? `<span class="dash-bar"><i style="width:${Math.min(100, Math.round(l.value / STEP_GOAL * 100))}%"></i></span>` : ''}
            </button>`;
        };
        const hm = (h) => { const m = Math.round(h * 60); return `${Math.floor(m / 60)}h ${m % 60}m`; };
        const int = (n) => Math.round(n).toLocaleString();
        const week = weekSoFar(days, store.getSessions(), today);
        const walked = week.find(d => d.today).walk;
        const logged = Number((days[today] || {}).cardioMin) || 0;

        this.root.innerHTML = `
            <div class="dash-tiles">
                ${tile('Sleep', 'sleepHours', hm, hm)}
                ${tile('Resting HR', 'restingHr', v => `${int(v)}<small> bpm</small>`, int)}
                ${tile('Steps', 'steps', int, int)}
            </div>
            <button type="button" class="fx-link-btn dash-import" data-dash="import">Paste from Apple Health</button>
            <div class="dash-walk">
                <span class="dash-walk-text"><strong>Treadmill walk</strong><span class="fx-stat-sub">${walked ? `${walked} min today` : 'Not done yet today'}</span></span>
                ${logged ? `<button type="button" class="dash-round" data-dash="unwalk" aria-label="Take off ${WALK_STEP} minutes">−</button>` : ''}
                <button type="button" class="dash-add" data-dash="walk">+${WALK_STEP} min</button>
            </div>`;

        const done = week.filter(d => d.workout).length;
        const planned = store.getRoutines().length;
        const last = store.getLastSession();
        this.week.innerHTML = `
            <div class="dash-week-head"><strong>This week</strong><span class="fx-stat-sub">${done} of ${planned} workouts · ${week.reduce((n, d) => n + d.walk, 0)} min walking</span></div>
            <div class="dash-days">${week.map(d => `<div class="dash-day ${d.today ? 'today' : ''}" aria-label="${fromDateKey(d.date).toLocaleDateString(undefined, { weekday: 'long' })}: ${d.workout ? 'workout done' : 'no workout'}, ${d.walk} minutes walking">
                <span>${fromDateKey(d.date).toLocaleDateString(undefined, { weekday: 'narrow' })}</span>
                <b class="${d.workout ? 'on' : ''}">${d.workout ? '✓' : ''}</b><i class="${d.walk ? 'on' : ''}"></i></div>`).join('')}</div>
            <div class="dash-key fx-stat-sub"><span><b></b> Workout</span><span><i></i> Walk</span></div>
            <div class="fx-stat-sub dash-last"></div>`;
        this.week.querySelector('.dash-last').textContent = last
            ? `Last workout: ${store.getRoutineName(last.workoutType)}, ${new Date(last.date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}`
            : 'No workouts logged yet';
    }
}
