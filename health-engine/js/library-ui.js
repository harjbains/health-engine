/**
 * Routines, exercise library, exercise demo media and text size screens.
 * Everything is built with DOM nodes (textContent) so custom names can't inject markup.
 */

import { store, getIncrement, getEquipment, getEquipmentLabel, EQUIPMENT_TYPES, TEXT_SCALE_MIN, TEXT_SCALE_MAX } from './store.js';
import { db } from './db.js';
import { playClickFeedback } from './audio.js';
import { createMediaElement, saveLocalMedia, guessMediaType, isLocalMedia, effectiveMediaUrl, listLocalMedia } from './media.js';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => {
        if (v === undefined || v === null || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'style') el.setAttribute('style', v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k in el && typeof v !== 'string') el[k] = v;
        else el.setAttribute(k, v === true ? '' : v);
    });
    children.flat().forEach(c => {
        if (c === null || c === undefined || c === false) return;
        el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    });
    return el;
}

function formatKg(w) {
    const n = Number(w) || 0;
    return `${n % 1 === 0 ? n : n.toFixed(1)} kg`;
}

export class LibraryUI {
    constructor(app) {
        this.app = app;
        this._stack = [];
    }

    // ---------------------------------------------------------------------
    // Generic stacked modal
    // ---------------------------------------------------------------------

    openSheet(title, buildBody, { onClose } = {}) {
        const backdrop = h('div', { class: 'modal-backdrop lib-sheet' });
        const content = h('div', { class: 'modal-content' });
        const closeBtn = h('button', { class: 'btn-modal-close', 'aria-label': 'Close', text: '×' });
        const titleEl = h('div', { class: 'modal-title' }, h('span', { text: title }), closeBtn);
        const body = h('div', { class: 'lib-body' });
        content.append(titleEl, body);
        backdrop.appendChild(content);
        document.body.appendChild(backdrop);

        const sheet = {
            el: backdrop,
            body,
            close: () => {
                backdrop.remove();
                this._stack = this._stack.filter(s => s !== sheet);
                if (onClose) onClose();
            },
            rerender: () => {
                const scroll = content.scrollTop;
                body.innerHTML = '';
                buildBody(body, sheet);
                content.scrollTop = scroll;
            }
        };
        closeBtn.addEventListener('click', () => { playClickFeedback(); sheet.close(); });
        this._stack.push(sheet);
        buildBody(body, sheet);
        return sheet;
    }

    thumb(ex, size = 'sm') {
        const media = createMediaElement(ex, `lib-thumb lib-thumb-${size}`, { still: 'b' });
        if (media) return media;
        return h('div', { class: `lib-thumb lib-thumb-${size} lib-thumb-empty`, text: (ex.name || '?').slice(0, 1).toUpperCase() });
    }

    // ---------------------------------------------------------------------
    // Routines & library overview
    // ---------------------------------------------------------------------

