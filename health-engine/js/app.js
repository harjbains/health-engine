/**
 * Starting Strength Tracker - Main Application Controller
 */

import { store, DEFAULT_EXERCISES, getIncrement, getEquipment, getEquipmentLabel } from './store.js';
import { BAR_WEIGHT, PLATES, computeLoading, describeSide, renderBarbell } from './plates.js';
import { LibraryUI } from './library-ui.js';
import { CheckinUI } from './checkin-ui.js';
import { Dashboard } from './dashboard.js';
import { BodyImportUI } from './body-import.js';
import { createMediaElement, effectiveMediaUrl } from './media.js';
import { playTimerCompleteBeep, playRestWarning, unlockAudio, playClickFeedback } from './audio.js';
import {
    CurvedScaleDial,
    BODY_METRICS,
    BODY_METRIC_ORDER,
    getNextUnit,
    getUnitLabel,
    formatBodyValue,
    formatBodyDelta
} from './scale-dial.js';
import {
    formatShortDate,
    formatElapsedGap,
    isLowerPositive,
    classifyDeltaTone,
    buildFullMetricSeries,
    filterSeriesByTimeframe,
    computeTrendInsights,
    BodyTrendChart
} from './body-analytics.js';

// App version shown in the header and Settings. Update with: node bump.cjs <version>
export const APP_VERSION = '7.0';
const REST_WARNING_SECONDS = 10;

const CORE_PROGRESS_EXERCISES = ['squat', 'bench_press', 'overhead_press', 'deadlift'];

function escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Exercises in the current routines first, then anything else with logged history
function getProgressExerciseIds() {
    const ids = [];
    const add = (id) => {
        const ex = store.getExercise(id);
        if (ex && !ex.archived && !ids.includes(id)) ids.push(id);
    };
    store.getRoutines().forEach(r => r.exercises.forEach(item => add(item.exerciseId)));
    store.getSessions().forEach(sess => (sess.exercises || []).forEach(e => add(e.exerciseId)));
    if (ids.length === 0) CORE_PROGRESS_EXERCISES.forEach(add);
    return ids;
}

function getLocalDateKey(dateObj = new Date()) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

class App {
    constructor() {
        this.currentView = 'home';
        this.selectedProgressExercise = 'squat';
        this.timerInterval = null;
        this.timerRemaining = 180;
        this.timerRunning = false;

        // Body section state
        this.selectedBodyMetric = 'weight';
        this.selectedBodyDate = getLocalDateKey();
        this.bodyDraftValues = {};
        this.bodyDirtyMetrics = new Set();
        this.bodyDial = null;
        this.bodyMode = 'log'; // 'log' (scale) | 'trends' (graph)
        this.bodySlide = null; // set while moving between the two
        this.bodyTimeframe = '1Y'; // '3M' | '6M' | '1Y' | '3Y' | 'ALL'
        this.bodyTimelineMode = 'single'; // 'single' | 'table'
        this.bodyChart = null;
        this.bodyFullChart = null;
        this.bodyChartRotated = false;
        this._lastBodySeries = [];
        this._lastBodyInsights = null;

        this.library = new LibraryUI(this);
        this.checkin = new CheckinUI(this);
        this.dashboard = new Dashboard(this);
        this.bodyImport = new BodyImportUI(this);

        this.init();
    }

