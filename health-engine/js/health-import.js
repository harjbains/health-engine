/**
 * Reads the figures an iPhone Shortcut takes from Apple Health, e.g.
 *   sleep=6.4 hr&rhr=58&steps=2577&steps_yesterday=3120&weight=134.2 kg&fat=31
 * They arrive on the clipboard or after a # in the address (that part is never sent to the server).
 */

const num = (raw) => {
    const m = String(raw).match(/\d+(?:[.,]\d+)?/);
    return m ? Number(m[0].replace(',', '.')) : NaN;
};

// "2,577 count" and "2 577" are whole numbers with a thousands separator
const whole = (raw) => {
    const m = String(raw).replace(/(\d)[,\s\u00a0\u202f](?=\d{3}(\D|$))/g, '$1').match(/\d+(?:\.\d+)?/);
    return m ? Math.round(Number(m[0])) : NaN;
};

function hours(raw) {
    const t = String(raw).toLowerCase();
    const clock = t.match(/(\d+):(\d{2})/);
    if (clock) return Number(clock[1]) + Number(clock[2]) / 60;
    const hm = t.match(/(\d+)\s*h[a-z]*\s*(\d+)\s*m/);
    if (hm) return Number(hm[1]) + Number(hm[2]) / 60;
    const n = /\d,\d{3}(\D|$)/.test(t) ? whole(t) : num(t);
    if (/\bs(ec)?/.test(t) || n > 1440) return n / 3600;
    if (/\bm(in)?/.test(t) || n > 24) return n / 60;
    return n;
}

function kilos(raw) {
    const t = String(raw).toLowerCase();
    const n = num(t);
    if (/lb|pound/.test(t)) return n / 2.20462;
    if (/st/.test(t)) return n * 6.35029;
    return n;
}

const within = (n, min, max) => (Number.isFinite(n) && n >= min && n <= max ? n : null);

// Only sensible figures come back; anything missing or odd is left out
export function parseHealthText(text) {
    const raw = {};
    String(text || '').slice(0, 2000).split(/[&\n;]+/).forEach(part => {
        const m = part.match(/^\s*#?\s*([a-z_]+)\s*[=:]\s*(.+?)\s*$/i);
        if (m) raw[m[1].toLowerCase()] = m[2];
    });
    const out = {};
    const put = (key, value) => { if (value !== null) out[key] = value; };
    if (raw.weight) put('weightKg', within(kilos(raw.weight), 20, 400));
    if (raw.fat) {
        const f = num(raw.fat);
        put('bodyFatPct', within(f > 0 && f < 1 ? f * 100 : f, 2, 75));
    }
    if (raw.sleep) {
        const h = within(hours(raw.sleep), 0.5, 20);
        put('sleepHours', h === null ? null : Math.round(h * 10) / 10);
    }
    if (raw.rhr) put('restingHr', within(Math.round(num(raw.rhr)), 25, 220));
    if (raw.steps) put('steps', within(whole(raw.steps), 0, 100000));
    if (raw.steps_yesterday) put('stepsYesterday', within(whole(raw.steps_yesterday), 0, 100000));
    return out;
}