    openManager({ routinesOnly = false } = {}) {
        this.openSheet(routinesOnly ? 'ROUTINES' : 'ROUTINES & EXERCISES', (body, sheet) => {
            const routines = store.getRoutines();
            body.appendChild(h('div', { class: 'lib-section-title', text: 'YOUR ROUTINES' }));
            body.appendChild(h('p', { class: 'lib-hint', text: 'Home suggests the next routine in this order. Use the arrows to reorder.' }));

            routines.forEach((r, idx) => {
                const names = r.exercises.map(item => {
                    const ex = store.getExercise(item.exerciseId);
                    return ex ? `${ex.name} ${item.sets}×${item.reps}` : null;
                }).filter(Boolean);
                const card = h('div', { class: 'lib-routine-card' },
                    h('div', { class: 'lib-routine-main' },
                        h('div', { class: 'lib-routine-name', text: r.name }),
                        h('div', { class: 'lib-routine-sub', text: names.length ? names.join(' • ') : 'No exercises yet' })
                    ),
                    h('div', { class: 'lib-routine-actions' },
                        h('button', {
                            class: 'lib-icon-btn', 'aria-label': 'Move up', text: '▲', disabled: idx === 0,
                            onclick: () => { playClickFeedback(); store.moveRoutine(r.id, -1); sheet.rerender(); this.app.refreshAfterLibraryChange(); }
                        }),
                        h('button', {
                            class: 'lib-icon-btn', 'aria-label': 'Move down', text: '▼', disabled: idx === routines.length - 1,
                            onclick: () => { playClickFeedback(); store.moveRoutine(r.id, 1); sheet.rerender(); this.app.refreshAfterLibraryChange(); }
                        }),
                        h('button', {
                            class: 'lib-edit-btn', text: 'EDIT',
                            onclick: () => { playClickFeedback(); this.openRoutineEditor(r.id, () => sheet.rerender()); }
                        })
                    )
                );
                body.appendChild(card);
            });

            body.appendChild(h('button', {
                class: 'btn btn-primary', text: '+ NEW ROUTINE',
                onclick: () => { playClickFeedback(); this.openRoutineEditor(null, () => sheet.rerender()); }
            }));

            if (routinesOnly) {
                body.appendChild(h('p', { class: 'lib-hint', style: 'margin-top: 14px;', text: 'Exercises are edited in Settings, under Exercises.' }));
                body.appendChild(h('button', { class: 'btn btn-primary', style: 'margin-top: 12px;', text: 'DONE', onclick: () => sheet.close() }));
                return;
            }

            body.appendChild(h('div', { class: 'lib-section-title', style: 'margin-top: 18px;', text: 'EXERCISE LIBRARY' }));
            body.appendChild(h('p', { class: 'lib-hint', text: 'Tap an exercise to change its sets, reps, weight, form notes or demo GIF.' }));
            body.appendChild(h('button', {
                class: 'btn btn-secondary', text: '+ CREATE EXERCISE',
                onclick: () => { playClickFeedback(); this.openExerciseEditor(null, () => sheet.rerender()); }
            }));
            store.getLibraryExercises().forEach(ex => {
                body.appendChild(this.exerciseRow(ex, () => this.openExerciseEditor(ex.id, () => sheet.rerender())));
            });

            body.appendChild(h('button', { class: 'btn btn-primary', style: 'margin-top: 12px;', text: 'DONE', onclick: () => sheet.close() }));
        }, { onClose: () => this.app.refreshAfterLibraryChange() });
    }

    exerciseRow(ex, onTap, rightLabel) {
        const detail = `${getEquipmentLabel(ex)} • ${ex.defaultSets}×${ex.defaultReps} • ${formatKg(ex.currentWeight)} • +${getIncrement(ex)} kg`;
        return h('button', {
            class: 'lib-ex-row',
            onclick: () => { playClickFeedback(); onTap(); }
        },
            this.thumb(ex),
            h('span', { class: 'lib-ex-text' },
                h('span', { class: 'lib-ex-name', text: ex.name }),
                h('span', { class: 'lib-ex-detail', text: detail })
            ),
            h('span', { class: 'lib-ex-chevron', text: rightLabel || '›' })
        );
    }

    // ---------------------------------------------------------------------
    // Routine editor
    // ---------------------------------------------------------------------

