/**
 * Starting Strength Audio & Vibration helper
 * Uses Web Audio API for sound cues (100% offline, zero asset dependencies)
 */

let audioCtx = null;

function getAudioContext() {
    if (!audioCtx) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (AudioContextClass) {
            audioCtx = new AudioContextClass();
        }
    }
    // iPhone also reports 'interrupted' after a call or a spell in the background
    if (audioCtx && audioCtx.state !== 'running') {
        audioCtx.resume().catch(() => {});
    }
    return audioCtx;
}

export function playTimerCompleteBeep() {
    try {
        const ctx = getAudioContext();
        if (!ctx) return;

        // Play 3 short ascending beeps (880Hz, 1100Hz, 1320Hz)
        const beeps = [
            { freq: 880, start: 0, duration: 0.15 },
            { freq: 1100, start: 0.2, duration: 0.15 },
            { freq: 1320, start: 0.4, duration: 0.35 }
        ];

        beeps.forEach(({ freq, start, duration }) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();

            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, ctx.currentTime + start);

            gain.gain.setValueAtTime(0.3, ctx.currentTime + start);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + duration);

            osc.connect(gain);
            gain.connect(ctx.destination);

            osc.start(ctx.currentTime + start);
            osc.stop(ctx.currentTime + start + duration);
        });

        // Trigger vibration if supported on Android
        if ('vibrate' in navigator) {
            navigator.vibrate([200, 100, 200, 100, 400]);
        }
    } catch (e) {
        console.warn("Audio cue error:", e);
    }
}

/**
 * Call from a tap. iPhone only lets a page make sound once audio has been
 * started by a touch, so this gets it ready before the countdown needs it.
 */
export function unlockAudio() {
    try {
        const ctx = getAudioContext();
        if (!ctx || ctx.state === 'running') return;
        ctx.resume().catch(() => {});
        const src = ctx.createBufferSource();
        src.buffer = ctx.createBuffer(1, 1, 22050);
        src.connect(ctx.destination);
        src.start(0);
    } catch (e) {}
}

/**
 * Two short, level beeps, so they can't be confused with the three rising ones at zero.
 * Takes any audio context, so they can also be rendered offline.
 */
export function scheduleWarningBeeps(ctx, at) {
    [0, 0.28].forEach(start => {
        const t0 = at + start;
        const t1 = t0 + 0.16;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        // Triangle carries better than a sine over music in a gym
        osc.type = 'triangle';
        osc.frequency.value = 1000;
        gain.gain.setValueAtTime(0, t0);
        gain.gain.linearRampToValueAtTime(0.6, t0 + 0.01);
        gain.gain.setValueAtTime(0.6, t1 - 0.03);
        gain.gain.linearRampToValueAtTime(0, t1);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t1);
    });
}

/** Warning that the rest is nearly over. */
export function playRestWarning() {
    try {
        if ('vibrate' in navigator) navigator.vibrate([200, 100, 200]);
        const ctx = getAudioContext();
        if (!ctx) return;
        if (ctx.state === 'running') {
            scheduleWarningBeeps(ctx, ctx.currentTime);
            return;
        }
        // Sound was interrupted (a call, or the app was in the background). Only play
        // if it comes back promptly: a late warning would be misleading.
        const asked = Date.now();
        ctx.resume().then(() => {
            if (Date.now() - asked < 1500) scheduleWarningBeeps(ctx, ctx.currentTime);
        }).catch(() => {});
    } catch (e) {
        console.warn("Audio cue error:", e);
    }
}

export function playClickFeedback() {
    try {
        if ('vibrate' in navigator) {
            navigator.vibrate(20);
        }
    } catch (e) {}
}
