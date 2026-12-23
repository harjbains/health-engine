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

/** Length of the fog horn warning, in seconds. */
export const FOG_HORN_SECONDS = 2.3;

/**
 * Original synthesised fog horn: one short blast, then a long one that sags in pitch.
 * Takes any audio context, so it can also be rendered offline.
 */
export function scheduleFogHorn(ctx, at) {
    // Overdrive adds the upper harmonics a phone speaker needs to carry a low note
    const drive = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / (curve.length - 1)) * 2 - 1) * 3);
    drive.curve = curve;

    const body = ctx.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.value = 650;
    body.Q.value = 0.9;
    body.gain.value = 7;

    const out = ctx.createGain();
    out.gain.value = 0.42;
    drive.connect(body);
    body.connect(out);
    out.connect(ctx.destination);

    const blasts = [
        { start: 0, duration: 0.4 },
        { start: 0.6, duration: 1.7 }
    ];
    // A detuned pair gives the beating, brassy edge; an octave and a fifth sit on top
    const voices = [
        { freq: 98, detune: -9, level: 0.3 },
        { freq: 98, detune: 9, level: 0.3 },
        { freq: 196, detune: 4, level: 0.2 },
        { freq: 147, detune: 0, level: 0.12 }
    ];

    blasts.forEach(({ start, duration }) => {
        const t0 = at + start;
        const t1 = t0 + duration;

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.Q.value = 2;
        filter.frequency.setValueAtTime(250, t0);
        filter.frequency.exponentialRampToValueAtTime(2200, t0 + 0.12);
        filter.frequency.exponentialRampToValueAtTime(900, t1);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0, t0);
        env.gain.linearRampToValueAtTime(1, t0 + 0.05);
        env.gain.setValueAtTime(1, t1 - 0.2);
        env.gain.linearRampToValueAtTime(0, t1);
        filter.connect(env);
        env.connect(drive);

        voices.forEach(({ freq, detune, level }) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sawtooth';
            osc.detune.value = detune;
            osc.frequency.setValueAtTime(freq * 0.92, t0);
            osc.frequency.exponentialRampToValueAtTime(freq, t0 + 0.09);
            osc.frequency.setValueAtTime(freq, t1 - 0.3);
            osc.frequency.exponentialRampToValueAtTime(freq * 0.94, t1);
            gain.gain.value = level;
            osc.connect(gain);
            gain.connect(filter);
            osc.start(t0);
            osc.stop(t1);
        });
    });
}

/** Fog horn warning that the rest is nearly over. */
export function playFogHorn() {
    try {
        if ('vibrate' in navigator) navigator.vibrate([300, 150, 700]);
        const ctx = getAudioContext();
        if (!ctx) return;
        if (ctx.state === 'running') {
            scheduleFogHorn(ctx, ctx.currentTime);
            return;
        }
        // Sound was interrupted (a call, or the app was in the background). Only play
        // if it comes back promptly: a late horn would be misleading.
        const asked = Date.now();
        ctx.resume().then(() => {
            if (Date.now() - asked < 1500) scheduleFogHorn(ctx, ctx.currentTime);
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