    openRoutineEditor(routineId, onSaved) {
        const existing = routineId ? store.getRoutine(routineId) : null;
        const draft = existing
            ? { id: existing.id, name: existing.name, exercises: existing.exercises.map(i => ({ ...i })) }
            : { id: null, name: '', exercises: [] };

        const sheet = this.openSheet(existing ? 'EDIT ROUTINE' : 'NEW ROUTINE', (body, s) => {
            const nameInput = h('input', {
                class: 'form-input', type: 'text', value: draft.name, placeholder: 'e.g. Upper Body, Workout C',
                maxlength: '40', style: 'user-select: text; -webkit-user-select: text;'
            });
            nameInput.addEventListener('input', () => { draft.name = nameInput.value; });
            body.appendChild(h('div', { class: 'form-group' }, h('label', { class: 'form-label', text: 'Routine name' }), nameInput));

            body.appendChild(h('div', { class: 'lib-section-title', text: `EXERCISES (${draft.exercises.length})` }));
            if (draft.exercises.length === 0) {
                body.appendChild(h('p', { class: 'lib-hint', text: 'Add exercises from your library, or create new ones.' }));
            }

            draft.exercises.forEach((item, idx) => {
                const ex = store.getExercise(item.exerciseId);
                if (!ex) return;
                const stepper = (label, key, min, max) => h('div', { class: 'lib-stepper' },
                    h('span', { class: 'lib-stepper-label', text: label }),
                    h('button', {
                        class: 'btn-step lib-step', text: '−', 'aria-label': `Fewer ${label}`,
                        onclick: () => { item[key] = Math.max(min, (Number(item[key]) || min) - 1); s.rerender(); }
                    }),
                    h('span', { class: 'lib-stepper-val', text: String(item[key]) }),
                    h('button', {
                        class: 'btn-step lib-step', text: '+', 'aria-label': `More ${label}`,
                        onclick: () => { item[key] = Math.min(max, (Number(item[key]) || min) + 1); s.rerender(); }
                    })
                );
                const move = (dir) => {
                    const j = idx + dir;
                    if (j < 0 || j >= draft.exercises.length) return;
                    [draft.exercises[idx], draft.exercises[j]] = [draft.exercises[j], draft.exercises[idx]];
                    s.rerender();
                };
                body.appendChild(h('div', { class: 'lib-routine-item' },
                    h('div', { class: 'lib-routine-item-top' },
                        this.thumb(ex),
                        h('span', { class: 'lib-ex-name', style: 'flex: 1;', text: `${idx + 1}. ${ex.name}` }),
                        h('button', { class: 'lib-icon-btn', text: '▲', 'aria-label': 'Move up', disabled: idx === 0, onclick: () => move(-1) }),
                        h('button', { class: 'lib-icon-btn', text: '▼', 'aria-label': 'Move down', disabled: idx === draft.exercises.length - 1, onclick: () => move(1) }),
                        h('button', {
                            class: 'lib-icon-btn lib-danger', text: '✕', 'aria-label': 'Remove',
                            onclick: () => { draft.exercises.splice(idx, 1); s.rerender(); }
                        })
                    ),
                    h('div', { class: 'lib-routine-item-steppers' },
                        stepper('Sets', 'sets', 1, 20),
                        stepper('Reps', 'reps', 1, 100)
                    )
                ));
            });

            body.appendChild(h('button', {
                class: 'btn btn-secondary', text: '+ ADD EXERCISE',
                onclick: () => {
                    playClickFeedback();
                    this.openExercisePicker((exId) => {
                        const ex = store.getExercise(exId);
                        draft.exercises.push({ exerciseId: exId, sets: ex.defaultSets, reps: ex.defaultReps });
                        s.rerender();
                    }, { title: 'ADD TO ROUTINE' });
                }
            }));

            body.appendChild(h('button', {
                class: 'btn btn-success', style: 'margin-top: 10px;', text: 'SAVE ROUTINE',
                onclick: () => {
                    playClickFeedback();
                    if (!draft.name.trim()) {
                        nameInput.focus();
                        this.app.showToast('Give the routine a name');
                        return;
                    }
                    if (draft.exercises.length === 0) {
                        this.app.showToast('Add at least one exercise');
                        return;
                    }
                    store.saveRoutine(draft);
                    this.app.showToast(`Saved ${draft.name.trim()}`);
                    s.close();
                    this.app.refreshAfterLibraryChange();
                    if (onSaved) onSaved();
                }
            }));

            if (existing && store.getRoutines().length > 1) {
                body.appendChild(h('button', {
                    class: 'btn btn-danger', text: 'DELETE ROUTINE',
                    onclick: () => {
                        if (!confirm(`Delete "${existing.name}"? Past workouts stay in your history.`)) return;
                        store.deleteRoutine(existing.id);
                        s.close();
                        this.app.refreshAfterLibraryChange();
                        if (onSaved) onSaved();
                    }
                }));
            }
            body.appendChild(h('button', { class: 'btn btn-secondary', text: 'CANCEL', onclick: () => s.close() }));
        });
        return sheet;
    }