    init() {
        document.querySelectorAll('.app-version-label').forEach(el => { el.textContent = `v${APP_VERSION}`; });
        this.applyAccessibilitySettings();
        this.bindEvents();
        this.registerServiceWorker();
        this.renderView('home');
        this.importWeightFromUrl();
        this.importHealthFromHash();

        // Listen for Supabase sync updates
        store.onSyncChange((info) => {
            this.updateSyncStatusUI(info);
            const typing = this.currentView === 'checkin' && this.checkin.isEditing();
            if (info.dataChanged && this.currentView !== 'workout' && !typing) {
                this.applyAccessibilitySettings();
                this.renderView(this.currentView);
            }
        });

        // Initial automatic sync with Supabase database (like Uber Engine)
        store.syncFromCloud();

        // Also re-sync automatically when phone reconnects to internet
        window.addEventListener('online', () => {
            store.syncFromCloud();
        });

        // And when the app comes back to the front, so a new scale weigh-in shows up
        let lastVisibleSync = Date.now();
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState !== 'visible') return;
            if (this.timerRunning) this.keepScreenAwake(true); // iOS drops it in the background
            if (Date.now() - lastVisibleSync < 30000) return;
            lastVisibleSync = Date.now();
            store.syncFromCloud();
        });

        // Check if there is an in-progress workout on reload
        const active = store.getActiveWorkout();
        if (active) {
            // Highlight workout tab with a dot or badge if workout in progress
            const workoutTab = document.querySelector('.nav-tab[data-view="workout"]');
            if (workoutTab) {
                workoutTab.style.position = 'relative';
            }
        }
    }

    updateSyncStatusUI(info = store.getSyncInfo()) {
        const badge = document.getElementById('header-sync-badge');
        if (badge) {
            badge.className = `sync-pill ${info.status}`;
            if (info.status === 'synced') {
                badge.textContent = 'DB: SYNCED';
            } else if (info.status === 'syncing') {
                badge.textContent = 'DB: SYNCING';
            } else if (info.status === 'setup_needed') {
                badge.textContent = 'DB: SETUP SQL';
            } else if (info.status === 'signin_needed') {
                badge.textContent = 'SIGN IN';
            } else if (info.status === 'offline') {
                badge.textContent = 'DB: OFFLINE';
            } else if (info.status === 'error') {
                badge.textContent = 'DB: ERROR';
            } else {
                badge.textContent = 'DB: READY';
            }
        }

        const settingsStatus = document.getElementById('settings-db-status');
        if (settingsStatus) {
            const timeStr = info.lastSyncedAt
                ? ` (${new Date(info.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`
                : '';
            settingsStatus.textContent = `${info.message}${timeStr}`;
            if (info.status === 'synced') {
                settingsStatus.style.color = 'var(--accent-green)';
            } else if (info.status === 'syncing') {
                settingsStatus.style.color = 'var(--accent-blue)';
            } else {
                settingsStatus.style.color = 'var(--accent-amber)';
            }
        }
    }

    applyAccessibilitySettings() {
        const settings = store.getSettings();
        document.body.classList.remove('accessibility-large');
        const scale = Number(settings.textScale) || 1;
        document.documentElement.style.setProperty('--ts', String(scale));
        document.documentElement.classList.toggle('text-scaled-up', scale > 1.05);
        document.documentElement.classList.toggle('text-scaled-big', scale >= 1.45);
        const theme = settings.theme === 'dark' ? 'dark' : 'light';
        document.documentElement.setAttribute('data-theme', theme);
        const metaTheme = document.querySelector('meta[name="theme-color"]');
        if (metaTheme) metaTheme.setAttribute('content', theme === 'dark' ? '#000000' : '#f4f6fa');
        document.querySelectorAll('.theme-label').forEach(el => { el.textContent = theme === 'dark' ? 'DARK' : 'LIGHT'; });
        const pctLabel = `${Math.round(scale * 100)}%`;
        document.querySelectorAll('.text-size-label').forEach(el => { el.textContent = pctLabel; });
    }

    // Re-render whatever is on screen after routines / exercises change
    refreshAfterLibraryChange() {
        if (this.currentView === 'workout') {
            this.renderWorkoutView();
        } else {
            this.renderView(this.currentView);
        }
    }

    // =========================================================================
    // NAVIGATION & VIEW SWITCHING
    // =========================================================================

    bindEvents() {
        // Bottom Navigation Tabs
        document.querySelectorAll('.nav-tab').forEach(tab => {
            tab.addEventListener('click', (e) => {
                const targetView = tab.getAttribute('data-view');
                playClickFeedback();
                this.renderView(targetView);
            });
        });

        // Header Settings Button
        const btnSettings = document.getElementById('btn-open-settings');
        if (btnSettings) {
            btnSettings.addEventListener('click', () => {
                playClickFeedback();
                this.openSettingsModal();
            });
        }

        // Modal Close Buttons
        document.querySelectorAll('[data-close]').forEach(btn => {
            btn.addEventListener('click', () => {
                const modalId = btn.getAttribute('data-close');
                this.closeModal(modalId);
            });
        });

        // Text size (header, available on every screen)
        document.querySelectorAll('[data-open-text-size]').forEach(btn => {
            btn.addEventListener('click', () => {
                playClickFeedback();
                this.library.openTextSize();
            });
        });

        // Routines (Settings)
        document.querySelectorAll('[data-open-routines]').forEach(btn => {
            btn.addEventListener('click', () => {
                playClickFeedback();
                this.library.openManager({ routinesOnly: true });
            });
        });

        // Exercises are edited from Settings, never from the workout screens
        document.getElementById('btn-settings-create-exercise').addEventListener('click', () => {
            playClickFeedback();
            this.library.openExerciseEditor(null, () => this.renderSettingsExerciseList());
        });

        // Workout: exercise demo + add exercise
        document.getElementById('btn-toggle-demo').addEventListener('click', () => {
            playClickFeedback();
            store.setShowExerciseMedia(store.getSettings().showExerciseMedia === false);
            this.renderWorkoutView();
        });

        document.getElementById('btn-add-warmup-set').addEventListener('click', () => this.addSet(true));
        document.getElementById('btn-add-working-set').addEventListener('click', () => this.addSet(false));
        document.getElementById('btn-remove-set').addEventListener('click', () => this.removeSelectedSet());
        document.getElementById('btn-toggle-set-warmup').addEventListener('click', () => this.toggleSelectedSetWarmup());

        document.getElementById('btn-add-exercise-to-workout').addEventListener('click', () => {
            playClickFeedback();
            this.library.openExercisePicker((exId) => this.addExerciseToWorkout(exId), { title: 'ADD TO THIS WORKOUT' });
        });

        // Active Workout View Buttons
        document.getElementById('container-weight-click').addEventListener('click', () => {
            playClickFeedback();
            if (this.currentExerciseIsBarbell()) {
                this.openPlateCalculator();
                return;
            }
            this.openDirectWeightModal();
        });

        document.getElementById('btn-save-direct-weight').addEventListener('click', () => {
            this.saveDirectWeight();
        });

        document.getElementById('btn-weight-minus-25').addEventListener('click', () => this.adjustWeight(-2.5));
        document.getElementById('btn-weight-minus-1').addEventListener('click', () => this.adjustWeight(-1.0));
        document.getElementById('btn-weight-plus-1').addEventListener('click', () => this.adjustWeight(+1.0));
        document.getElementById('btn-weight-plus-25').addEventListener('click', () => this.adjustWeight(+2.5));

        document.getElementById('btn-rep-minus').addEventListener('click', () => this.adjustReps(-1));
        document.getElementById('btn-rep-plus').addEventListener('click', () => this.adjustReps(+1));

        document.getElementById('btn-complete-set').addEventListener('click', () => {
            playClickFeedback();
            // During a rest the main button skips the rest
            if (this.restBarActive) {
                this.skipRestTimer();
                return;
            }
            this.handleCompleteSet();
        });

        document.getElementById('btn-workout-close').addEventListener('click', () => {
            playClickFeedback();
            this.renderView('home');
        });
        document.getElementById('btn-workout-menu').addEventListener('click', () => {
            playClickFeedback();
            this.openModal('modal-workout-menu');
        });
        document.querySelectorAll('[data-menu-close]').forEach(btn => {
            btn.addEventListener('click', () => this.closeModal('modal-workout-menu'));
        });
        document.getElementById('btn-open-set-editor').addEventListener('click', () => {
            playClickFeedback();
            this.openModal('modal-set-editor');
        });
        document.getElementById('btn-rest-pill').addEventListener('click', () => {
            playClickFeedback();
            const options = [60, 90, 120, 180, 240, 300];
            const cur = store.getSettings().restTimerSeconds || 180;
            const next = options[(options.indexOf(cur) + 1) % options.length] || 180;
            store.updateSettings({ restTimerSeconds: next });
            this.renderWorkoutView();
            this.showToast(`Rest time: ${this.formatClock(next)}`);
        });
        document.getElementById('btn-timer-minus15').addEventListener('click', () => {
            playClickFeedback();
            this.addTimerSeconds(-15);
        });
        document.getElementById('btn-timer-plus15').addEventListener('click', () => {
            playClickFeedback();
            this.addTimerSeconds(15);
        });

        // Home
        document.getElementById('btn-home-start').addEventListener('click', () => {
            playClickFeedback();
            const active = store.getActiveWorkout();
            if (active && !active.isFinished && active.workoutType === this.homeRoutineId) {
                this.renderView('workout');
                return;
            }
            const routine = store.getRoutine(this.homeRoutineId);
            if (routine && routine.exercises.length === 0) {
                this.library.openRoutineEditor(routine.id);
                return;
            }
            this.handleStartWorkout(this.homeRoutineId);
        });
        document.getElementById('btn-home-edit-routine').addEventListener('click', () => {
            playClickFeedback();
            this.library.openRoutineEditor(this.homeRoutineId);
        });

        document.getElementById('btn-prev-exercise').addEventListener('click', () => {
            playClickFeedback();
            this.navigateExercise(-1);
        });

        document.getElementById('btn-next-exercise').addEventListener('click', () => {
            playClickFeedback();
            this.navigateExercise(1);
        });

        ['btn-end-workout', 'btn-finish-workout', 'btn-home-end'].forEach(id => {
            document.getElementById(id).addEventListener('click', () => {
                playClickFeedback();
                this.openEndWorkoutModal();
            });
        });
        document.getElementById('btn-end-save').addEventListener('click', () => {
            playClickFeedback();
            this.confirmFinishWorkout();
            this.showToast('Workout saved');
        });
        document.getElementById('btn-end-discard').addEventListener('click', () => {
            playClickFeedback();
            this.discardWorkout();
        });

        document.getElementById('btn-confirm-save-finish').addEventListener('click', () => {
            playClickFeedback();
            this.confirmFinishWorkout();
        });

        document.getElementById('btn-substitute-exercise').addEventListener('click', () => {
            playClickFeedback();
            this.openSubstituteModal();
        });

        document.getElementById('btn-accept-deload').addEventListener('click', () => {
            playClickFeedback();
            this.acceptDeload();
        });

        document.getElementById('btn-toggle-warmup').addEventListener('click', () => {
            playClickFeedback();
            this.toggleWarmupCalculator();
        });

        // Apply Suggested Weight button
        const btnApplySuggested = document.getElementById('btn-apply-suggested');
        if (btnApplySuggested) {
            btnApplySuggested.addEventListener('click', () => {
                playClickFeedback();
                this.applySuggestedWeight();
            });
        }

        // Progress Exercise Details Horizontal Swipe Gesture
        this.bindProgressSwipeGestures();

        // Body Section Events & Curved Scale Dial
        this.bindBodyEvents();

        // Settings Modal Events

        document.getElementById('select-rest-duration').addEventListener('change', (e) => {
            const sec = parseInt(e.target.value, 10);
            store.updateSettings({ restTimerSeconds: sec });
            if (!this.timerRunning) {
                this.timerRemaining = sec;
                this.updateTimerDisplay();
            }
        });

        const btnSyncNow = document.getElementById('btn-sync-db-now');
        if (btnSyncNow) {
            btnSyncNow.addEventListener('click', async () => {
                playClickFeedback();
                btnSyncNow.disabled = true;
                btnSyncNow.textContent = 'SYNCING...';
                await store.syncFromCloud();
                btnSyncNow.disabled = false;
                btnSyncNow.textContent = 'SYNC WITH DATABASE NOW';
            });
        }

        document.getElementById('login-form').addEventListener('submit', (e) => {
            e.preventDefault();
            this.handleSignIn();
        });
        document.getElementById('btn-logout').addEventListener('click', async () => {
            playClickFeedback();
            await store.signOut();
            this.renderLogin();
        });
        // The badge says SIGN IN when the data is private and this device isn't signed in
        document.getElementById('header-sync-badge').addEventListener('click', () => {
            if (store.getSyncInfo().status !== 'signin_needed') return;
            this.openSettingsModal();
            document.getElementById('login-status').scrollIntoView({ block: 'center' });
        });

        document.getElementById('btn-export-backup').addEventListener('click', () => {
            this.exportBackupFile();
        });

        document.getElementById('btn-trigger-import').addEventListener('click', () => {
            document.getElementById('file-import-backup').click();
        });

        document.getElementById('file-import-backup').addEventListener('change', (e) => {
            this.handleImportBackup(e);
        });

        document.getElementById('btn-reset-data').addEventListener('click', () => {
            if (confirm("Are you sure you want to reset all workout data, check-ins and history? This cannot be undone.")) {
                store.resetAllData(true);
                alert("Data has been reset.");
                this.closeModal('modal-settings');
                this.renderView('home');
            }
        });
    }

    renderView(viewName) {
        this.currentView = viewName;
        document.body.classList.toggle('in-workout', viewName === 'workout');

        // Update tabs active state
        document.querySelectorAll('.nav-tab').forEach(tab => {
            // Check-ins open from Home, so Home stays marked
            if (tab.getAttribute('data-view') === (viewName === 'checkin' ? 'home' : viewName)) {
                tab.classList.add('active');
            } else {
                tab.classList.remove('active');
            }
        });

        // Update view sections visibility
        document.querySelectorAll('.view-section').forEach(sec => {
            sec.classList.remove('active');
        });

        const targetSec = document.getElementById(`view-${viewName}`);
        if (targetSec) {
            targetSec.classList.add('active');
        }

        // Render specific view content
        switch (viewName) {
            case 'home':
                this.renderHomeView();
                break;
            case 'workout':
                this.renderWorkoutView();
                break;
            case 'checkin':
                this.checkin.render();
                break;
            case 'progress':
                this.renderProgressView();
                break;
            case 'body':
                this.renderBodyView();
                break;
            case 'history':
                this.renderHistoryView();
                break;
        }

        window.scrollTo(0, 0);
    }

    openModal(id) {
        const el = document.getElementById(id);
        if (el) el.classList.remove('hidden');
    }

    closeModal(id) {
        const el = document.getElementById(id);
        if (el) el.classList.add('hidden');
    }

    // =========================================================================
    // 1. HOME VIEW LOGIC
    // =========================================================================

    renderHomeView() {
        const nextWorkout = store.getNextWorkoutType();
        const routines = store.getRoutines();
        const active = store.getActiveWorkout();
        const inProgress = active && !active.isFinished ? active.workoutType : null;

        if (!this.homeRoutineId || !store.getRoutine(this.homeRoutineId) || store.getRoutine(this.homeRoutineId).archived) {
            this.homeRoutineId = inProgress || nextWorkout;
        }
        const routine = store.getRoutine(this.homeRoutineId) || routines[0];
        if (!routine) return;
        this.homeRoutineId = routine.id;

        // Routine tabs
        const tabs = document.getElementById('home-routine-tabs');
        tabs.innerHTML = '';
        routines.forEach(r => {
            const tab = document.createElement('button');
            tab.type = 'button';
            tab.className = `fx-tab ${r.id === routine.id ? 'active' : ''}`;
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-selected', r.id === routine.id ? 'true' : 'false');
            tab.textContent = r.name;
            if (r.id === nextWorkout) {
                const dot = document.createElement('span');
                dot.className = 'fx-tab-dot';
                dot.setAttribute('aria-label', 'next up');
                tab.appendChild(dot);
            }
            tab.addEventListener('click', () => {
                playClickFeedback();
                this.homeRoutineId = r.id;
                this.renderHomeView();
            });
            tabs.appendChild(tab);
        });

        // Routine card
        document.getElementById('home-routine-name').textContent = routine.name;
        const nextBadge = document.getElementById('home-next-badge');
        nextBadge.textContent = inProgress === routine.id ? 'IN PROGRESS' : 'NEXT UP';
        nextBadge.style.display = (routine.id === nextWorkout || inProgress === routine.id) ? '' : 'none';

        const rest = store.getSettings().restTimerSeconds || 180;
        const totalSets = routine.exercises.reduce((n, item) => n + (Number(store.getRoutineSets(routine, item)) || 0), 0);
        const estMin = Math.max(5, Math.round((totalSets * (rest + 45)) / 60 / 5) * 5);
        const n = routine.exercises.length;
        document.getElementById('home-routine-meta').textContent =
            n === 0 ? 'No exercises yet' : `Est. ${estMin}m, ${n} exercise${n === 1 ? '' : 's'}${store.isEasingIn(routine) ? ' · 2 sets each to start' : ''}`;

        const list = document.getElementById('home-routine-exercises');
        list.innerHTML = '';
        routine.exercises.forEach(item => {
            const ex = store.getExercise(item.exerciseId);
            if (!ex) return;
            const row = document.createElement('div');
            row.className = 'fx-ex-row';
            row.appendChild(this.library.thumb(ex, 'md'));
            const text = document.createElement('span');
            text.className = 'fx-ex-row-text';
            const name = document.createElement('span');
            name.className = 'fx-ex-row-name';
            name.textContent = ex.name;
            const sub = document.createElement('span');
            sub.className = 'fx-ex-row-sub';
            const sug = store.getSuggestedWeight(ex.id);
            let w = sug ? sug.suggestedWeight : ex.currentWeight;
            if (store.getStartMode(ex) === 'last') {
                const last = store.getLastExercisePerformance(ex.id);
                const work = last ? last.sets.filter(st => !st.isWarmup) : [];
                if (work.length) w = work[work.length - 1].weight;
            }
            sub.textContent = `${getEquipmentLabel(ex)} · ${store.getRoutineSets(routine, item)} × ${item.reps} reps` + (Number(w) > 0 ? ` · ${w} kg` : '');
            text.append(name, sub);
            row.appendChild(text);
            list.appendChild(row);
        });

        // Start / resume
        const startBtn = document.getElementById('btn-home-start');
        if (inProgress === routine.id) startBtn.textContent = 'Resume Workout';
        else if (n === 0) startBtn.textContent = 'Add Exercises';
        else startBtn.textContent = `Start ${routine.name}`;
        document.getElementById('btn-home-end').style.display = inProgress === routine.id ? '' : 'none';

        this.renderHomeWeight();
        this.checkin.renderHomeRow();

        this.dashboard.render();
    }

    // Body weight trend on Home (weigh-ins come from the scale via Apple Health + Shortcut, or the Body tab)
    formatHomeWeight(kg, isChange = false) {
        const unit = store.getSettings().bodyWeightUnit || 'kg';
        const lb = kg * 2.20462;
        if (unit === 'lbs' || (unit === 'st_lb' && isChange)) return `${lb.toFixed(1)} lb`;
        if (unit === 'st_lb') {
            const st = Math.floor(lb / 14);
            return `${st} st ${(lb - st * 14).toFixed(1)} lb`;
        }
        return `${kg.toFixed(1)} kg`;
    }

    // The iPhone Shortcut opens the app with ?weight=<Apple Health weight>, e.g. "85.2 kg" or "187.8 lb"
    // The iPhone Shortcut opens the app with ?weight=<Apple Health weight>&fat=<body fat %>
    // e.g. "85.2", "85.2 kg", "187.8 lb"; fat as "21.5", "21.5 %" or "0.215"
    importWeightFromUrl() {
        const params = new URLSearchParams(window.location.search);
        if (!params.has('weight') && !params.has('fat')) return;
        const num = (raw) => {
            const m = String(raw || '').replace(',', '.').match(/(\d+(?:\.\d+)?)/);
            return m ? Number(m[1]) : NaN;
        };

        const wText = String(params.get('weight') || '').toLowerCase();
        let kg = num(wText);
        if (/lb|pound/.test(wText)) kg = kg / 2.20462;
        if (/st|stone/.test(wText) && !/lb/.test(wText)) kg = kg * 6.35029;

        let fat = num(params.get('fat'));
        if (fat > 0 && fat < 1) fat = fat * 100;

        params.delete('weight');
        params.delete('fat');
        const clean = window.location.pathname + (params.toString() ? `?${params}` : '') + window.location.hash;
        window.history.replaceState(null, '', clean);

        const values = {};
        const saved = [];
        if (kg > 20 && kg < 400) {
            values.weightKg = kg;
            saved.push(this.formatHomeWeight(kg));
        }
        if (fat > 2 && fat < 75) {
            values.bodyFatPct = fat;
            saved.push(`${fat.toFixed(1)}% fat`);
        }
        if (saved.length === 0) {
            this.showToast('No recent weigh-in came from Apple Health');
            return;
        }
        const d = new Date();
        const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        store.saveBodyEntry(dateKey, values);
        this.renderView('home');
        this.showToast(`Saved: ${saved.join(', ')}`);
    }

    // The Shortcut can also open the app with #sleep=6.4&rhr=58&steps=2577 (see health-import.js)
    importHealthFromHash() {
        const hash = window.location.hash.slice(1);
        if (!/(^|&)(sleep|rhr|steps|steps_yesterday|weight|fat)=/.test(hash)) return;
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
        let text = hash;
        try { text = decodeURIComponent(hash); } catch (e) { /* use it as it is */ }
        this.dashboard.importText(text);
    }

    renderHomeWeight() {
        const card = document.getElementById('home-weight-card');
        if (!card) return;
        const unitPref = store.getSettings().bodyWeightUnit || 'kg';
        const inLb = unitPref !== 'kg';
        if (!card.dataset.bound) {
            card.dataset.bound = '1';
            const open = document.getElementById('home-weight-open');
            open.addEventListener('click', () => {
                playClickFeedback();
                this.renderView('body');
            });
            const form = document.getElementById('home-weight-form');
            const input = document.getElementById('home-weight-input');
            document.getElementById('btn-home-weight-log').addEventListener('click', () => {
                playClickFeedback();
                form.classList.toggle('hidden');
                if (!form.classList.contains('hidden')) input.focus();
            });
            form.addEventListener('submit', (e) => {
                e.preventDefault();
                const n = Number(String(input.value).replace(',', '.'));
                const lb = (store.getSettings().bodyWeightUnit || 'kg') !== 'kg';
                const kg = lb ? n / 2.20462 : n;
                if (!(kg > 20 && kg < 400)) {
                    this.showToast('Enter your weight, e.g. 85.2');
                    return;
                }
                const d = new Date();
                const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                store.saveBodyEntry(dateKey, { weightKg: kg });
                input.value = '';
                input.blur();
                form.classList.add('hidden');
                this.renderHomeWeight();
                this.showToast(`Weight saved: ${this.formatHomeWeight(kg)}`);
            });
        }
        document.getElementById('home-weight-unit').textContent = inLb ? 'lb' : 'kg';
        const points = store.getBodyEntries()
            .filter(e => e.weightKg !== null && e.weightKg !== undefined && !isNaN(Number(e.weightKg)) && Number(e.weightKg) > 0)
            .map(e => ({ date: String(e.date).slice(0, 10), kg: Number(e.weightKg) }))
            .sort((a, b) => a.date.localeCompare(b.date));

        const valEl = document.getElementById('home-weight-val');
        const changeEl = document.getElementById('home-weight-change');
        const dateEl = document.getElementById('home-weight-date');
        const spark = document.getElementById('home-weight-spark');
        const empty = document.getElementById('home-weight-empty');
        spark.innerHTML = '';

        if (points.length === 0) {
            valEl.textContent = '-';
            changeEl.textContent = '';
            dateEl.textContent = '';
            spark.style.display = 'none';
            empty.style.display = '';
            return;
        }
        empty.style.display = 'none';

        const latest = points[points.length - 1];
        valEl.textContent = this.formatHomeWeight(latest.kg);
        dateEl.textContent = '· ' + new Date(latest.date + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        const fatEntry = store.getBodyEntries().find(e => e.bodyFatPct !== null && e.bodyFatPct !== undefined && Number(e.bodyFatPct) > 0);
        if (fatEntry) dateEl.textContent += ` · ${Number(fatEntry.bodyFatPct).toFixed(1)}% fat`;

        // Last 90 days for the trend line
        const cutoff = new Date(latest.date + 'T12:00:00');
        cutoff.setDate(cutoff.getDate() - 90);
        const cutoffKey = cutoff.toISOString().slice(0, 10);
        const recent = points.filter(p => p.date >= cutoffKey);
        const first = recent[0];
        if (recent.length > 1) {
            const diff = latest.kg - first.kg;
            const sign = diff > 0 ? '+' : diff < 0 ? '−' : '';
            const days = Math.round((new Date(latest.date) - new Date(first.date)) / 86400000);
            changeEl.textContent = `${sign}${this.formatHomeWeight(Math.abs(diff), true)} in ${days}d`;
        } else {
            changeEl.textContent = '';
        }

        if (recent.length < 2) {
            spark.style.display = 'none';
            return;
        }
        spark.style.display = '';
        const W = 300, H = 64, pad = 6;
        const t0 = new Date(first.date).getTime();
        const t1 = new Date(latest.date).getTime();
        const min = Math.min(...recent.map(p => p.kg));
        const max = Math.max(...recent.map(p => p.kg));
        const span = Math.max(max - min, 0.5);
        const xy = recent.map(p => {
            const x = pad + ((new Date(p.date).getTime() - t0) / Math.max(t1 - t0, 1)) * (W - pad * 2);
            const y = pad + (1 - (p.kg - min) / span) * (H - pad * 2);
            return [x.toFixed(1), y.toFixed(1)];
        });
        const ns = 'http://www.w3.org/2000/svg';
        const area = document.createElementNS(ns, 'path');
        area.setAttribute('d', `M${xy[0][0]},${H} L` + xy.map(p => p.join(',')).join(' L') + ` L${xy[xy.length - 1][0]},${H} Z`);
        area.setAttribute('fill', 'var(--accent-blue)');
        area.setAttribute('opacity', '0.12');
        const line = document.createElementNS(ns, 'polyline');
        line.setAttribute('points', xy.map(p => p.join(',')).join(' '));
        line.setAttribute('fill', 'none');
        line.setAttribute('stroke', 'var(--accent-blue)');
        line.setAttribute('stroke-width', '2.5');
        line.setAttribute('stroke-linejoin', 'round');
        line.setAttribute('stroke-linecap', 'round');
        line.setAttribute('vector-effect', 'non-scaling-stroke');
        spark.append(area, line);
    }

    handleStartWorkout(type) {
        const active = store.getActiveWorkout();
        if (active && !active.isFinished) {
            if (active.workoutType !== type) {
                const activeName = active.workoutName || store.getRoutineName(active.workoutType);
                if (!confirm(`You have an in-progress ${activeName}. Discard it and start ${store.getRoutineName(type)}?`)) {
                    this.renderView('workout');
                    return;
                }
            } else {
                // Resume in progress
                this.renderView('workout');
                return;
            }
        }

        try {
            store.startWorkout(type);
        } catch (err) {
            this.showToast(err.message);
            return;
        }
        this.renderView('workout');
    }

    // =========================================================================
    // 2. ACTIVE WORKOUT VIEW LOGIC
    // =========================================================================

    renderWorkoutView() {
        let active = store.getActiveWorkout();
        if (!active || active.isFinished) {
            // If no workout active, start the recommended one
            const nextType = store.getNextWorkoutType();
            try {
                active = store.startWorkout(nextType);
            } catch (err) {
                this.showToast(err.message);
                this.renderView('home');
                return;
            }
        }

        const currentEx = active.exercises[active.currentExerciseIndex];
        if (!currentEx) return;
        const currentSet = currentEx.sets[active.currentSetIndex] || currentEx.sets[0];
        const exDef = store.getExercise(currentEx.exerciseId) || {};

        // Top bar
        document.getElementById('active-workout-name').textContent = active.workoutName || store.getRoutineName(active.workoutType);
        document.getElementById('active-exercise-progress-text').textContent =
            `Exercise ${active.currentExerciseIndex + 1} of ${active.exercises.length}`;

        // Demo, progress segments, name
        this.renderExerciseDemo(currentEx);
        this.renderExerciseStrip(active);
        document.getElementById('active-ex-name').textContent = currentEx.name;

        const workingCount = currentEx.sets.filter(s => !s.isWarmup).length;
        const doneCount = currentEx.sets.filter(s => s.completed).length;
        document.getElementById('active-set-badge').textContent = `${doneCount} of ${currentEx.sets.length} done`;
        document.getElementById('rest-pill-val').textContent = this.formatClock(store.getSettings().restTimerSeconds || 180);

        // One quiet hint line: suggested weight (barbell lifts) or "starting from last time"
        const weight = (currentSet.weight !== undefined && currentSet.weight !== null) ? Number(currentSet.weight) : Number(currentEx.weight);
        const hintLabel = document.getElementById('active-suggested-label');
        const hintReason = document.getElementById('active-suggested-reason');
        const btnApply = document.getElementById('btn-apply-suggested');
        const hintBox = document.getElementById('active-suggested-banner');
        const last = store.getLastExercisePerformance(currentEx.exerciseId);
        const startsFromLast = currentEx.startMode === 'last' && last;
        btnApply.style.display = 'none';
        hintReason.textContent = '';
        if (startsFromLast) {
            hintLabel.textContent = '↺ Starting from last session';
            hintBox.className = 'fx-hint';
        } else {
            const sug = store.getSuggestedWeight(currentEx.exerciseId);
            const sugW = sug ? sug.suggestedWeight : Number(currentEx.suggestedWeight);
            const status = sug ? sug.status : 'first';
            const prefix = status === 'deload' || status === 'layoff' ? '⚠️ ' : status === 'repeat' ? '🔁 ' : '💡 ';
            hintLabel.textContent = `${prefix}Suggested ${sugW} kg`;
            if (sug && (status === 'deload' || status === 'layoff' || status === 'repeat')) hintReason.textContent = sug.reason;
            hintBox.className = `fx-hint status-${status}`;
            if (!currentSet.isWarmup && Math.abs(weight - sugW) > 0.01) {
                btnApply.style.display = 'inline-flex';
                btnApply.textContent = `Use ${sugW} kg`;
            }
        }

        // Set editor sheet (weight & reps of the selected set)
        const setLabel = currentSet.isWarmup ? `WARM-UP ${currentSet.setNumber}` : `SET ${currentSet.setNumber} OF ${workingCount}`;
        document.getElementById('active-set-editor-title').textContent = currentSet.completed ? `${setLabel} • LOGGED` : setLabel;
        const toggleWarmBtn = document.getElementById('btn-toggle-set-warmup');
        toggleWarmBtn.textContent = currentSet.isWarmup ? 'MAKE WORKING SET' : 'MAKE WARM-UP';
        toggleWarmBtn.style.display = (!currentSet.isWarmup && workingCount <= 1) ? 'none' : '';
        document.getElementById('btn-remove-set').style.visibility = currentEx.sets.length > 1 ? 'visible' : 'hidden';
        document.getElementById('active-weight-num').textContent = Number(weight).toFixed(weight % 1 === 0 ? 0 : 1);
        document.getElementById('active-target-reps-text').textContent = `Target: ${currentSet.targetReps} reps`;
        document.getElementById('active-rep-val').textContent = currentSet.actualReps || currentSet.targetReps;

        // Main button
        const btnComplete = document.getElementById('btn-complete-set');
        if (btnComplete && !this.restBarActive) {
            btnComplete.textContent = this.getLogButtonLabel(currentSet);
        }

        this.renderSetsMatrix(currentEx, active.currentSetIndex);

        // Last time, in one line
        const prevBox = document.getElementById('active-prev-performance');
        if (last) {
            const repsStr = last.sets.map(s => `${s.isWarmup ? 'W ' : ''}${s.weight}×${s.actualReps}`).join(', ');
            const dateStr = new Date(last.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
            prevBox.textContent = `${repsStr} (${dateStr})`;
        } else {
            prevBox.textContent = 'First time doing this exercise';
        }

        // Deload Recommendation Banner (only for auto-progression lifts)
        const deloadInfo = store.getStartMode(exDef) === 'progression' ? store.getDeloadRecommendation(currentEx.exerciseId) : null;
        const deloadBanner = document.getElementById('workout-deload-banner');
        if (deloadInfo) {
            deloadBanner.style.display = 'block';
            document.getElementById('workout-deload-text').textContent =
                `${deloadInfo.failures} sessions missed in a row. Suggested deload to ${deloadInfo.suggestedWeight} kg (-10%).`;
        } else {
            deloadBanner.style.display = 'none';
        }

        // Warm-up calculator (in the options menu)
        this.renderWarmupCalculator(currentEx.exerciseId, currentEx.weight);

        if (!this.timerRunning && !this.restBarActive) {
            this.timerRemaining = store.getSettings().restTimerSeconds || 180;
            this.updateTimerDisplay();
        }
    }

    // Demo GIF/video and form notes for the current exercise
    renderExerciseDemo(currentEx) {
        const wrap = document.getElementById('active-ex-demo');
        const toggleBtn = document.getElementById('btn-toggle-demo');
        if (!wrap) return;
        const exDef = store.getExercise(currentEx.exerciseId) || {};
        const show = store.getSettings().showExerciseMedia !== false;
        const hasMedia = Boolean(effectiveMediaUrl(exDef));
        const hasNotes = Boolean(exDef.notes && exDef.notes.trim());

        if (toggleBtn) {
            toggleBtn.style.display = hasMedia ? '' : 'none';
            toggleBtn.textContent = show ? 'Hide demo' : 'Show demo';
        }

        // Don't rebuild (and restart) the GIF when only the sets changed
        const key = [currentEx.exerciseId, effectiveMediaUrl(exDef), exDef.notes, show].join('|');
        if (wrap.dataset.key === key) return;
        wrap.dataset.key = key;
        wrap.innerHTML = '';

        if (hasMedia && show) {
            const media = createMediaElement(exDef, 'active-demo-media');
            const frame = document.createElement('button');
            frame.className = 'active-demo-frame';
            frame.setAttribute('aria-label', `Enlarge ${exDef.name} demo`);
            frame.appendChild(media);
            const hint = document.createElement('span');
            hint.className = 'active-demo-hint';
            hint.textContent = '⤢ TAP TO ENLARGE';
            frame.appendChild(hint);
            frame.addEventListener('click', () => {
                playClickFeedback();
                this.library.openMediaViewer(exDef);
            });
            wrap.appendChild(frame);
        }
        if (hasNotes) {
            const notes = document.createElement('div');
            notes.className = 'active-demo-notes';
            notes.textContent = exDef.notes;
            wrap.appendChild(notes);
        }
        wrap.style.display = (hasMedia && show) || hasNotes ? 'block' : 'none';
    }

    addExerciseToWorkout(exId) {
        const active = store.getActiveWorkout();
        if (!active) return;
        const ex = store.getExercise(exId);
        if (!ex) return;
        active.exercises.push(store.buildWorkoutExercise(exId, ex.defaultSets, ex.defaultReps));
        active.currentExerciseIndex = active.exercises.length - 1;
        active.currentSetIndex = 0;
        store.saveActiveWorkout();
        this.renderWorkoutView();
        this.showToast(`Added ${ex.name}`);
    }

    getLogButtonLabel(set) {
        if (!set) return 'Log Set';
        if (set.completed) return 'Update Set';
        return set.isWarmup ? 'Log Warm-up' : 'Log Set';
    }

    // Big, simple set rows: Set | Kgs | Reps | tick
    renderSetsMatrix(currentEx, activeSetIndex) {
        const body = document.getElementById('active-sets-matrix');
        body.innerHTML = '';
        const fmt = (n) => {
            const v = Number(n) || 0;
            return v % 1 === 0 ? String(v) : v.toFixed(1);
        };

        currentEx.sets.forEach((set, idx) => {
            const prev = store.getPreviousSet(currentEx.exerciseId, set, currentEx.sets);
            const selected = idx === activeSetIndex;
            const row = document.createElement('div');
            row.className = 'fx-row fx-set'
                + (set.isWarmup ? ' warmup' : '')
                + (set.completed ? ' done' : '')
                + (selected ? ' selected' : '');
            row.setAttribute('role', 'row');

            const num = document.createElement('span');
            num.className = 'fx-set-num';
            num.textContent = set.isWarmup ? `W${set.setNumber}` : String(set.setNumber);

            const val = (text, label, sub) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'fx-set-val';
                b.setAttribute('aria-label', label);
                const main = document.createElement('span');
                main.className = 'fx-set-main';
                main.textContent = text;
                b.appendChild(main);
                if (sub) {
                    const subEl = document.createElement('span');
                    subEl.className = 'fx-set-prev';
                    subEl.textContent = sub;
                    b.appendChild(subEl);
                }
                b.addEventListener('click', (e) => {
                    e.stopPropagation();
                    playClickFeedback();
                    this.selectSet(idx);
                    if (!selected) return;
                    if (label.startsWith('Weight') && this.currentExerciseIsBarbell()) this.openPlateCalculator();
                    else this.openModal('modal-set-editor');
                });
                return b;
            };
            const shownReps = set.completed ? set.actualReps : (set.actualReps || set.targetReps);
            const kgBtn = val(fmt(set.weight), `Weight ${fmt(set.weight)} kg`, prev ? `last ${fmt(prev.weight)}` : '');
            const repBtn = val(String(shownReps), `${shownReps} reps`, prev ? `last ${prev.actualReps}` : '');

            const tick = document.createElement('button');
            tick.type = 'button';
            tick.className = 'fx-tick';
            tick.textContent = '✓';
            tick.setAttribute('aria-label', set.completed ? 'Logged' : `Log ${set.isWarmup ? 'warm-up' : 'set'} ${set.setNumber}`);
            tick.addEventListener('click', (e) => {
                e.stopPropagation();
                playClickFeedback();
                this.selectSet(idx);
                if (this.restBarActive) {
                    this.stopRestTimer();
                    this.setRestBar(false);
                }
                this.handleCompleteSet();
            });

            row.append(num, kgBtn, repBtn, tick);
            row.addEventListener('click', () => {
                playClickFeedback();
                this.selectSet(idx);
            });
            body.appendChild(row);
        });
    }

    selectSet(idx) {
        const active = store.getActiveWorkout();
        if (!active) return;
        if (active.currentSetIndex === idx) return;
        active.currentSetIndex = idx;
        store.saveActiveWorkout();
        this.renderWorkoutView();
    }

    // One thin segment per exercise (filled = done, blue = current); tap to jump
    renderExerciseStrip(active) {
        const strip = document.getElementById('workout-ex-strip');
        if (!strip) return;
        strip.innerHTML = '';
        active.exercises.forEach((ex, idx) => {
            const done = ex.sets.filter(s => s.completed).length;
            const total = ex.sets.length;
            const seg = document.createElement('button');
            seg.type = 'button';
            seg.className = 'fx-seg'
                + (idx === active.currentExerciseIndex ? ' current' : '')
                + (done === total && total > 0 ? ' complete' : '');
            seg.setAttribute('aria-label', `${ex.name}: ${done} of ${total} sets done`);
            const fill = document.createElement('span');
            fill.className = 'fx-seg-fill';
            fill.style.width = `${total ? (done / total) * 100 : 0}%`;
            seg.appendChild(fill);
            seg.addEventListener('click', () => {
                playClickFeedback();
                this.jumpToExercise(idx);
            });
            strip.appendChild(seg);
        });
    }

    jumpToExercise(idx) {
        const active = store.getActiveWorkout();
        if (!active || !active.exercises[idx]) return;
        active.currentExerciseIndex = idx;
        const firstOpen = active.exercises[idx].sets.findIndex(s => !s.completed);
        active.currentSetIndex = firstOpen >= 0 ? firstOpen : 0;
        store.saveActiveWorkout();
        this.renderWorkoutView();
    }

    addSet(isWarmup) {
        playClickFeedback();
        const set = store.addSetToCurrentExercise(isWarmup);
        if (set) {
            this.renderWorkoutView();
            this.showToast(isWarmup ? `Added warm-up ${set.setNumber}` : `Added set ${set.setNumber}`);
        }
    }

    removeSelectedSet() {
        const active = store.getActiveWorkout();
        if (!active) return;
        const ex = active.exercises[active.currentExerciseIndex];
        const set = ex && ex.sets[active.currentSetIndex];
        if (!set) return;
        const label = set.isWarmup ? `warm-up ${set.setNumber}` : `set ${set.setNumber}`;
        if (set.completed && !confirm(`Remove ${label}? It has already been logged.`)) return;
        try {
            store.removeSetFromCurrentExercise(active.currentSetIndex);
        } catch (err) {
            this.showToast(err.message);
            return;
        }
        this.renderWorkoutView();
        this.showToast(`Removed ${label}`);
    }

    toggleSelectedSetWarmup() {
        playClickFeedback();
        const active = store.getActiveWorkout();
        if (!active) return;
        try {
            store.toggleWarmupForSet(active.currentSetIndex);
        } catch (err) {
            this.showToast(err.message);
            return;
        }
        this.renderWorkoutView();
    }

    adjustWeight(delta) {
        playClickFeedback();
        const active = store.getActiveWorkout();
        if (!active) return;

        const currentEx = active.exercises[active.currentExerciseIndex];
        const currentSet = currentEx.sets[active.currentSetIndex];
        const currentWeight = Number(currentSet && currentSet.weight !== undefined ? currentSet.weight : currentEx.weight);
        const newWeight = Math.max(0, currentWeight + delta);

        store.updateExerciseWeight(newWeight);
        this.renderWorkoutView();
    }

    currentExerciseIsBarbell() {
        const active = store.getActiveWorkout();
        const ex = active && active.exercises[active.currentExerciseIndex];
        return Boolean(ex && getEquipment(store.getExercise(ex.exerciseId)) === 'barbell');
    }

    // Barbell calculator: shows the plates for each side and lets you build the weight
    openPlateCalculator() {
        const getSet = () => {
            const a = store.getActiveWorkout();
            const ex = a && a.exercises[a.currentExerciseIndex];
            return { ex, set: ex && ex.sets[a.currentSetIndex] };
        };
        const setWeight = (w) => {
            store.updateExerciseWeight(Math.max(BAR_WEIGHT, Math.round(w * 100) / 100));
            this.renderWorkoutView();
        };

        this.library.openSheet('BARBELL', (body, sheet) => {
            const { ex, set } = getSet();
            if (!ex || !set) { sheet.close(); return; }
            const weight = Number(set.weight) || 0;
            const load = computeLoading(weight, BAR_WEIGHT);
            const fmt = (n) => (n % 1 === 0 ? String(n) : String(Math.round(n * 100) / 100));

            const title = document.createElement('div');
            title.className = 'pc-sub';
            title.textContent = `${ex.name} · ${set.isWarmup ? `Warm-up ${set.setNumber}` : `Set ${set.setNumber}`}`;
            body.appendChild(title);

            const big = document.createElement('button');
            big.className = 'pc-total';
            big.setAttribute('aria-label', 'Type a weight');
            big.innerHTML = '';
            const num = document.createElement('span');
            num.textContent = fmt(weight);
            const unit = document.createElement('small');
            unit.textContent = ' kg';
            big.append(num, unit);
            big.addEventListener('click', () => {
                sheet.close();
                this.openDirectWeightModal();
            });
            body.appendChild(big);

            body.appendChild(renderBarbell(load.perSide));

            const side = document.createElement('div');
            side.className = 'pc-side-text';
            side.textContent = load.belowBar
                ? `Below the ${BAR_WEIGHT} kg bar`
                : `Each side: ${describeSide(load.perSide)}${load.perSide.length ? ' kg' : ''} · Bar ${BAR_WEIGHT} kg`;
            body.appendChild(side);
            if (!load.exact && !load.belowBar) {
                const warn = document.createElement('div');
                warn.className = 'pc-warn';
                warn.textContent = `Closest you can load is ${fmt(load.total)} kg.`;
                const fix = document.createElement('button');
                fix.className = 'fx-link-btn';
                fix.textContent = `Use ${fmt(load.total)} kg`;
                fix.addEventListener('click', () => { setWeight(load.total); sheet.rerender(); });
                warn.appendChild(fix);
                body.appendChild(warn);
            }

            // Quick steps
            const steps = document.createElement('div');
            steps.className = 'weight-adjust-row';
            [-2.5, -1, 1, 2.5].forEach(d => {
                const b = document.createElement('button');
                b.className = 'btn-adjust';
                b.textContent = `${d > 0 ? '+' : '-'} ${Math.abs(d)}`;
                b.addEventListener('click', () => { playClickFeedback(); setWeight(weight + d); sheet.rerender(); });
                steps.appendChild(b);
            });
            body.appendChild(steps);

            // Tap a plate to add a pair (one each side)
            const label = document.createElement('div');
            label.className = 'lib-section-title';
            label.style.marginTop = '6px';
            label.textContent = 'TAP A PLATE TO ADD A PAIR';
            body.appendChild(label);
            const grid = document.createElement('div');
            grid.className = 'pc-plate-grid';
            const shown = PLATES.filter(p => p.kg !== 0.75 && p.kg !== 0.25);
            shown.forEach(p => {
                const b = document.createElement('button');
                b.className = 'pc-plate-btn';
                const sw = document.createElement('span');
                sw.className = `pc-swatch pc-${p.size}`;
                sw.style.background = p.color;
                if (p.color === '#f4f4f4') sw.classList.add('pc-light');
                const t = document.createElement('span');
                t.textContent = `${fmt(p.kg)}`;
                b.append(sw, t);
                b.setAttribute('aria-label', `Add a pair of ${p.kg} kg ${p.label} plates`);
                b.addEventListener('click', () => { playClickFeedback(); setWeight(Math.max(weight, BAR_WEIGHT) + p.kg * 2); sheet.rerender(); });
                grid.appendChild(b);
            });
            body.appendChild(grid);

            const row = document.createElement('div');
            row.className = 'pc-actions';
            const clear = document.createElement('button');
            clear.className = 'btn btn-secondary';
            clear.textContent = `EMPTY BAR (${BAR_WEIGHT} KG)`;
            clear.addEventListener('click', () => { playClickFeedback(); setWeight(BAR_WEIGHT); sheet.rerender(); });
            const done = document.createElement('button');
            done.className = 'btn btn-primary';
            done.textContent = 'DONE';
            done.addEventListener('click', () => sheet.close());
            row.append(clear, done);
            body.appendChild(row);
        });
    }

    openDirectWeightModal() {
        const active = store.getActiveWorkout();
        if (!active) return;
        const currentEx = active.exercises[active.currentExerciseIndex];
        const currentSet = currentEx.sets[active.currentSetIndex];
        const weight = currentSet && currentSet.weight !== undefined ? currentSet.weight : currentEx.weight;

        document.getElementById('input-direct-weight').value = weight;
        this.openModal('modal-edit-weight');
    }

    saveDirectWeight() {
        const val = parseFloat(document.getElementById('input-direct-weight').value);
        if (!isNaN(val) && val >= 0) {
            store.updateExerciseWeight(val);
            this.closeModal('modal-edit-weight');
            this.renderWorkoutView();
        }
    }

    adjustReps(delta) {
        playClickFeedback();
        const repValEl = document.getElementById('active-rep-val');
        let currentReps = parseInt(repValEl.textContent, 10) || 5;
        let newReps = Math.max(0, currentReps + delta);
        repValEl.textContent = newReps;

        const active = store.getActiveWorkout();
        if (active) {
            const currentEx = active.exercises[active.currentExerciseIndex];
            const currentSet = currentEx.sets[active.currentSetIndex];
            if (currentSet) {
                currentSet.actualReps = newReps;
                store.saveActiveWorkout();
            }
        }
        this.renderWorkoutView();
    }

    showToast(msg) {
        let toast = document.getElementById('app-toast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'app-toast';
            toast.className = 'set-toast';
            document.body.appendChild(toast);
        }
        toast.textContent = msg;
        toast.classList.add('show');
        if (this._toastTimer) clearTimeout(this._toastTimer);
        this._toastTimer = setTimeout(() => {
            toast.classList.remove('show');
        }, 2200);
    }

    handleCompleteSet() {
        try {
            playClickFeedback();

            const repValEl = document.getElementById('active-rep-val');
            const weightValEl = document.getElementById('active-weight-num');
            const repVal = parseInt(repValEl ? repValEl.textContent : '5', 10) || 5;
            const weightVal = parseFloat(weightValEl ? weightValEl.textContent : '0') || 0;

            const result = store.recordCurrentSet(repVal, weightVal);
            if (!result) return;

            // Show the logged row straight away, then flash the button
            this.renderWorkoutView();
            const btnComplete = document.getElementById('btn-complete-set');
            if (btnComplete) {
                btnComplete.classList.add('just-saved');
                btnComplete.textContent = '✓ SAVED!';
                setTimeout(() => {
                    btnComplete.classList.remove('just-saved');
                    const a = store.getActiveWorkout();
                    const ex = a && a.exercises[a.currentExerciseIndex];
                    btnComplete.textContent = this.getLogButtonLabel(ex && ex.sets[a.currentSetIndex]);
                }, 500);
            }

            // Check if entire workout is finished
            if (result.isWorkoutDone) {
                setTimeout(() => {
                    this.openFinishSummaryModal();
                }, 350);
                return;
            }

            // Open Rest Timer Modal & start countdown
            this.openRestTimerModal(result);

        } catch (err) {
            console.error("Error in handleCompleteSet:", err);
            alert("Error recording set: " + err.message);
        }
    }

    openRestTimerModal(result) {
        const active = store.getActiveWorkout();
        if (!active) return;

        const currentEx = active.exercises[active.currentExerciseIndex];
        const nextSet = currentEx.sets[active.currentSetIndex] || currentEx.sets[0];
        const workingCount = currentEx.sets.filter(s => !s.isWarmup).length;
        const nextLabel = nextSet.isWarmup ? `Warm-up ${nextSet.setNumber}` : `Set ${nextSet.setNumber} of ${workingCount}`;

        // Preview next set
        const previewEl = document.getElementById('modal-timer-next-preview');
        if (previewEl) {
            previewEl.textContent = `Next: ${currentEx.name.toUpperCase()} • ${nextLabel} (${nextSet.weight} KG × ${nextSet.targetReps})`;
        }

        // Show the rest bar above the main button
        this.setRestBar(true);

        // Start countdown (warm-ups only need a short breather)
        const restSeconds = store.getSettings().restTimerSeconds || 180;
        this.startRestTimer(result && result.completedWarmup ? Math.min(60, restSeconds) : restSeconds);
    }

    navigateExercise(direction) {
        const active = store.getActiveWorkout();
        if (!active) return;

        const newIndex = active.currentExerciseIndex + direction;
        if (newIndex >= 0 && newIndex < active.exercises.length) {
            this.jumpToExercise(newIndex);
        }
    }

    openSubstituteModal() {
        const active = store.getActiveWorkout();
        if (!active) return;
        const currentEx = active.exercises[active.currentExerciseIndex];
        this.library.openExercisePicker((exId) => this.substituteExercise(exId), {
            title: 'SWAP EXERCISE',
            excludeIds: currentEx ? [currentEx.exerciseId] : []
        });
    }

    substituteExercise(newExId) {
        const active = store.getActiveWorkout();
        if (!active) return;
        const newExDef = store.getExercise(newExId) || DEFAULT_EXERCISES[newExId];
        if (!newExDef) return;
        active.exercises[active.currentExerciseIndex] = store.buildWorkoutExercise(newExId, newExDef.defaultSets, newExDef.defaultReps);
        active.currentSetIndex = 0;
        store.saveActiveWorkout();
        this.renderWorkoutView();
    }

    applySuggestedWeight() {
        const active = store.getActiveWorkout();
        if (!active) return;
        const currentEx = active.exercises[active.currentExerciseIndex];
        if (!currentEx) return;
        const liveSuggestion = store.getSuggestedWeight(currentEx.exerciseId);
        const targetWeight = liveSuggestion
            ? liveSuggestion.suggestedWeight
            : (currentEx.suggestedWeight !== undefined ? Number(currentEx.suggestedWeight) : currentEx.weight);
        store.updateExerciseWeight(targetWeight);
        this.renderWorkoutView();
        this.showToast(`Applied SS suggested weight: ${targetWeight} KG`);
    }

    acceptDeload() {
        const active = store.getActiveWorkout();
        if (!active) return;
        const currentEx = active.exercises[active.currentExerciseIndex];
        const deloadInfo = store.getDeloadRecommendation(currentEx.exerciseId);
        if (deloadInfo) {
            store.updateExerciseWeight(deloadInfo.suggestedWeight);
            // Reset consecutive failures in definition
            store.updateExercise(currentEx.exerciseId, { consecutiveFailures: 0 });
            this.renderWorkoutView();
        }
    }

    renderWarmupCalculator(exerciseId, workingWeight) {
        const list = document.getElementById('warmup-list');
        list.innerHTML = '';

        const barWeight = 20; // 20 kg standard Olympic barbell
        const w = Number(workingWeight) || 0;

        if (w <= barWeight) {
            list.innerHTML = `<div class="warmup-row"><span>Working weight is at or below bar weight. Warm up with empty bar: 2 sets × 5 reps (20 KG).</span></div>`;
            return;
        }

        // Standard Starting Strength warm-up sets
        // 2x5 @ 20kg
        // 1x5 @ 40%
        // 1x3 @ 60%
        // 1x2 @ 80%
        const warmups = [
            { sets: '2 × 5', weight: barWeight, pct: 'Empty Bar' },
            { sets: '1 × 5', weight: Math.round((w * 0.4) / 2.5) * 2.5, pct: '40%' },
            { sets: '1 × 3', weight: Math.round((w * 0.6) / 2.5) * 2.5, pct: '60%' },
            { sets: '1 × 2', weight: Math.round((w * 0.8) / 2.5) * 2.5, pct: '80%' }
        ];

        warmups.forEach(step => {
            const actualWeight = Math.max(barWeight, step.weight);
            const row = document.createElement('div');
            row.className = 'warmup-row';
            row.innerHTML = `
                <span>${step.sets} @ <strong>${actualWeight} KG</strong></span>
                <span style="color: var(--accent-blue);">${step.pct}</span>
            `;
            list.appendChild(row);
        });
    }

    toggleWarmupCalculator() {
        const list = document.getElementById('warmup-list');
        const arrow = document.getElementById('warmup-toggle-arrow');
        if (list.style.display === 'none') {
            list.style.display = 'flex';
            arrow.textContent = '▲';
        } else {
            list.style.display = 'none';
            arrow.textContent = '▼';
        }
    }

    // =========================================================================
    // REST TIMER LOGIC & AUTOMATIC ADVANCE MODAL
    // =========================================================================

    startRestTimer(seconds) {
        this.stopRestTimer();
        const settings = store.getSettings();
        this.timerRemaining = seconds || settings.restTimerSeconds || 180;
        this.timerTotal = this.timerRemaining;
        this.timerRunning = true;
        this.updateTimerDisplay();

        const toggleBtn = document.getElementById('btn-modal-timer-toggle');
        if (toggleBtn) toggleBtn.textContent = 'PAUSE';

        this.runRestCountdown();
    }

    runRestCountdown() {
        unlockAudio();
        this.keepScreenAwake(true);
        this.timerInterval = setInterval(() => {
            const before = this.timerRemaining;
            this.timerRemaining--;
            if (this.timerRemaining <= 0) {
                this.timerRemaining = 0;
                this.updateTimerDisplay();
                this.stopRestTimer();
                playTimerCompleteBeep();
                this.finishRestInterval();
            } else {
                this.updateTimerDisplay();
                this.warnIfRestEnding(before);
            }
        }, 1000);
    }

    // Beeps as the countdown crosses 10 seconds. Adding time and crossing again sounds them
    // again; quiet with 1 second left, when they would run into the final beeps.
    warnIfRestEnding(before) {
        if (before > REST_WARNING_SECONDS && this.timerRemaining <= REST_WARNING_SECONDS
            && this.timerRemaining > 1) {
            playRestWarning();
        }
    }

    // A locked iPhone freezes the countdown and its sounds, so hold the screen on while resting
    async keepScreenAwake(on) {
        this.wantScreenAwake = on;
        if (!on) {
            const lock = this.screenLock;
            this.screenLock = null;
            if (lock) lock.release().catch(() => {});
            return;
        }
        if (!navigator.wakeLock || (this.screenLock && !this.screenLock.released)) return;
        try {
            const lock = await navigator.wakeLock.request('screen');
            // The rest may have ended, or another request won, while this one was pending
            if (!this.wantScreenAwake || (this.screenLock && !this.screenLock.released)) lock.release().catch(() => {});
            else this.screenLock = lock;
        } catch (e) { /* e.g. Low Power Mode: carry on without it */ }
    }

    toggleRestTimer() {
        const toggleBtn = document.getElementById('btn-modal-timer-toggle');
        if (this.timerRunning) {
            // Pause
            clearInterval(this.timerInterval);
            this.timerRunning = false;
            this.keepScreenAwake(false);
            if (toggleBtn) toggleBtn.textContent = 'RESUME';
        } else {
            // Resume or start
            if (this.timerRemaining <= 0) {
                const settings = store.getSettings();
                this.timerRemaining = settings.restTimerSeconds || 180;
            }
            this.timerRunning = true;
            if (toggleBtn) toggleBtn.textContent = 'PAUSE';

            this.runRestCountdown();
        }
    }

    skipRestTimer() {
        this.stopRestTimer();
        this.finishRestInterval();
    }

    finishRestInterval() {
        this.setRestBar(false);

        // Default immediately into the next set or next exercise without requiring a "Start Set" tap
        this.renderWorkoutView();

        const active = store.getActiveWorkout();
        if (!active) return;
        const currentEx = active.exercises[active.currentExerciseIndex];
        if (!currentEx) return;
        const currentSet = currentEx.sets[active.currentSetIndex] || currentEx.sets[0];
        const label = currentSet.isWarmup ? `Warm-up ${currentSet.setNumber}` : `Set ${currentSet.setNumber}`;
        this.showToast(`Ready: ${currentEx.name.toUpperCase()} • ${label} (${currentSet.weight} KG)`);
    }

    stopRestTimer() {
        if (this.timerInterval) {
            clearInterval(this.timerInterval);
            this.timerInterval = null;
        }
        this.timerRunning = false;
        this.keepScreenAwake(false);
        const toggleBtn = document.getElementById('btn-modal-timer-toggle');
        if (toggleBtn) toggleBtn.textContent = 'START';
    }

    addTimerSeconds(sec) {
        const before = this.timerRemaining;
        this.timerRemaining = Math.max(1, this.timerRemaining + sec);
        this.timerTotal = Math.max(this.timerTotal || 0, this.timerRemaining);
        this.updateTimerDisplay();
        if (this.timerRunning) this.warnIfRestEnding(before);
    }

    formatClock(totalSec) {
        const t = Math.max(0, Math.round(totalSec));
        return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    }

    updateTimerDisplay() {
        const displayEl = document.getElementById('modal-rest-timer-display');
        if (displayEl) displayEl.textContent = this.formatClock(this.timerRemaining);
        const fill = document.getElementById('rest-bar-fill');
        if (fill) {
            const total = this.timerTotal || this.timerRemaining || 1;
            fill.style.width = `${Math.max(0, Math.min(100, (this.timerRemaining / total) * 100))}%`;
        }
    }

    setRestBar(visible) {
        this.restBarActive = visible;
        const bar = document.getElementById('rest-bar');
        if (bar) bar.style.display = visible ? 'flex' : 'none';
        const btn = document.getElementById('btn-complete-set');
        if (btn) {
            btn.classList.toggle('fx-primary-outline', visible);
            if (visible) {
                btn.textContent = 'Skip rest';
            } else {
                const a = store.getActiveWorkout();
                const ex = a && a.exercises[a.currentExerciseIndex];
                btn.textContent = this.getLogButtonLabel(ex && ex.sets[a.currentSetIndex]);
            }
        }
    }

    // =========================================================================
    // WORKOUT FINISH / SUMMARY
    // =========================================================================

    openFinishSummaryModal() {
        const active = store.getActiveWorkout();
        if (!active) return;

        const volume = store.calculateWorkoutVolume(active);
        document.getElementById('summary-total-volume').textContent = `${volume.toLocaleString()} KG`;

        const notesContainer = document.getElementById('summary-progression-notes');
        notesContainer.innerHTML = '';

        active.exercises.forEach(ex => {
            const exDef = store.getExercise(ex.exerciseId) || DEFAULT_EXERCISES[ex.exerciseId];
            const workingSets = ex.sets.filter(s => !s.isWarmup);
            const success = workingSets.every(s => s.completed && s.actualReps >= s.targetReps);
            const inc = getIncrement(exDef);

            const card = document.createElement('div');
            card.style.background = 'var(--bg-input)';
            card.style.padding = '10px 14px';
            card.style.borderRadius = '8px';
            card.style.marginBottom = '8px';

            if (store.getStartMode(exDef) === 'last') {
                const done = workingSets.filter(st => st.completed).map(st => `${st.weight}×${st.actualReps}`).join(', ');
                card.innerHTML = `
                    <div style="font-weight: 800; color: var(--text-white);">${escapeHtml(ex.name)}</div>
                    <div style="font-size: calc(14px * var(--ts, 1)); font-weight: 700; color: var(--accent-blue);">
                        ↺ Next time starts from today: ${escapeHtml(done || 'no sets logged')}
                    </div>
                `;
            } else if (success) {
                const nextW = Number(((Number(ex.weight) || exDef.currentWeight) + inc).toFixed(2));
                const nextText = inc > 0 ? `Suggested next weight: ${nextW} KG (+${inc} KG)` : `Next time: ${nextW} KG`;
                card.innerHTML = `
                    <div style="font-weight: 800; color: var(--text-white);">${escapeHtml(ex.name)}</div>
                    <div style="font-size: calc(14px * var(--ts, 1)); font-weight: 700; color: var(--accent-green);">
                        ✓ All sets complete! ${nextText}
                    </div>
                `;
            } else {
                card.innerHTML = `
                    <div style="font-weight: 800; color: var(--text-white);">${escapeHtml(ex.name)}</div>
                    <div style="font-size: calc(14px * var(--ts, 1)); font-weight: 700; color: var(--accent-amber);">
                        ⚠️ Target reps missed. Repeat ${ex.weight} KG next session.
                    </div>
                `;
            }
            notesContainer.appendChild(card);
        });

        this.openModal('modal-finish-summary');
    }

    // End at any point: save what was logged, or throw the whole workout away
    openEndWorkoutModal() {
        const active = store.getActiveWorkout();
        if (!active) return;
        const working = active.exercises.flatMap(ex => ex.sets.filter(s => !s.isWarmup));
        const done = working.filter(s => s.completed).length;
        const summary = document.getElementById('end-workout-summary');
        if (done === 0) {
            summary.textContent = 'You have not logged any working sets, so there is nothing to save.';
        } else if (done === working.length) {
            summary.textContent = `You logged all ${done} sets.`;
        } else {
            summary.textContent = `You logged ${done} of ${working.length} sets. Saving keeps those and leaves out the rest.`;
        }
        document.getElementById('btn-end-save').style.display = done === 0 ? 'none' : '';
        this.openModal('modal-end-workout');
    }

    discardWorkout() {
        this.stopRestTimer();
        this.setRestBar(false);
        store.clearActiveWorkout();
        this.closeModal('modal-end-workout');
        this.renderView('home');
        this.showToast('Workout discarded');
    }

    confirmFinishWorkout() {
        this.closeModal('modal-end-workout');
        this.stopRestTimer();
        this.setRestBar(false);
        this.homeRoutineId = null;
        store.finishActiveWorkout();
        this.closeModal('modal-finish-summary');
        this.renderView('home');
    }

    // =========================================================================
    // 3. PROGRESS VIEW LOGIC & HORIZONTAL SWIPE NAVIGATION
    // =========================================================================

    bindProgressSwipeGestures() {
        const swipeArea = document.getElementById('progress-swipe-area');
        if (!swipeArea) return;

        let startX = 0;
        let startY = 0;
        let tracking = false;

        const onStart = (x, y) => {
            startX = x;
            startY = y;
            tracking = true;
        };

        const onEnd = (x, y) => {
            if (!tracking) return;
            tracking = false;
            const dx = x - startX;
            const dy = y - startY;

            // Require clear horizontal intent so vertical scrolling is unaffected
            if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.25) {
                if (dx < 0) {
                    this.stepProgressExercise(1);  // Swipe left -> next exercise
                } else {
                    this.stepProgressExercise(-1); // Swipe right -> previous exercise
                }
            }
        };

        // Touch events (mobile)
        swipeArea.addEventListener('touchstart', (e) => {
            if (e.touches.length === 1) {
                onStart(e.touches[0].clientX, e.touches[0].clientY);
            }
        }, { passive: true });

        swipeArea.addEventListener('touchend', (e) => {
            if (e.changedTouches.length === 1) {
                onEnd(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
            }
        }, { passive: true });

        // Mouse drag support (desktop / emulator testing)
        swipeArea.addEventListener('mousedown', (e) => {
            if (e.button === 0) onStart(e.clientX, e.clientY);
        });
        swipeArea.addEventListener('mouseup', (e) => {
            onEnd(e.clientX, e.clientY);
        });
    }

    stepProgressExercise(direction) {
        const PROGRESS_EXERCISES = getProgressExerciseIds();
        const currentIdx = PROGRESS_EXERCISES.indexOf(this.selectedProgressExercise);
        const safeIdx = currentIdx >= 0 ? currentIdx : 0;
        const nextIdx = (safeIdx + direction + PROGRESS_EXERCISES.length) % PROGRESS_EXERCISES.length;
        this.selectedProgressExercise = PROGRESS_EXERCISES[nextIdx];
        playClickFeedback();
        this.renderProgressView(direction > 0 ? 'slide-from-right' : 'slide-from-left');
    }

    renderProgressView(slideAnimClass = '') {
        const PROGRESS_EXERCISES = getProgressExerciseIds();
        if (!PROGRESS_EXERCISES.includes(this.selectedProgressExercise)) {
            this.selectedProgressExercise = PROGRESS_EXERCISES[0];
        }

        // Render Exercise selector chips (Power Clean removed)
        const chipsContainer = document.getElementById('progress-exercise-chips');
        chipsContainer.innerHTML = '';

        const exercises = store.getExercises();
        let activeBtn = null;
        PROGRESS_EXERCISES.forEach(id => {
            const ex = exercises[id] || DEFAULT_EXERCISES[id];
            if (!ex) return;
            const btn = document.createElement('button');
            const isActive = ex.id === this.selectedProgressExercise;
            btn.className = `btn-chip ${isActive ? 'active' : ''}`;
            btn.textContent = ex.name;
            btn.addEventListener('click', () => {
                playClickFeedback();
                this.selectedProgressExercise = ex.id;
                this.renderProgressView();
            });
            chipsContainer.appendChild(btn);
            if (isActive) activeBtn = btn;
        });

        if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
            try {
                activeBtn.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
            } catch (_) {}
        }

        // Apply subtle horizontal slide feedback on swipe
        const swipeArea = document.getElementById('progress-swipe-area');
        if (swipeArea && slideAnimClass) {
            swipeArea.classList.remove('slide-from-right', 'slide-from-left');
            void swipeArea.offsetWidth; // trigger reflow
            swipeArea.classList.add(slideAnimClass);
        }

        // Get Stats for upper section summary
        const stats = store.getExerciseStats(this.selectedProgressExercise);
        document.getElementById('progress-ex-name').textContent = `${stats.name.toUpperCase()} PROGRESS`;
        const exDef = store.getExercise(this.selectedProgressExercise) || DEFAULT_EXERCISES[this.selectedProgressExercise];
        document.getElementById('progress-ex-increment').textContent = `+${getIncrement(exDef)} KG / SESSION`;

        document.getElementById('progress-curr-weight').textContent = `${stats.currentWeight} KG`;
        document.getElementById('progress-start-weight').textContent = `${stats.startingWeight} KG`;
        document.getElementById('progress-max-weight').textContent = `${stats.highestWeight} KG`;
        document.getElementById('progress-total-gain').textContent = `+${stats.totalIncrease} KG`;

        // Render simple chronological session list (replaces graphs)
        this.renderProgressHistoryList(stats);
    }

    renderProgressHistoryList(stats) {
        const container = document.getElementById('progress-exercise-history-list');
        const countEl = document.getElementById('progress-list-count');
        const history = [...stats.history].reverse(); // Most recent first

        if (countEl) {
            countEl.textContent = `${history.length} Session${history.length === 1 ? '' : 's'}`;
        }

        if (!history || history.length === 0) {
            container.innerHTML = `
                <div class="empty-state" style="padding: 24px 12px;">
                    <div class="empty-state-icon" style="font-size: calc(36px * var(--ts, 1)); margin-bottom: 8px;">📋</div>
                    <div class="empty-state-text" style="font-size: calc(15px * var(--ts, 1));">No recorded sessions for ${escapeHtml(stats.name)} yet. Complete a workout to log history.</div>
                </div>
            `;
            return;
        }

        container.innerHTML = '';
        history.forEach(item => {
            const dateObj = new Date(item.date);
            const dateStr = dateObj.toLocaleDateString(undefined, {
                weekday: 'short', month: 'short', day: 'numeric', year: 'numeric'
            });

            const repsStr = item.sets.map(s => s.actualReps).join(', ');
            const totalReps = item.sets.reduce((sum, s) => sum + (Number(s.actualReps) || 0), 0);
            const volume = item.sets.reduce((sum, s) => sum + ((Number(s.weight) || 0) * (Number(s.actualReps) || 0)), 0);

            const row = document.createElement('div');
            row.className = 'progress-log-item';
            row.innerHTML = `
                <div class="progress-log-header">
                    <span class="progress-log-date">${dateStr}</span>
                    <span class="progress-log-weight">${item.weight} KG</span>
                </div>
                <div class="progress-log-details">
                    <span class="progress-log-reps">${item.sets.length} sets: [${repsStr}] reps</span>
                    <span class="progress-log-badge ${item.success ? 'success' : 'missed'}">
                        ${item.success ? '✓ PASSED' : '⚠️ MISSED'}
                    </span>
                </div>
                <div class="progress-log-volume">Lifted: ${volume.toLocaleString()} KG (${totalReps} total reps)</div>
            `;
            container.appendChild(row);
        });
    }

    // =========================================================================
    // 4. BODY WEIGHT, FAT & MEASUREMENTS VIEW LOGIC (CURVED SCALE DIAL)
    // =========================================================================

    bindBodyEvents() {
        const canvas = document.getElementById('body-scale-canvas');
        if (canvas) {
            this.bodyDial = new CurvedScaleDial(canvas, {
                onChange: (canonicalVal) => {
                    this.handleBodyDialChange(canonicalVal);
                },
                onTap: () => {
                    this.cycleActiveBodyUnit();
                },
                onLockChange: (locked) => {
                    this.updateBodyDialLockUI(locked);
                }
            });
        }

        const btnDialLock = document.getElementById('btn-body-dial-lock');
        if (btnDialLock) {
            btnDialLock.addEventListener('click', () => {
                playClickFeedback();
                if (this.bodyDial) this.bodyDial.toggleLock();
            });
        }
        this.updateBodyDialLockUI(true);

        const btnPrevDay = document.getElementById('btn-body-prev-day');
        if (btnPrevDay) {
            btnPrevDay.addEventListener('click', () => {
                playClickFeedback();
                this.shiftBodyDate(-1);
            });
        }

        const btnNextDay = document.getElementById('btn-body-next-day');
        if (btnNextDay) {
            btnNextDay.addEventListener('click', () => {
                playClickFeedback();
                this.shiftBodyDate(1);
            });
        }

        const btnToday = document.getElementById('btn-body-today');
        if (btnToday) {
            btnToday.addEventListener('click', () => {
                playClickFeedback();
                this.setBodyDate(getLocalDateKey());
            });
        }

        const readoutClick = document.getElementById('body-readout-click');
        if (readoutClick) {
            readoutClick.addEventListener('click', () => {
                this.cycleActiveBodyUnit();
            });
        }

        const btnMinus = document.getElementById('btn-body-nudge-minus');
        if (btnMinus) {
            btnMinus.addEventListener('click', () => {
                playClickFeedback();
                if (this.bodyDial) this.bodyDial.nudge(-0.1);
            });
        }

        const btnPlus = document.getElementById('btn-body-nudge-plus');
        if (btnPlus) {
            btnPlus.addEventListener('click', () => {
                playClickFeedback();
                if (this.bodyDial) this.bodyDial.nudge(0.1);
            });
        }

        const btnSave = document.getElementById('btn-save-body-entry');
        if (btnSave) {
            btnSave.addEventListener('click', () => {
                playClickFeedback();
                this.saveCurrentBodyEntry();
            });
        }

        // Scale <-> graph: swipe, tap a dot, or the TRENDS button
        [['btn-body-dot-log', 'log'], ['btn-body-dot-trends', 'trends'], ['btn-jump-body-trends', 'trends']].forEach(([id, mode]) => {
            document.getElementById(id).addEventListener('click', () => {
                playClickFeedback();
                this.setBodyMode(mode);
            });
        });
        this.bindBodyPagerSwipe();

        // Inline & Fullscreen unit switchers inside Trends
        const btnTrendsUnit = document.getElementById('btn-body-trends-unit');
        if (btnTrendsUnit) {
            btnTrendsUnit.addEventListener('click', () => this.cycleActiveBodyUnit());
        }
        const btnFullUnit = document.getElementById('btn-full-chart-unit');
        if (btnFullUnit) {
            btnFullUnit.addEventListener('click', () => this.cycleActiveBodyUnit());
        }

        // Timeframe Filter Pills (inline + fullscreen)
        document.querySelectorAll('#body-timeframe-pills .body-tf-pill, #body-full-tf-pills .body-tf-pill').forEach(pill => {
            pill.addEventListener('click', () => {
                playClickFeedback();
                this.setBodyTimeframe(pill.dataset.tf || '1Y');
            });
        });

        // Timeline View Mode Toggle (FOCUS vs ALL COLS)
        const btnTlSingle = document.getElementById('btn-timeline-single');
        const btnTlTable = document.getElementById('btn-timeline-table');
        if (btnTlSingle) {
            btnTlSingle.addEventListener('click', () => {
                playClickFeedback();
                this.setBodyTimelineMode('single');
            });
        }
        if (btnTlTable) {
            btnTlTable.addEventListener('click', () => {
                playClickFeedback();
                this.setBodyTimelineMode('table');
            });
        }

        // Auto-Zoomed Trend Charts (inline & fullscreen)
        const trendCanvas = document.getElementById('body-trend-canvas');
        if (trendCanvas) {
            this.bodyChart = new BodyTrendChart(trendCanvas, {
                holdToScrub: true,
                onInspect: (pt) => this.updateChartInspector(pt, false)
            });
        }
        const fullCanvas = document.getElementById('body-trend-canvas-full');
        if (fullCanvas) {
            this.bodyFullChart = new BodyTrendChart(fullCanvas, {
                onInspect: (pt) => this.updateChartInspector(pt, true)
            });
        }

        // Fullscreen / Landscape Modal Controls
        const btnExpand = document.getElementById('btn-body-chart-expand');
        if (btnExpand) {
            btnExpand.addEventListener('click', () => {
                playClickFeedback();
                this.openBodyChartFullscreen();
            });
        }
        const btnFullClose = document.getElementById('btn-full-chart-close');
        if (btnFullClose) {
            btnFullClose.addEventListener('click', () => {
                playClickFeedback();
                this.closeBodyChartFullscreen();
            });
        }
        const btnFullRotate = document.getElementById('btn-full-chart-rotate');
        if (btnFullRotate) {
            btnFullRotate.addEventListener('click', () => {
                playClickFeedback();
                this.toggleBodyChartRotation();
            });
        }

        const handleViewportChange = () => {
            if (this.currentView === 'body' && this.bodyMode === 'trends' && this.bodyChart) {
                requestAnimationFrame(() => this.bodyChart && this.bodyChart.resize());
            }
            const fullModal = document.getElementById('modal-body-chart-full');
            if (fullModal && !fullModal.classList.contains('hidden')) {
                // If user physically rotated device to landscape, auto-disable software 90° rotation
                if (window.innerWidth > window.innerHeight && this.bodyChartRotated) {
                    this.applyBodyChartRotation(false);
                } else {
                    requestAnimationFrame(() => this.bodyFullChart && this.bodyFullChart.resize());
                }
            }
        };
        window.addEventListener('resize', handleViewportChange);
        window.addEventListener('orientationchange', handleViewportChange);
        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                const fullModal = document.getElementById('modal-body-chart-full');
                if (fullModal && !fullModal.classList.contains('hidden')) {
                    this.closeBodyChartFullscreen();
                }
            }
        });
    }

    // Slide to the scale ('log') or the graph ('trends')
    setBodyMode(mode) {
        const target = mode === 'trends' ? 'trends' : 'log';
        this.finishBodySlide();
        if (target === this.bodyMode) {
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }
        this.beginBodySlide();
        this.settleBodySlide(target);
    }

    // Show the current page's panel and dot (no animation)
    syncBodyPanels() {
        const isTrends = this.bodyMode === 'trends';
        document.getElementById('body-panel-log').classList.toggle('active', !isTrends);
        document.getElementById('body-panel-trends').classList.toggle('active', isTrends);
        this.setBodyDots(this.bodyMode);
    }

    setBodyDots(mode) {
        [['btn-body-dot-log', 'log'], ['btn-body-dot-trends', 'trends']].forEach(([id, m]) => {
            const dot = document.getElementById(id);
            dot.classList.toggle('active', m === mode);
            dot.setAttribute('aria-current', String(m === mode));
        });
    }

    // Lay both pages out side by side, ready to move
    beginBodySlide() {
        const pager = document.getElementById('body-pager');
        const incoming = document.getElementById(this.bodyMode === 'trends' ? 'body-panel-log' : 'body-panel-trends');
        this.bodySlide = { target: this.bodyMode, timer: null };
        // The incoming page lands at the top, so line it up with where we've scrolled to
        incoming.style.marginTop = `${Math.max(0, window.scrollY)}px`;
        pager.classList.add('moving');
        this.moveBodySlide(0);
        // The hidden page's canvas had no size until now
        if (this.bodyDial) this.bodyDial.resize();
        if (this.bodyChart) this.bodyChart.resize();
    }

    moveBodySlide(dx, mode = this.bodyMode) {
        const base = mode === 'trends' ? -100 : 0;
        document.getElementById('body-pager-track').style.transform = `translate3d(calc(${base}% + ${dx}px), 0, 0)`;
    }

    settleBodySlide(target) {
        const pager = document.getElementById('body-pager');
        this.bodySlide.target = target;
        this.setBodyDots(target);
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            this.finishBodySlide();
            return;
        }
        void pager.offsetWidth; // commit the start position so the transition runs
        pager.classList.add('settling');
        this.moveBodySlide(0, target);
        this.bodySlide.timer = setTimeout(() => this.finishBodySlide(), 280);
    }

    finishBodySlide() {
        if (!this.bodySlide) return;
        const { target, timer } = this.bodySlide;
        clearTimeout(timer);
        this.bodySlide = null;
        const changed = target !== this.bodyMode;
        this.bodyMode = target;
        document.getElementById('body-pager').classList.remove('moving', 'settling');
        document.getElementById('body-pager-track').style.transform = '';
        document.getElementById('body-panel-log').style.marginTop = '';
        document.getElementById('body-panel-trends').style.marginTop = '';
        this.syncBodyPanels();
        if (changed && this.currentView === 'body') window.scrollTo(0, 0);
    }

    bindBodyPagerSwipe() {
        const pager = document.getElementById('body-pager');
        let swipe = null;
        let suppressClickUntil = 0;

        // These use sideways drags themselves
        const ownsDrag = (target) => {
            if (target.id === 'body-scale-canvas') return this.bodyDial && !this.bodyDial.locked;
            const table = target.closest('.body-allcols-wrap');
            return Boolean(table && table.scrollWidth > table.clientWidth);
        };

        pager.addEventListener('pointerdown', (e) => {
            if (!e.isPrimary || e.button !== 0 || ownsDrag(e.target)) return;
            swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, lastT: e.timeStamp, velocity: 0, dx: 0, engaged: false };
        });

        window.addEventListener('pointermove', (e) => {
            if (!swipe || e.pointerId !== swipe.id) return;
            if (!swipe.engaged) {
                const dx = e.clientX - swipe.x;
                const dy = e.clientY - swipe.y;
                if (this.bodyChart && this.bodyChart.scrubbing) {
                    swipe = null;
                    return;
                }
                if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
                if (Math.abs(dx) < Math.abs(dy) * 1.2) {
                    swipe = null; // vertical: leave it to the page scroll
                    return;
                }
                this.finishBodySlide();
                this.beginBodySlide();
                swipe.engaged = true;
                swipe.x = e.clientX; // start from the finger, without a jump
            }
            const dt = Math.max(1, e.timeStamp - swipe.lastT);
            swipe.velocity = swipe.velocity * 0.4 + ((e.clientX - swipe.lastX) / dt) * 0.6;
            swipe.lastX = e.clientX;
            swipe.lastT = e.timeStamp;
            swipe.dx = e.clientX - swipe.x;
            // Nothing past either end: resist the drag
            const pastEnd = this.bodyMode === 'trends' ? swipe.dx < 0 : swipe.dx > 0;
            this.moveBodySlide(pastEnd ? swipe.dx * 0.2 : swipe.dx);
        });

        const end = (e) => {
            if (!swipe || e.pointerId !== swipe.id) return;
            const { engaged, dx, lastT } = swipe;
            const velocity = e.timeStamp - lastT > 80 ? 0 : swipe.velocity;
            swipe = null;
            if (!engaged || !this.bodySlide) return;
            suppressClickUntil = performance.now() + 350;
            const dir = this.bodyMode === 'trends' ? 1 : -1; // direction that leads to the other page
            const far = dx * dir > pager.clientWidth * 0.3;
            const flicked = velocity * dir > 0.3 && dx * dir > 0;
            const reversed = velocity * dir < -0.3;
            const other = this.bodyMode === 'trends' ? 'log' : 'trends';
            const go = e.type === 'pointerup' && (flicked || (far && !reversed));
            this.settleBodySlide(go ? other : this.bodyMode);
        };
        window.addEventListener('pointerup', end);
        window.addEventListener('pointercancel', end);

        // Letting go of a swipe over a button or row must not press it
        pager.addEventListener('click', (e) => {
            if (performance.now() < suppressClickUntil) {
                e.preventDefault();
                e.stopPropagation();
            }
        }, true);
    }

    setBodyTimeframe(tf) {
        this.bodyTimeframe = tf || '1Y';
        document.querySelectorAll('.body-tf-pill').forEach(pill => {
            pill.classList.toggle('active', pill.dataset.tf === this.bodyTimeframe);
        });
        const unit = this.getActiveBodyUnit(this.selectedBodyMetric);
        this.updateBodyCharts(this._lastBodySeries, this._lastBodyInsights, unit);
    }

    setBodyTimelineMode(mode) {
        this.bodyTimelineMode = mode === 'table' ? 'table' : 'single';
        const btnSingle = document.getElementById('btn-timeline-single');
        const btnTable = document.getElementById('btn-timeline-table');
        if (btnSingle) btnSingle.classList.toggle('active', this.bodyTimelineMode === 'single');
        if (btnTable) btnTable.classList.toggle('active', this.bodyTimelineMode === 'table');

        const unit = this.getActiveBodyUnit(this.selectedBodyMetric);
        this.renderBodyTimeline(this._lastBodySeries, store.getBodyEntries(), unit);
    }

    updateChartInspector(point, isFull = false) {
        const unit = this.getActiveBodyUnit(this.selectedBodyMetric);
        if (!point) {
            if (isFull) {
                const el = document.getElementById('body-full-chart-inspector');
                if (el) el.textContent = 'No points in timeframe';
            } else {
                const dEl = document.getElementById('body-insp-date');
                const vEl = document.getElementById('body-insp-val');
                const deltaEl = document.getElementById('body-insp-delta');
                if (dEl) dEl.textContent = '--';
                if (vEl) vEl.textContent = '--';
                if (deltaEl) {
                    deltaEl.textContent = '--';
                    deltaEl.className = 'body-insp-delta';
                }
            }
            return;
        }

        const dateLabel = formatShortDate(point.date, true);
        const valLabel = formatBodyValue(point.value, this.selectedBodyMetric, unit);
        const hasDelta = point.delta !== null && point.delta !== undefined;
        const deltaStr = hasDelta
            ? `${formatBodyDelta(point.delta, this.selectedBodyMetric, unit)} (${formatElapsedGap(point.daysSincePrev)})`
            : 'First recorded';
        const tone = hasDelta ? classifyDeltaTone(point.delta, this.selectedBodyMetric) : 'flat';

        if (isFull) {
            const el = document.getElementById('body-full-chart-inspector');
            if (el) {
                el.innerHTML = `<span>${dateLabel}</span> &bull; <strong>${valLabel}</strong> &bull; <span class="tone-${tone}">${deltaStr}</span>`;
            }
        } else {
            const dEl = document.getElementById('body-insp-date');
            const vEl = document.getElementById('body-insp-val');
            const deltaEl = document.getElementById('body-insp-delta');
            if (dEl) dEl.textContent = dateLabel;
            if (vEl) vEl.textContent = valLabel;
            if (deltaEl) {
                deltaEl.textContent = deltaStr;
                deltaEl.className = `body-insp-delta tone-${tone}`;
            }
        }
    }

    applyBodyChartRotation(rotated) {
        this.bodyChartRotated = Boolean(rotated);
        const stage = document.getElementById('body-chart-full-stage');
        const btnRotate = document.getElementById('btn-full-chart-rotate');
        if (stage) {
            stage.classList.toggle('rotated-90', this.bodyChartRotated);
        }
        if (btnRotate) {
            btnRotate.classList.toggle('active', this.bodyChartRotated);
            btnRotate.textContent = this.bodyChartRotated ? '↻ UPRIGHT' : '↻ ROTATE 90°';
        }
        if (this.bodyFullChart) {
            this.bodyFullChart.setRotated(this.bodyChartRotated);
            requestAnimationFrame(() => {
                if (this.bodyFullChart) this.bodyFullChart.resize();
            });
        }
    }

    toggleBodyChartRotation() {
        this.applyBodyChartRotation(!this.bodyChartRotated);
    }

    openBodyChartFullscreen() {
        const modal = document.getElementById('modal-body-chart-full');
        if (!modal) return;
        modal.classList.remove('hidden');

        // Auto-rotate 90° when tapped on a portrait phone so "LANDSCAPE" works in 1 tap
        const isPortraitPhone = window.innerHeight > window.innerWidth && window.innerWidth <= 768;
        this.applyBodyChartRotation(isPortraitPhone);

        const unit = this.getActiveBodyUnit(this.selectedBodyMetric);
        this.updateBodyCharts(this._lastBodySeries, this._lastBodyInsights, unit);
    }

    closeBodyChartFullscreen() {
        const modal = document.getElementById('modal-body-chart-full');
        if (modal) modal.classList.add('hidden');
        this.applyBodyChartRotation(false);
    }

    updateBodyCharts(fullSeries, insights, unit) {
        const filtered = filterSeriesByTimeframe(fullSeries || [], this.bodyTimeframe);
        const signal = insights ? insights.signal : 'steady';

        if (this.bodyChart) {
            this.bodyChart.setData({
                series: filtered,
                metricKey: this.selectedBodyMetric,
                unit,
                signal
            });
            requestAnimationFrame(() => {
                if (this.bodyChart) this.bodyChart.resize();
            });
        }

        const fullModal = document.getElementById('modal-body-chart-full');
        if (this.bodyFullChart && fullModal && !fullModal.classList.contains('hidden')) {
            this.bodyFullChart.setData({
                series: filtered,
                metricKey: this.selectedBodyMetric,
                unit,
                signal
            });
            requestAnimationFrame(() => {
                if (this.bodyFullChart) this.bodyFullChart.resize();
            });
        }
    }

    getActiveBodyUnit(metricKey = this.selectedBodyMetric) {
        const meta = BODY_METRICS[metricKey] || BODY_METRICS.weight;
        const settings = store.getSettings();
        if (meta.unitGroup === 'weight') {
            return settings.bodyWeightUnit || 'kg';
        }
        if (meta.unitGroup === 'length') {
            return settings.bodyMeasureUnit || 'in';
        }
        return 'pct';
    }

    getBodyMetricCanonicalValue(metricKey) {
        const meta = BODY_METRICS[metricKey] || BODY_METRICS.weight;
        if (this.bodyDraftValues[metricKey] !== undefined) {
            return { value: this.bodyDraftValues[metricKey], source: 'draft' };
        }
        const entry = store.getBodyEntryByDate(this.selectedBodyDate);
        if (entry && entry[meta.field] !== null && entry[meta.field] !== undefined) {
            return { value: Number(entry[meta.field]), source: 'logged' };
        }
        const latest = store.getLatestBodyValue(meta.field);
        if (latest) {
            return { value: latest.value, source: 'estimated' };
        }
        return { value: meta.defaultMetric, source: 'default' };
    }

    setBodyDate(dateKey) {
        const todayKey = getLocalDateKey();
        this.selectedBodyDate = dateKey > todayKey ? todayKey : dateKey;
        this.bodyDraftValues = {};
        this.bodyDirtyMetrics.clear();
        this.renderBodyView();
    }

    shiftBodyDate(daysDelta) {
        const parts = this.selectedBodyDate.split('-').map(Number);
        const dt = new Date(parts[0], parts[1] - 1, parts[2]);
        dt.setDate(dt.getDate() + daysDelta);
        const nextKey = getLocalDateKey(dt);
        const todayKey = getLocalDateKey();
        if (nextKey > todayKey) return;
        this.setBodyDate(nextKey);
    }

    setBodyUnit(unit) {
        const meta = BODY_METRICS[this.selectedBodyMetric];
        if (!meta || meta.unitGroup === 'percent') return;

        playClickFeedback();
        if (meta.unitGroup === 'weight') {
            store.updateSettings({ bodyWeightUnit: unit });
        } else if (meta.unitGroup === 'length') {
            store.updateSettings({ bodyMeasureUnit: unit });
        }

        const label = getUnitLabel(this.selectedBodyMetric, unit).toUpperCase();
        this.showToast(`${meta.label} unit: ${label}`);
        this.renderBodyView();
    }

    cycleActiveBodyUnit() {
        const meta = BODY_METRICS[this.selectedBodyMetric];
        if (!meta) return;
        if (meta.unitGroup === 'percent') {
            playClickFeedback();
            this.showToast('Body Fat is measured in %');
            return;
        }
        const curr = this.getActiveBodyUnit(this.selectedBodyMetric);
        const next = getNextUnit(this.selectedBodyMetric, curr);
        this.setBodyUnit(next);
    }

    updateBodyDialLockUI(locked) {
        const btn = document.getElementById('btn-body-dial-lock');
        const wrap = document.querySelector('.body-scale-dial-wrap');
        const hint = document.getElementById('body-scale-hint');
        if (btn) {
            btn.textContent = locked ? '🔒 LOCKED' : '🔓 UNLOCKED';
            btn.classList.toggle('unlocked', !locked);
            btn.setAttribute('aria-pressed', locked ? 'false' : 'true');
            btn.setAttribute('aria-label', locked ? 'Dial locked. Tap to unlock' : 'Dial unlocked. Tap to lock');
        }
        if (wrap) wrap.classList.toggle('locked', locked);
        if (hint) {
            hint.textContent = locked ? 'Tap 🔒 to unlock the scale' : (this.bodyScaleHintText || 'Swipe scale left/right');
        }
    }

    handleBodyDialChange(canonicalVal) {
        this.bodyDraftValues[this.selectedBodyMetric] = canonicalVal;
        this.bodyDirtyMetrics.add(this.selectedBodyMetric);

        const unit = this.getActiveBodyUnit(this.selectedBodyMetric);
        const readoutEl = document.getElementById('body-readout-val');
        const statusEl = document.getElementById('body-readout-status');
        if (readoutEl) {
            readoutEl.textContent = formatBodyValue(canonicalVal, this.selectedBodyMetric, unit);
        }
        if (statusEl) {
            statusEl.textContent = 'unsaved • tap Save below';
            statusEl.className = 'body-readout-status unsaved';
        }

        // Keep active metric tab value live as user swipes
        const activeTabVal = document.querySelector(`.body-metric-tab[data-metric="${this.selectedBodyMetric}"] .body-metric-tab-val`);
        if (activeTabVal) {
            activeTabVal.textContent = formatBodyValue(canonicalVal, this.selectedBodyMetric, unit);
        }
    }

    saveCurrentBodyEntry() {
        const metricsToSave = new Set(this.bodyDirtyMetrics);
        metricsToSave.add(this.selectedBodyMetric);

        const payload = {};
        metricsToSave.forEach(mKey => {
            const meta = BODY_METRICS[mKey];
            if (!meta) return;
            const { value } = this.getBodyMetricCanonicalValue(mKey);
            payload[meta.field] = value;
        });

        store.saveBodyEntry(this.selectedBodyDate, payload);
        const activeMeta = BODY_METRICS[this.selectedBodyMetric];
        const savedVal = payload[activeMeta.field];
        const unit = this.getActiveBodyUnit(this.selectedBodyMetric);

        this.bodyDraftValues = {};
        this.bodyDirtyMetrics.clear();
        if (this.bodyDial) this.bodyDial.setLocked(true);

        if (metricsToSave.size > 1) {
            this.showToast(`Saved ${metricsToSave.size} body measurements`);
        } else {
            this.showToast(`Saved ${activeMeta.label}: ${formatBodyValue(savedVal, this.selectedBodyMetric, unit)}`);
        }

        this.renderBodyView();
    }

    renderBodyView() {
        const meta = BODY_METRICS[this.selectedBodyMetric] || BODY_METRICS.weight;
        const unit = this.getActiveBodyUnit(this.selectedBodyMetric);
        const { value: canonicalVal, source } = this.getBodyMetricCanonicalValue(this.selectedBodyMetric);

        // 0. Show the current page (leave it alone mid-swipe)
        if (!this.bodySlide) this.syncBodyPanels();

        // 1. Render Date Bar
        const parts = this.selectedBodyDate.split('-').map(Number);
        const dt = new Date(parts[0], parts[1] - 1, parts[2]);
        const todayKey = getLocalDateKey();
        const isToday = this.selectedBodyDate === todayKey;

        const weekdayEl = document.getElementById('body-date-weekday');
        const fullDateEl = document.getElementById('body-date-full');
        const btnNextDay = document.getElementById('btn-body-next-day');
        if (weekdayEl) {
            weekdayEl.textContent = isToday
                ? 'Today'
                : dt.toLocaleDateString(undefined, { weekday: 'long' });
        }
        if (fullDateEl) {
            fullDateEl.textContent = dt.toLocaleDateString(undefined, {
                day: 'numeric', month: 'short', year: 'numeric'
            });
        }
        if (btnNextDay) {
            btnNextDay.disabled = isToday;
            btnNextDay.style.opacity = isToday ? '0.35' : '1';
        }

        // 2. Render 5 Metric Selector Tabs (Weight, Body Fat, Chest, Waist, Hips)
        const tabsContainer = document.getElementById('body-metric-tabs');
        if (tabsContainer) {
            tabsContainer.innerHTML = '';
            BODY_METRIC_ORDER.forEach(mKey => {
                const m = BODY_METRICS[mKey];
                const mUnit = this.getActiveBodyUnit(mKey);
                const mState = this.getBodyMetricCanonicalValue(mKey);
                const hasLogged = mState.source === 'logged' || mState.source === 'draft';
                const hasAnyData = mState.source !== 'default';
                const displayText = hasAnyData ? formatBodyValue(mState.value, mKey, mUnit) : '--';

                const btn = document.createElement('button');
                btn.className = `body-metric-tab ${mKey === this.selectedBodyMetric ? 'active' : ''} ${hasLogged ? 'has-value' : ''}`;
                btn.setAttribute('data-metric', mKey);
                btn.innerHTML = `
                    <span class="body-metric-tab-label">${m.shortLabel}</span>
                    <span class="body-metric-tab-val">${displayText}</span>
                `;
                btn.addEventListener('click', () => {
                    playClickFeedback();
                    this.selectedBodyMetric = mKey;
                    this.renderBodyView();
                });
                tabsContainer.appendChild(btn);
            });
        }

        // 3. Render Giant Readout & Status
        const headingEl = document.getElementById('body-metric-heading');
        const readoutEl = document.getElementById('body-readout-val');
        const statusEl = document.getElementById('body-readout-status');
        if (headingEl) headingEl.textContent = meta.label.toUpperCase();
        if (readoutEl) readoutEl.textContent = formatBodyValue(canonicalVal, this.selectedBodyMetric, unit);
        if (statusEl) {
            if (source === 'draft') {
                statusEl.textContent = 'unsaved • tap Save below';
                statusEl.className = 'body-readout-status unsaved';
            } else if (source === 'logged') {
                statusEl.textContent = 'logged';
                statusEl.className = 'body-readout-status logged';
            } else {
                statusEl.textContent = 'estimated';
                statusEl.className = 'body-readout-status';
            }
        }

        // 4. Render Unit Switcher Pills
        const pillsEl = document.getElementById('body-unit-pills');
        const hintEl = document.getElementById('body-scale-hint');
        if (pillsEl) {
            pillsEl.innerHTML = '';
            let options = [];
            if (meta.unitGroup === 'weight') {
                options = [
                    { id: 'lbs', label: 'LBS' },
                    { id: 'st_lb', label: 'ST LB' },
                    { id: 'kg', label: 'KG' }
                ];
                this.bodyScaleHintText = 'Swipe scale left/right • Tap scale for lbs / st lb / kg';
            } else if (meta.unitGroup === 'length') {
                options = [
                    { id: 'in', label: 'INCHES' },
                    { id: 'cm', label: 'CM' }
                ];
                this.bodyScaleHintText = 'Swipe scale left/right • Tap scale for in / cm';
            } else {
                options = [{ id: 'pct', label: 'BODY FAT %' }];
                this.bodyScaleHintText = 'Swipe scale left/right to set body fat %';
            }

            if (hintEl) this.updateBodyDialLockUI(this.bodyDial ? this.bodyDial.locked : true);

            options.forEach(opt => {
                const pill = document.createElement('button');
                pill.className = `body-unit-pill ${opt.id === unit ? 'active' : ''}`;
                pill.textContent = opt.label;
                if (meta.unitGroup !== 'percent') {
                    pill.addEventListener('click', () => this.setBodyUnit(opt.id));
                }
                pillsEl.appendChild(pill);
            });
        }

        // 5. Update Save Button Label
        const btnSave = document.getElementById('btn-save-body-entry');
        if (btnSave) {
            const dirtyCount = this.bodyDirtyMetrics.size;
            btnSave.textContent = dirtyCount > 1
                ? `✓ SAVE ${dirtyCount} MEASUREMENTS`
                : `✓ SAVE ${meta.label.toUpperCase()}`;
        }

        // 6. Configure & Resize Curved Analog Scale Dial (only resize when the scale is showing)
        if (this.bodyDial) {
            this.bodyDial.configure({
                metricKey: this.selectedBodyMetric,
                unit,
                canonicalValue: canonicalVal
            });
            if (this.bodyMode === 'log') {
                requestAnimationFrame(() => {
                    if (this.bodyDial) this.bodyDial.resize();
                });
            }
        }

        // 7. Compute Full Series & Early-Warning Trend Insights
        const allEntries = store.getBodyEntries();
        const fullSeries = buildFullMetricSeries(allEntries, this.selectedBodyMetric);
        const insights = computeTrendInsights(fullSeries, this.selectedBodyMetric, unit);
        const stats = store.getBodyMetricStats(meta.field);
        this._lastBodySeries = fullSeries;
        this._lastBodyInsights = insights;

        // 7a. Populate Compact Current Status Card on LOG & DIAL screen
        const logSignalBadge = document.getElementById('body-log-signal-badge');
        const logSignalText = document.getElementById('body-log-signal-text');
        const statLatest = document.getElementById('body-stat-latest');
        const qdPrev = document.getElementById('body-qd-prev');
        const qdQuarter = document.getElementById('body-qd-quarter');
        const statChange = document.getElementById('body-stat-change');

        if (logSignalBadge) {
            logSignalBadge.className = `body-signal-pill ${insights.signal}`;
            logSignalBadge.textContent = insights.signalBadge;
        }
        if (logSignalText) logSignalText.textContent = insights.signalTitle;
        if (statLatest) {
            statLatest.textContent = stats.latest !== null
                ? formatBodyValue(stats.latest, this.selectedBodyMetric, unit)
                : '--';
        }
        if (qdPrev) {
            qdPrev.textContent = insights.vsPrev ? insights.vsPrev.formattedDelta : '--';
            qdPrev.className = `body-qd-val ${insights.vsPrev ? `tone-${insights.vsPrev.tone}` : ''}`;
        }
        if (qdQuarter) {
            qdQuarter.textContent = insights.vsQuarter ? insights.vsQuarter.formattedDelta : '--';
            qdQuarter.className = `body-qd-val ${insights.vsQuarter ? `tone-${insights.vsQuarter.tone}` : ''}`;
        }
        if (statChange) {
            const allTimeTone = stats.change !== null ? classifyDeltaTone(stats.change, this.selectedBodyMetric) : 'flat';
            statChange.textContent = formatBodyDelta(stats.change, this.selectedBodyMetric, unit);
            statChange.className = `body-qd-val tone-${allTimeTone}`;
        }

        // 7b. Populate Dedicated TRENDS & HISTORY Screen
        const trendSignalCard = document.getElementById('body-trend-signal-card');
        const trendSignalBadge = document.getElementById('body-trend-signal-badge');
        const trendSignalTitle = document.getElementById('body-trend-signal-title');
        const trendSignalDetail = document.getElementById('body-trend-signal-detail');
        const btnTrendsUnit = document.getElementById('btn-body-trends-unit');
        const btnFullUnit = document.getElementById('btn-full-chart-unit');

        if (trendSignalCard) trendSignalCard.className = `body-signal-card ${insights.signal}`;
        if (trendSignalBadge) {
            trendSignalBadge.className = `body-signal-pill ${insights.signal}`;
            trendSignalBadge.textContent = insights.signalBadge;
        }
        if (trendSignalTitle) trendSignalTitle.textContent = insights.signalTitle;
        if (trendSignalDetail) trendSignalDetail.textContent = insights.signalDetail;

        const unitBtnText = meta.unitGroup === 'percent'
            ? '%'
            : `${getUnitLabel(this.selectedBodyMetric, unit).toUpperCase()} ⇄`;
        if (btnTrendsUnit) {
            btnTrendsUnit.textContent = unitBtnText;
            btnTrendsUnit.disabled = meta.unitGroup === 'percent';
        }
        if (btnFullUnit) {
            btnFullUnit.textContent = unitBtnText;
            btnFullUnit.disabled = meta.unitGroup === 'percent';
        }

        // Period Comparison Tiles (vs Last, 1 Month, 3 Months, 1 Year)
        const setPeriodTile = (valId, subId, comp) => {
            const valEl = document.getElementById(valId);
            const subEl = document.getElementById(subId);
            if (!valEl) return;
            if (!comp) {
                valEl.textContent = '--';
                valEl.className = 'body-period-val tone-flat';
                if (subEl) subEl.textContent = 'No match';
                return;
            }
            valEl.textContent = comp.formattedDelta;
            valEl.className = `body-period-val tone-${comp.tone}`;
            if (subEl) subEl.textContent = `vs ${formatShortDate(comp.refDate, true)}`;
        };

        setPeriodTile('body-comp-prev', 'body-comp-prev-sub', insights.vsPrev);
        setPeriodTile('body-comp-month', 'body-comp-month-sub', insights.vsMonth);
        setPeriodTile('body-comp-quarter', 'body-comp-quarter-sub', insights.vsQuarter);
        setPeriodTile('body-comp-year', 'body-comp-year-sub', insights.vsYear);

        // Chart & Timeline Titles
        const chartTitle = document.getElementById('body-chart-title');
        const fullChartTitle = document.getElementById('body-full-chart-title');
        const timelineTitle = document.getElementById('body-timeline-title');
        if (chartTitle) chartTitle.textContent = `${meta.label.toUpperCase()} TREND`;
        if (fullChartTitle) fullChartTitle.textContent = `${meta.label.toUpperCase()} TREND`;
        if (timelineTitle) timelineTitle.textContent = `${meta.label.toUpperCase()} TIMELINE`;

        // Update legend wording for neutral Chest metric vs lower-is-better metrics
        const legendEl = document.querySelector('.body-chart-legend');
        if (legendEl) {
            if (isLowerPositive(this.selectedBodyMetric)) {
                legendEl.innerHTML = `
                    <span><i class="legend-dot positive"></i> Down (Good)</span>
                    <span><i class="legend-dot negative"></i> Up (Watch)</span>
                    <span><i class="legend-dash"></i> Trendline</span>
                `;
            } else {
                legendEl.innerHTML = `
                    <span><i class="legend-dot neutral"></i> Logged Point</span>
                    <span><i class="legend-dash"></i> Smoothed Trendline</span>
                `;
            }
        }

        // Sync timeframe pills & timeline view toggle
        document.querySelectorAll('.body-tf-pill').forEach(pill => {
            pill.classList.toggle('active', pill.dataset.tf === this.bodyTimeframe);
        });
        const btnSingle = document.getElementById('btn-timeline-single');
        const btnTable = document.getElementById('btn-timeline-table');
        if (btnSingle) btnSingle.classList.toggle('active', this.bodyTimelineMode === 'single');
        if (btnTable) btnTable.classList.toggle('active', this.bodyTimelineMode === 'table');

        // 8. Update Auto-Zoomed Trend Graph & Downward Comparison Timeline
        this.updateBodyCharts(fullSeries, insights, unit);
        this.renderBodyTimeline(fullSeries, allEntries, unit);
    }

    renderBodyHistoryList() {
        const unit = this.getActiveBodyUnit(this.selectedBodyMetric);
        const allEntries = store.getBodyEntries();
        const fullSeries = buildFullMetricSeries(allEntries, this.selectedBodyMetric);
        this.renderBodyTimeline(fullSeries, allEntries, unit);
    }

    renderBodyTimeline(fullSeries, allEntries, unit) {
        const container = document.getElementById('body-history-list');
        const countEl = document.getElementById('body-history-count');
        if (!container) return;

        const meta = BODY_METRICS[this.selectedBodyMetric] || BODY_METRICS.weight;
        const entries = allEntries || store.getBodyEntries();

        if (entries.length === 0) {
            if (countEl) countEl.textContent = '0 Entries';
            container.innerHTML = `
                <div class="empty-state" style="padding: 24px 12px;">
                    <div class="empty-state-icon" style="font-size: calc(34px * var(--ts, 1)); margin-bottom: 8px;">⚖️</div>
                    <div class="empty-state-text" style="font-size: calc(14px * var(--ts, 1));">No body logs yet. Switch to Log &amp; Dial to record your first entry.</div>
                </div>
            `;
            return;
        }

        // MODE 2: Side-by-Side All Columns Comparison Table
        if (this.bodyTimelineMode === 'table') {
            if (countEl) {
                countEl.textContent = `${entries.length} Total Entr${entries.length === 1 ? 'y' : 'ies'} • Tap any row to edit`;
            }
            const weightUnit = this.getActiveBodyUnit('weight');
            const lengthUnit = this.getActiveBodyUnit('chest');
            const activeField = meta.field;

            const fmtCell = (val, mKey, mUnit) => {
                if (val === null || val === undefined || isNaN(Number(val))) return '<span class="tbl-dash">—</span>';
                return formatBodyValue(Number(val), mKey, mUnit);
            };

            const tableWrap = document.createElement('div');
            tableWrap.className = 'body-allcols-wrap';
            tableWrap.innerHTML = `
                <table class="body-allcols-table">
                    <thead>
                        <tr>
                            <th>Date</th>
                            <th class="${activeField === 'weightKg' ? 'col-active' : ''}">Weight</th>
                            <th class="${activeField === 'waistCm' ? 'col-active' : ''}">Waist</th>
                            <th class="${activeField === 'hipsCm' ? 'col-active' : ''}">Hips</th>
                            <th class="${activeField === 'chestCm' ? 'col-active' : ''}">Chest</th>
                            <th class="${activeField === 'bodyFatPct' ? 'col-active' : ''}">Fat</th>
                            <th></th>
                        </tr>
                    </thead>
                    <tbody></tbody>
                </table>
            `;

            const tbody = tableWrap.querySelector('tbody');
            entries.forEach(entry => {
                const tr = document.createElement('tr');
                if (entry.date === this.selectedBodyDate) tr.className = 'active-date';
                const dateShort = formatShortDate(entry.date, true);
                tr.innerHTML = `
                    <td class="col-date">${dateShort}</td>
                    <td class="${activeField === 'weightKg' ? 'col-active' : ''}">${fmtCell(entry.weightKg, 'weight', weightUnit)}</td>
                    <td class="${activeField === 'waistCm' ? 'col-active' : ''}">${fmtCell(entry.waistCm, 'waist', lengthUnit)}</td>
                    <td class="${activeField === 'hipsCm' ? 'col-active' : ''}">${fmtCell(entry.hipsCm, 'hips', lengthUnit)}</td>
                    <td class="${activeField === 'chestCm' ? 'col-active' : ''}">${fmtCell(entry.chestCm, 'chest', lengthUnit)}</td>
                    <td class="${activeField === 'bodyFatPct' ? 'col-active' : ''}">${fmtCell(entry.bodyFatPct, 'body_fat', 'pct')}</td>
                    <td class="col-del"><button class="btn-body-delete" title="Delete entry" aria-label="Delete entry">&times;</button></td>
                `;

                tr.addEventListener('click', (e) => {
                    if (e.target.closest('.btn-body-delete')) return;
                    playClickFeedback();
                    this.setBodyDate(entry.date);
                    this.setBodyMode('log');
                });

                const btnDel = tr.querySelector('.btn-body-delete');
                if (btnDel) {
                    btnDel.addEventListener('click', (e) => {
                        e.stopPropagation();
                        if (confirm(`Delete body measurement log for ${dateShort}?`)) {
                            store.deleteBodyEntry(entry.id);
                            this.renderBodyView();
                        }
                    });
                }

                tbody.appendChild(tr);
            });

            container.innerHTML = '';
            container.appendChild(tableWrap);
            return;
        }

        // MODE 1 (DEFAULT): Clean Single-Metric Downward-Scrolling Trend Timeline
        const series = fullSeries || [];
        if (countEl) {
            countEl.textContent = `${series.length} ${meta.shortLabel} Log${series.length === 1 ? '' : 's'} • Newest first`;
        }

        if (series.length === 0) {
            container.innerHTML = `
                <div class="empty-state" style="padding: 20px 12px;">
                    <div class="empty-state-text" style="font-size: calc(14px * var(--ts, 1));">No ${meta.label.toLowerCase()} logs recorded yet.</div>
                </div>
            `;
            return;
        }

        // Compute min/max across series so horizontal micro-bars clearly visualize progress while scrolling
        let minVal = Infinity;
        let maxVal = -Infinity;
        for (const pt of series) {
            if (pt.value < minVal) minVal = pt.value;
            if (pt.value > maxVal) maxVal = pt.value;
        }
        const span = Math.max(0.001, maxVal - minVal);

        container.innerHTML = '';
        const descending = [...series].reverse();

        descending.forEach(pt => {
            const pct = maxVal === minVal ? 50 : Math.round(((pt.value - minVal) / span) * 100);
            const barWidth = Math.max(8, Math.min(100, pct));
            const tone = pt.delta === null ? 'start' : classifyDeltaTone(pt.delta, this.selectedBodyMetric);

            let deltaBadgeText = 'START';
            if (pt.delta !== null) {
                const rawDelta = formatBodyDelta(pt.delta, this.selectedBodyMetric, unit);
                if (tone === 'positive') deltaBadgeText = `↓ ${rawDelta}`;
                else if (tone === 'negative') deltaBadgeText = `↑ ${rawDelta}`;
                else if (tone === 'flat') deltaBadgeText = `— ${rawDelta}`;
                else deltaBadgeText = rawDelta;
            }

            const dateShort = formatShortDate(pt.date, true);
            const gapLabel = formatElapsedGap(pt.daysSincePrev);
            const valLabel = formatBodyValue(pt.value, this.selectedBodyMetric, unit);

            const row = document.createElement('div');
            row.className = `body-timeline-row tone-${tone} ${pt.date === this.selectedBodyDate ? 'active-date' : ''}`;
            row.innerHTML = `
                <div class="body-tl-date-col">
                    <div class="body-tl-date">${dateShort}</div>
                    <div class="body-tl-gap">${gapLabel}</div>
                </div>
                <div class="body-tl-val-col">
                    <div class="body-tl-val">${valLabel}</div>
                    <div class="body-range-track" aria-hidden="true">
                        <div class="body-range-fill tone-${tone}" style="width: ${barWidth}%;"></div>
                    </div>
                </div>
                <div class="body-tl-right">
                    <span class="body-delta-pill tone-${tone}">${deltaBadgeText}</span>
                    <button class="btn-body-delete" title="Delete entry" aria-label="Delete entry">&times;</button>
                </div>
            `;

            row.addEventListener('click', (e) => {
                if (e.target.closest('.btn-body-delete')) return;
                playClickFeedback();
                this.setBodyDate(pt.date);
                this.setBodyMode('log');
            });

            const btnDel = row.querySelector('.btn-body-delete');
            if (btnDel) {
                btnDel.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (confirm(`Delete body measurement log for ${dateShort}?`)) {
                        store.deleteBodyEntry(pt.id);
                        this.renderBodyView();
                    }
                });
            }

            container.appendChild(row);
        });
    }

    // =========================================================================
    // 5. HISTORY VIEW LOGIC
    // =========================================================================

    renderHistoryView() {
        const sessions = store.getSessions();
        const container = document.getElementById('history-list');
        document.getElementById('history-total-count').textContent = `${sessions.length} Sessions Logged`;
        container.innerHTML = '';

        if (sessions.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-state-icon">📜</div>
                    <div class="empty-state-text">No workout history yet. Complete a workout to see it recorded here.</div>
                </div>
            `;
            return;
        }

        sessions.forEach(session => {
            const card = document.createElement('div');
            card.className = 'history-card';

            const sDate = new Date(session.date);
            const dateFormatted = sDate.toLocaleDateString(undefined, {
                weekday: 'short', year: 'numeric', month: 'short', day: 'numeric'
            });

            const vol = session.totalVolume || store.calculateWorkoutVolume(session);

            let exercisesSummaryHtml = '';
            session.exercises.forEach(ex => {
                const repsStr = ex.sets.filter(s => !s.isWarmup).map(s => s.actualReps).join(' - ');
                exercisesSummaryHtml += `
                    <div class="history-ex-row">
                        <span style="color: var(--text-white);">${escapeHtml(ex.name)}</span>
                        <span style="color: var(--accent-blue); font-weight: 800;">${ex.weight} KG &bull; [${repsStr}]</span>
                    </div>
                `;
            });

            card.innerHTML = `
                <div class="history-card-header">
                    <div class="history-workout-title">${escapeHtml(store.getRoutineName(session.workoutType).toUpperCase())}</div>
                    <div class="history-workout-date">${dateFormatted}</div>
                </div>
                <div class="history-exercises-summary">
                    ${exercisesSummaryHtml}
                </div>
                <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 8px;">
                    <span class="history-volume-badge">Volume: ${vol.toLocaleString()} KG</span>
                    <span style="color: var(--text-muted); font-size: calc(13px * var(--ts, 1)); font-weight: 700;">Tap to view &bull;</span>
                </div>
            `;

            card.addEventListener('click', () => {
                playClickFeedback();
                this.openSessionDetailModal(session.id);
            });

            container.appendChild(card);
        });
    }

    openSessionDetailModal(sessionId) {
        const session = store.getSessionById(sessionId);
        if (!session) return;

        document.getElementById('detail-session-title').textContent = store.getRoutineName(session.workoutType).toUpperCase();
        const sDate = new Date(session.date);
        document.getElementById('detail-session-date').textContent = sDate.toLocaleString(undefined, {
            weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit'
        });

        const exContainer = document.getElementById('detail-session-exercises');
        exContainer.innerHTML = '';

        session.exercises.forEach(ex => {
            const exBox = document.createElement('div');
            exBox.style.background = 'var(--bg-input)';
            exBox.style.padding = '14px';
            exBox.style.borderRadius = '12px';
            exBox.style.border = '1px solid var(--border-color)';

            let setsRowsHtml = '';
            ex.sets.forEach((set, sIdx) => {
                setsRowsHtml += `
                    <div style="display: flex; justify-content: space-between; font-size: calc(14px * var(--ts, 1)); margin-top: 4px;">
                        <span style="color: var(--text-muted);">${set.isWarmup ? `Warm-up ${set.setNumber || ''}` : `Set ${set.setNumber || sIdx + 1}`}</span>
                        <span style="font-weight: 800; color: ${set.isWarmup ? 'var(--text-muted)' : (set.actualReps >= set.targetReps ? 'var(--accent-green)' : 'var(--accent-amber)')};">
                            ${set.weight} KG × ${set.actualReps} reps
                        </span>
                    </div>
                `;
            });

            exBox.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                    <span style="font-size: calc(17px * var(--ts, 1)); font-weight: 900; color: var(--text-white);">${escapeHtml(ex.name)}</span>
                    <span style="font-size: calc(15px * var(--ts, 1)); font-weight: 800; color: var(--accent-blue);">${ex.weight} KG</span>
                </div>
                ${setsRowsHtml}
            `;
            exContainer.appendChild(exBox);
        });

        // Set up delete button
        const btnDelete = document.getElementById('btn-delete-session');
        btnDelete.onclick = () => {
            if (confirm("Are you sure you want to delete this historical session record?")) {
                store.deleteSessionRecord(sessionId);
                this.closeModal('modal-session-detail');
                this.renderHistoryView();
            }
        };

        this.openModal('modal-session-detail');
    }

    // =========================================================================
    // SETTINGS MODAL & BACKUP/RESTORE
    // =========================================================================

    openSettingsModal() {
        const settings = store.getSettings();
        this.applyAccessibilitySettings();

        const selectRest = document.getElementById('select-rest-duration');
        selectRest.value = String(settings.restTimerSeconds || 180);

        // Populate increments list
        const incList = document.getElementById('settings-increments-list');
        incList.innerHTML = '';

        const exercises = store.getExercises();
        Object.values(exercises).filter(ex => !ex.archived).forEach(ex => {
            const row = document.createElement('div');
            row.style.display = 'flex';
            row.style.justifyContent = 'space-between';
            row.style.alignItems = 'center';
            row.innerHTML = `
                <span style="font-weight: 800; font-size: calc(15px * var(--ts, 1)); color: var(--text-white);">${escapeHtml(ex.name)}</span>
                <div style="display: flex; align-items: center; gap: 8px;">
                    <input type="number" step="0.5" min="0" max="20" value="${getIncrement(ex)}" 
                           data-inc-ex="${ex.id}" class="form-input" 
                           style="width: 80px; min-height: 40px; padding: 6px; text-align: center; font-size: calc(16px * var(--ts, 1));">
                    <span style="font-size: calc(14px * var(--ts, 1)); font-weight: 700; color: var(--text-muted);">KG</span>
                </div>
            `;
            const input = row.querySelector('input');
            input.addEventListener('change', (e) => {
                const val = parseFloat(e.target.value);
                if (!isNaN(val) && val >= 0) {
                    store.updateExercise(ex.id, { increment: val });
                }
            });
            incList.appendChild(row);
        });

        this.renderSettingsExerciseList();
        this.updateSyncStatusUI();
        this.renderLogin();
        this.openModal('modal-settings');
    }

    async renderLogin() {
        const email = await store.getUserEmail();
        document.getElementById('login-status').textContent = email
            ? `Signed in as ${email}`
            : 'Sign in so only you can see your data. Do this in Safari too if your scale shortcut opens there.';
        document.getElementById('login-form').hidden = Boolean(email);
        document.getElementById('btn-logout').hidden = !email;
    }

    async handleSignIn() {
        const button = document.getElementById('btn-login');
        const errorEl = document.getElementById('login-error');
        const password = document.getElementById('login-password');
        errorEl.textContent = '';
        button.disabled = true;
        button.textContent = 'SIGNING IN...';
        try {
            const res = await store.signIn(document.getElementById('login-email').value.trim(), password.value);
            if (res.status === 'ok') {
                password.value = '';
                this.showToast('Signed in');
            } else if (res.status === 'offline') {
                errorEl.textContent = 'No connection. Try again when you are online.';
            } else {
                errorEl.textContent = res.code === 'invalid_credentials' ? 'That email or password isn\'t right.' : `Couldn't sign in: ${res.error}`;
            }
        } catch (e) {
            errorEl.textContent = 'Couldn\'t sign in. Please try again.';
        }
        button.disabled = false;
        button.textContent = 'SIGN IN';
        await this.renderLogin();
    }

    renderSettingsExerciseList() {
        const list = document.getElementById('settings-exercise-list');
        if (!list) return;
        list.innerHTML = '';
        const exercises = store.getLibraryExercises();
        if (exercises.length === 0) {
            const empty = document.createElement('span');
            empty.className = 'text-muted';
            empty.textContent = 'No exercises yet.';
            list.appendChild(empty);
            return;
        }
        exercises.forEach(ex => {
            list.appendChild(this.library.exerciseRow(ex, () =>
                this.library.openExerciseEditor(ex.id, () => this.renderSettingsExerciseList())));
        });
    }

    exportBackupFile() {
        try {
            const dataStr = store.exportData();
            const blob = new Blob([dataStr], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            const dateStr = new Date().toISOString().slice(0, 10);
            a.href = url;
            a.download = `starting-strength-backup-${dateStr}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        } catch (e) {
            alert("Export failed: " + e.message);
        }
    }

    handleImportBackup(e) {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            try {
                store.importData(event.target.result);
                alert("Data backup restored successfully!");
                this.closeModal('modal-settings');
                this.renderView('home');
            } catch (err) {
                alert("Restore failed: Invalid backup file structure.");
            }
        };
        reader.readAsText(file);
    }

    // =========================================================================
    // SERVICE WORKER REGISTRATION (OFFLINE SUPPORT)
    // =========================================================================

    registerServiceWorker() {
        if (!('serviceWorker' in navigator)) return;
        // A home screen app on iPhone is usually resumed rather than reopened, so it never
        // reloads by itself. Ask for a new version every time it comes to the front, and
        // reload as soon as a new one has taken over (unless a workout is in progress).
        const hadController = !!navigator.serviceWorker.controller;
        let updatePending = false;
        let reloading = false;

        const applyUpdate = () => {
            if (!updatePending || reloading) return;
            if (document.visibilityState !== 'visible') return;
            if (store.getActiveWorkout()) return; // wait until the workout is finished
            reloading = true;
            window.location.reload();
        };
        this.applyPendingUpdate = applyUpdate;

        navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (!hadController) return; // first install, nothing new to show
            updatePending = true;
            applyUpdate();
        });

        navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
            let lastCheck = Date.now();
            const checkForUpdate = () => {
                if (Date.now() - lastCheck < 15000) return;
                lastCheck = Date.now();
                reg.update().catch(() => {});
            };
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState !== 'visible') return;
                applyUpdate();
                checkForUpdate();
            });
            window.addEventListener('focus', checkForUpdate);
            window.addEventListener('online', checkForUpdate);
        }).catch(() => {
            console.log('SW registration not available or running on non-HTTPS/localhost');
        });
    }
}

// Start application when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    window.startingStrengthApp = new App();
});