    // ---------------------------------------------------------------------
    // Exercise picker (used by routine editor, swap and add-during-workout)
    // ---------------------------------------------------------------------

    openExercisePicker(onPick, { title = 'CHOOSE EXERCISE', excludeIds = [] } = {}) {
        let query = '';
        this.openSheet(title, (body, s) => {
            const search = h('input', {
                class: 'form-input', type: 'search', placeholder: 'Search exercises…', value: query,
                style: 'margin-bottom: 10px; user-select: text; -webkit-user-select: text;'
            });
            const list = h('div', { class: 'lib-pick-list' });
            const renderList = () => {
                list.innerHTML = '';
                const q = query.trim().toLowerCase();
                const items = store.getLibraryExercises()
                    .filter(ex => !excludeIds.includes(ex.id))
                    .filter(ex => !q || ex.name.toLowerCase().includes(q));
                items.forEach(ex => {
                    list.appendChild(this.exerciseRow(ex, () => { s.close(); onPick(ex.id); }, '+'));
                });
                if (items.length === 0) list.appendChild(h('p', { class: 'lib-hint', text: 'No matches. Create it below.' }));
            };
            search.addEventListener('input', () => { query = search.value; renderList(); });
            body.appendChild(search);
            body.appendChild(h('button', {
                class: 'btn btn-primary', text: '+ CREATE NEW EXERCISE',
                onclick: () => {
                    playClickFeedback();
                    this.openExerciseEditor(null, (ex) => {
                        if (ex) { s.close(); onPick(ex.id); }
                    }, { name: query.trim() });
                }
            }));
            body.appendChild(list);
            renderList();
            body.appendChild(h('button', { class: 'btn btn-secondary', style: 'margin-top: 10px;', text: 'CANCEL', onclick: () => s.close() }));
        });
    }

    // GIFs and videos already saved on this phone, to reuse one without uploading again
    openLocalMediaPicker(onPick) {
        let items = null;
        let showOld = false;
        let error = '';
        const sheet = this.openSheet('GIFS ON THIS PHONE', (body, s) => {
            if (error) body.appendChild(h('p', { class: 'lib-hint', text: error }));
            else if (!items) body.appendChild(h('p', { class: 'lib-hint', text: 'Loading…' }));
            else if (!items.length) body.appendChild(h('p', { class: 'lib-hint', text: 'No GIFs or videos are saved on this phone.' }));
            else {
                const usedBy = {};
                store.getLibraryExercises().forEach(ex => { if (ex.mediaUrl) (usedBy[ex.mediaUrl] = usedBy[ex.mediaUrl] || []).push(ex.name); });
                body.appendChild(h('p', { class: 'lib-hint', text: 'GIFs and videos you uploaded on this phone. Tap one to use it.' }));
                const grid = h('div', { class: 'edb-grid' });
                const old = items.filter(i => i.savedAt < store.getImagesClearedAt() && !usedBy[i.ref]);
                const shown = showOld ? items : items.filter(i => !old.includes(i));
                shown.forEach(item => {
                    const media = createMediaElement({ name: 'Saved GIF', mediaUrl: item.ref, mediaType: item.type }, 'edb-gif');
                    const used = usedBy[item.ref];
                    grid.appendChild(h('button', {
                        class: 'edb-card',
                        onclick: () => { playClickFeedback(); s.close(); onPick(item); }
                    }, media, h('span', { class: 'edb-name', text: used ? `Used by ${used.join(', ')}` : 'Not used yet' })));
                });
                body.appendChild(grid);
                if (old.length && !showOld) {
                    body.appendChild(h('button', {
                        class: 'btn btn-secondary', style: 'margin-top: 10px;', text: `SHOW ${old.length} REMOVED EARLIER`,
                        onclick: () => { playClickFeedback(); showOld = true; s.rerender(); }
                    }));
                }
            }
            body.appendChild(h('button', { class: 'btn btn-secondary', style: 'margin-top: 10px;', text: 'CANCEL', onclick: () => s.close() }));
        });
        listLocalMedia()
            .then(list => { items = list; sheet.rerender(); })
            .catch(() => { error = "Couldn't read the GIFs saved on this phone."; sheet.rerender(); });
    }

    // ---------------------------------------------------------------------
    // Exercise editor (create / edit, incl. demo GIF or video)
    // ---------------------------------------------------------------------

    openExerciseEditor(exerciseId, onSaved, preset = {}) {
        const existing = exerciseId ? store.getExercise(exerciseId) : null;
        const draft = existing
            ? {
                name: existing.name,
                defaultSets: existing.defaultSets,
                defaultReps: existing.defaultReps,
                currentWeight: existing.currentWeight,
                increment: getIncrement(existing),
                notes: existing.notes || '',
                mediaUrl: existing.mediaUrl || '',
                mediaType: existing.mediaType || '',
                startFrom: store.getStartMode(existing),
                equipment: getEquipment(existing)
            }
            : { name: preset.name || '', defaultSets: 3, defaultReps: 10, currentWeight: 0, increment: 2.5, notes: '', mediaUrl: '', mediaType: '', startFrom: 'last', equipment: 'barbell' };
        let mediaNote = existing && isLocalMedia(existing.mediaUrl) ? 'Saved on this device only.'
            : existing && /^(demo|fx|edb):/.test(existing.mediaUrl || '') ? 'Picture you picked earlier.' : '';
        let uploading = false;
        let mediaTouched = false; // only an image the user changed here is ever saved

        this.openSheet(existing ? 'EDIT EXERCISE' : 'NEW EXERCISE', (body, s) => {
            const field = (label, input, hint) => h('div', { class: 'form-group' },
                h('label', { class: 'form-label', text: label }), input,
                hint ? h('span', { class: 'lib-hint', text: hint }) : null);
            const selectable = 'user-select: text; -webkit-user-select: text;';

            const nameInput = h('input', { class: 'form-input', type: 'text', value: draft.name, maxlength: '40', placeholder: 'e.g. Romanian Deadlift', style: selectable });
            nameInput.addEventListener('input', () => { draft.name = nameInput.value; });
            body.appendChild(field('Exercise name', nameInput));

            const numInput = (key, step, min) => {
                const inp = h('input', { class: 'form-input', type: 'number', inputmode: 'decimal', step, min, value: String(draft[key]), style: `text-align: center; ${selectable}` });
                inp.addEventListener('input', () => { draft[key] = inp.value; });
                return inp;
            };
            body.appendChild(h('div', { class: 'form-group' },
                h('label', { class: 'form-label', text: 'Equipment' }),
                h('div', { class: 'lib-equip-row' }, EQUIPMENT_TYPES.map(t => h('button', {
                    class: `lib-equip-btn ${draft.equipment === t.id ? 'active' : ''}`,
                    'aria-pressed': draft.equipment === t.id ? 'true' : 'false',
                    text: t.label,
                    onclick: () => { playClickFeedback(); draft.equipment = t.id; s.rerender(); }
                })))
            ));

            body.appendChild(h('div', { class: 'lib-grid-2' },
                field('Sets', numInput('defaultSets', '1', '1')),
                field('Reps', numInput('defaultReps', '1', '1'))
            ));
            body.appendChild(h('div', { class: 'lib-grid-2' },
                field('Next weight (kg)', numInput('currentWeight', '0.5', '0')),
                field('Add per session (kg)', numInput('increment', '0.5', '0'))
            ));
            body.appendChild(h('p', { class: 'lib-hint', style: 'margin-top: -8px; margin-bottom: 14px;', text: 'Use 0 kg weight for bodyweight work, and 0 kg increase to keep the weight fixed.' }));

            const modeBtn = (value, label, sub) => h('button', {
                class: `lib-mode-btn ${draft.startFrom === value ? 'active' : ''}`,
                onclick: () => { playClickFeedback(); draft.startFrom = value; s.rerender(); }
            }, h('span', { class: 'lib-mode-label', text: label }), h('span', { class: 'lib-mode-sub', text: sub }));
            body.appendChild(h('div', { class: 'form-group' },
                h('label', { class: 'form-label', text: 'Each session starts from' }),
                h('div', { class: 'lib-mode-row' },
                    modeBtn('last', 'Last session', 'Same weights and sets you did last time'),
                    modeBtn('progression', 'Auto increase', 'Adds the increase above after a session where every rep was hit')
                )
            ));

            const notes = h('textarea', { class: 'form-input lib-notes', rows: '3', placeholder: 'Form cues, e.g. "chest up, push knees out"', style: selectable });
            notes.value = draft.notes;
            notes.addEventListener('input', () => { draft.notes = notes.value; });
            body.appendChild(field('Form notes (shown during workout)', notes));

            // --- Demo media ---
            body.appendChild(h('div', { class: 'lib-section-title', text: 'DEMO GIF OR VIDEO' }));
            const previewBox = h('div', { class: 'lib-media-preview' });
            const previewEx = { id: existing ? existing.id : '', name: draft.name || 'Exercise', mediaUrl: draft.mediaUrl, mediaType: draft.mediaType };
            if (effectiveMediaUrl(previewEx)) {
                const media = createMediaElement(previewEx, 'lib-media-el');
                previewBox.appendChild(media);
                previewBox.appendChild(h('div', { class: 'lib-media-broken-msg', text: "Couldn't load this demo. Check the link." }));
            } else {
                previewBox.appendChild(h('div', { class: 'lib-media-empty', text: uploading ? 'Uploading…' : 'No demo yet' }));
            }
            body.appendChild(previewBox);
            if (mediaNote) body.appendChild(h('p', { class: 'lib-hint', text: mediaNote }));
            if (draft.mediaUrl) body.appendChild(h('p', { class: 'lib-hint', text: '🔒 Protected. Only you can replace or remove it here.' }));

            const urlInput = h('input', {
                class: 'form-input', type: 'url', inputmode: 'url', placeholder: 'Paste a GIF or video link (https://…)',
                value: draft.mediaUrl && !isLocalMedia(draft.mediaUrl) && !/^(demo|fx|edb):/.test(draft.mediaUrl) ? draft.mediaUrl : '', style: selectable
            });
            body.appendChild(h('div', { class: 'lib-url-row' },
                urlInput,
                h('button', {
                    class: 'btn btn-secondary lib-url-btn', text: 'USE LINK',
                    onclick: () => {
                        const url = urlInput.value.trim();
                        if (!/^https:\/\//i.test(url)) {
                            this.app.showToast('Paste a link that starts with https://');
                            return;
                        }
                        draft.mediaUrl = url;
                        draft.mediaType = guessMediaType(url);
                        mediaTouched = true;
                        mediaNote = '';
                        s.rerender();
                    }
                })
            ));

            const fileInput = h('input', { type: 'file', accept: 'image/gif,image/*,video/*', style: 'display: none;' });
            fileInput.addEventListener('change', async () => {
                const file = fileInput.files && fileInput.files[0];
                if (!file) return;
                if (file.size > MAX_UPLOAD_BYTES) {
                    this.app.showToast('That file is over 25 MB. Try a shorter clip.');
                    return;
                }
                uploading = true;
                s.rerender();
                const mediaType = guessMediaType(file.name, file.type);
                let url = '';
                try {
                    const res = await db.uploadExerciseMedia(file, existing ? existing.id : 'new');
                    if (res.status === 'ok' && res.url) {
                        url = res.url;
                        mediaNote = 'Uploaded. It will show on all your devices.';
                    }
                } catch (e) {
                    console.warn('Media upload failed:', e);
                }
                if (!url) {
                    try {
                        url = await saveLocalMedia(file);
                        mediaNote = 'Saved on this device only (cloud upload not available yet).';
                    } catch (e) {
                        mediaNote = "Couldn't save that file.";
                    }
                }
                uploading = false;
                // a failed upload leaves the current image as it was
                if (url) {
                    draft.mediaUrl = url;
                    draft.mediaType = mediaType;
                    mediaTouched = true;
                }
                s.rerender();
            });
            body.appendChild(fileInput);
            body.appendChild(h('button', {
                class: 'btn btn-secondary', text: '📱 PICK A GIF ALREADY ON THIS PHONE', disabled: uploading,
                onclick: () => {
                    playClickFeedback();
                    this.openLocalMediaPicker((item) => {
                        draft.mediaUrl = item.ref;
                        draft.mediaType = item.type;
                        mediaTouched = true;
                        mediaNote = 'Saved on this device only.';
                        s.rerender();
                    });
                }
            }));
            body.appendChild(h('button', {
                class: 'btn btn-secondary', text: uploading ? 'UPLOADING…' : '📁 UPLOAD GIF OR VIDEO', disabled: uploading,
                onclick: () => { playClickFeedback(); fileInput.click(); }
            }));
            if (draft.mediaUrl) {
                body.appendChild(h('button', {
                    class: 'btn btn-secondary lib-danger-text', text: 'REMOVE DEMO',
                    onclick: () => { draft.mediaUrl = ''; draft.mediaType = ''; mediaTouched = true; mediaNote = ''; s.rerender(); }
                }));
            }

            // --- Save / remove ---
            body.appendChild(h('button', {
                class: 'btn btn-success', style: 'margin-top: 12px;', text: 'SAVE EXERCISE', disabled: uploading,
                onclick: () => {
                    playClickFeedback();
                    if (!String(draft.name).trim()) {
                        nameInput.focus();
                        this.app.showToast('Give the exercise a name');
                        return;
                    }
                    let saved;
                    if (existing) {
                        const current = (store.getExercise(existing.id) || {}).mediaUrl || '';
                        const fields = { ...draft };
                        if (!mediaTouched || draft.mediaUrl === current) {
                            delete fields.mediaUrl;
                            delete fields.mediaType;
                        } else if (current && !confirm(draft.mediaUrl
                            ? `Replace the image for ${existing.name}?`
                            : `Remove the image from ${existing.name}?`)) {
                            return;
                        }
                        saved = store.saveExerciseDetails(existing.id, fields);
                    } else {
                        saved = store.createExercise(draft);
                    }
                    this.app.showToast(`Saved ${saved.name}`);
                    s.close();
                    this.app.refreshAfterLibraryChange();
                    if (onSaved) onSaved(saved);
                }
            }));
            if (existing) {
                body.appendChild(h('button', {
                    class: 'btn btn-danger', text: 'REMOVE FROM LIBRARY',
                    onclick: () => {
                        if (!confirm(`Remove ${existing.name} from your library and routines? Past workouts keep it in history.`)) return;
                        store.archiveExercise(existing.id);
                        s.close();
                        this.app.refreshAfterLibraryChange();
                        if (onSaved) onSaved(null);
                    }
                }));
            }
            body.appendChild(h('button', { class: 'btn btn-secondary', text: 'CANCEL', onclick: () => s.close() }));
        });
    }

    // ---------------------------------------------------------------------
    // Fullscreen demo viewer
    // ---------------------------------------------------------------------

    openMediaViewer(ex) {
        const media = createMediaElement(ex, 'lib-viewer-media');
        if (!media) return;
        const overlay = h('div', { class: 'modal-backdrop lib-viewer', role: 'dialog', 'aria-label': `${ex.name} demo` },
            h('div', { class: 'lib-viewer-inner' },
                h('div', { class: 'lib-viewer-title', text: ex.name }),
                media,
                ex.notes ? h('div', { class: 'lib-viewer-notes', text: ex.notes }) : null,
                h('div', { class: 'lib-hint', style: 'text-align: center; margin-top: 10px;', text: 'Tap anywhere to close' })
            )
        );
        overlay.addEventListener('click', () => overlay.remove());
        document.body.appendChild(overlay);
    }

    // ---------------------------------------------------------------------
    // Text size
    // ---------------------------------------------------------------------

    openTextSize() {
        this.openSheet('DISPLAY', (body, s) => {
            const theme = store.getSettings().theme === 'dark' ? 'dark' : 'light';
            const themeBtn = (value, label) => h('button', {
                class: `lib-mode-btn ${theme === value ? 'active' : ''}`,
                onclick: () => {
                    playClickFeedback();
                    store.setTheme(value);
                    this.app.applyAccessibilitySettings();
                    s.rerender();
                }
            }, h('span', { class: 'lib-mode-label', text: label }));
            body.appendChild(h('div', { class: 'lib-section-title', text: 'THEME' }));
            body.appendChild(h('div', { class: 'lib-mode-row', style: 'margin-bottom: 16px;' },
                themeBtn('light', '☀️ Light'),
                themeBtn('dark', '🌙 Dark')
            ));
            body.appendChild(h('div', { class: 'lib-section-title', text: 'TEXT SIZE' }));
            const scale = store.getSettings().textScale || 1;
            const pct = Math.round(scale * 100);
            const set = (val) => {
                store.setTextScale(val);
                this.app.applyAccessibilitySettings();
                s.rerender();
            };
            body.appendChild(h('div', { class: 'ts-row' },
                h('button', {
                    class: 'ts-btn', 'aria-label': 'Smaller text', disabled: scale <= TEXT_SCALE_MIN + 0.001,
                    onclick: () => { playClickFeedback(); set(scale - 0.1); }
                }, h('span', { style: 'font-size: 0.7em;', text: 'A' }), '−'),
                h('div', { class: 'ts-value', text: `${pct}%` }),
                h('button', {
                    class: 'ts-btn', 'aria-label': 'Bigger text', disabled: scale >= TEXT_SCALE_MAX - 0.001,
                    onclick: () => { playClickFeedback(); set(scale + 0.1); }
                }, 'A+')
            ));
            const slider = h('input', {
                type: 'range', class: 'ts-slider', min: String(TEXT_SCALE_MIN * 100), max: String(TEXT_SCALE_MAX * 100), step: '10',
                value: String(pct), 'aria-label': 'Text size'
            });
            slider.addEventListener('change', () => set(Number(slider.value) / 100));
            body.appendChild(slider);
            body.appendChild(h('div', { class: 'ts-preview' },
                h('div', { class: 'ts-preview-title', text: 'SQUAT • SET 2 OF 3' }),
                h('div', { class: 'ts-preview-weight', text: '100 KG' }),
                h('div', { class: 'ts-preview-body', text: 'Chest up, push the knees out, drive the hips up.' })
            ));
            body.appendChild(h('p', { class: 'lib-hint', text: 'Changes every screen right away and is remembered on all your devices.' }));
            body.appendChild(h('button', {
                class: 'btn btn-secondary', text: 'RESET TO 100%', disabled: pct === 100,
                onclick: () => { playClickFeedback(); set(1); }
            }));
            body.appendChild(h('button', { class: 'btn btn-primary', text: 'DONE', onclick: () => s.close() }));
        });
    }
}
