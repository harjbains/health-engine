/**
 * Starting Strength Tracker - Body Trends Analytics & Auto-Zoomed Chart Engine
 * Designed specifically for slow-moving body weight & circumference measurements:
 *  - Tight dynamic Y-axis zooming so 0.5 in / 2 lb shifts are clearly visible
 *  - Smooth moving-average trendline + early-warning momentum detection
 *  - Period comparisons (vs Last, 1 Month, 3 Months, 1 Year)
 *  - Interactive touch/mouse crosshair inspection + Fullscreen / 90° Landscape mode
 */

import {
    BODY_METRICS,
    toDisplayValue,
    formatBodyValue,
    formatBodyDelta,
    formatStoneLbParts
} from './scale-dial.js';

export const TIMEFRAME_OPTIONS = [
    { id: '3M', label: '3M', days: 95 },
    { id: '6M', label: '6M', days: 190 },
    { id: '1Y', label: '1Y', days: 375 },
    { id: '3Y', label: '3Y', days: 1110 },
    { id: 'ALL', label: 'ALL', days: Infinity }
];

function parseIsoDateMs(dateStr) {
    const parts = String(dateStr || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return 0;
    return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

export function formatShortDate(dateStr, includeYear = false) {
    const parts = String(dateStr || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return String(dateStr || '');
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    const opts = includeYear
        ? { day: 'numeric', month: 'short', year: '2-digit' }
        : { day: 'numeric', month: 'short' };
    return dt.toLocaleDateString(undefined, opts);
}

export function formatElapsedGap(days) {
    if (days === null || days === undefined || isNaN(days)) return 'First log';
    if (days <= 0) return 'Same day';
    if (days === 1) return '1d gap';
    if (days < 14) return `${days}d gap`;
    if (days < 45) return `${Math.round(days / 7)}w gap`;
    if (days < 365) return `${Math.round(days / 30.4)}m gap`;
    return `${(days / 365.25).toFixed(1)}y gap`;
}

/**
 * Whether a decrease in this metric is considered positive progress.
 * Weight, Body Fat, Waist, and Hips: down = positive (green), up = early warning (amber/red).
 * Chest: neutral (blue) since muscle gain vs fat loss varies by goal.
 */
export function isLowerPositive(metricKey) {
    return metricKey !== 'chest';
}

export function classifyDeltaTone(deltaMetric, metricKey) {
    if (deltaMetric === null || deltaMetric === undefined || isNaN(deltaMetric)) return 'neutral';
    // Ignore tiny floating noise
    const eps = metricKey === 'weight' ? 0.05 : 0.1;
    if (Math.abs(deltaMetric) < eps) return 'flat';
    if (!isLowerPositive(metricKey)) return 'neutral';
    return deltaMetric < 0 ? 'positive' : 'negative';
}

/**
 * Build chronological series (oldest -> newest) for a single metric,
 * with per-step delta, elapsed days, and 3-point smoothed trendline.
 */
export function buildFullMetricSeries(entries, metricKey) {
    const meta = BODY_METRICS[metricKey] || BODY_METRICS.weight;
    const valid = (entries || [])
        .filter(e => e && e[meta.field] !== null && e[meta.field] !== undefined && !isNaN(Number(e[meta.field])))
        .map(e => ({
            id: e.id || e.date,
            date: e.date,
            ms: parseIsoDateMs(e.date),
            value: Number(e[meta.field])
        }))
        .sort((a, b) => a.ms - b.ms);

    let prev = null;
    const out = valid.map((pt, idx) => {
        const delta = prev ? Number((pt.value - prev.value).toFixed(3)) : null;
        const daysSincePrev = prev ? Math.max(0, Math.round((pt.ms - prev.ms) / 86400000)) : null;
        prev = pt;
        return { ...pt, index: idx, delta, daysSincePrev };
    });

    // Compute smooth 3-point weighted moving average for the trendline
    for (let i = 0; i < out.length; i++) {
        if (i === 0) {
            out[i].trend = out[i].value;
        } else if (i === 1) {
            out[i].trend = (out[i - 1].value * 0.4) + (out[i].value * 0.6);
        } else {
            out[i].trend = (out[i - 2].value * 0.2) + (out[i - 1].value * 0.3) + (out[i].value * 0.5);
        }
    }

    return out;
}

export function filterSeriesByTimeframe(fullSeries, timeframeId = '1Y') {
    if (!fullSeries || fullSeries.length === 0) return [];
    const opt = TIMEFRAME_OPTIONS.find(o => o.id === timeframeId) || TIMEFRAME_OPTIONS[2];
    if (!isFinite(opt.days)) return fullSeries;

    const latestMs = fullSeries[fullSeries.length - 1].ms;
    const cutoffMs = latestMs - opt.days * 86400000;
    const filtered = fullSeries.filter(p => p.ms >= cutoffMs);

    // Ensure at least 2 points if available so a trend line can still be drawn
    if (filtered.length < 2 && fullSeries.length >= 2) {
        return fullSeries.slice(-Math.min(fullSeries.length, 4));
    }
    return filtered;
}

function findPointNearDaysAgo(fullSeries, targetDays, minDays, maxDays) {
    if (!fullSeries || fullSeries.length < 2) return null;
    const latest = fullSeries[fullSeries.length - 1];
    let best = null;
    let bestDist = Infinity;

    for (let i = fullSeries.length - 2; i >= 0; i--) {
        const pt = fullSeries[i];
        const ageDays = Math.round((latest.ms - pt.ms) / 86400000);
        if (ageDays >= minDays && ageDays <= maxDays) {
            const dist = Math.abs(ageDays - targetDays);
            if (dist < bestDist) {
                bestDist = dist;
                best = pt;
            }
        }
    }
    return best;
}

/**
 * Computes period comparisons & an early-warning momentum assessment.
 */
export function computeTrendInsights(fullSeries, metricKey, unit) {
    const meta = BODY_METRICS[metricKey] || BODY_METRICS.weight;
    if (!fullSeries || fullSeries.length === 0) {
        return {
            hasData: false,
            latest: null,
            vsPrev: null,
            vsMonth: null,
            vsQuarter: null,
            vsYear: null,
            signal: 'empty',
            signalBadge: 'NO DATA YET',
            signalTitle: `Log your first ${meta.label.toLowerCase()}`,
            signalDetail: 'Switch to the Log & Dial tab and swipe the scale to start tracking trends.'
        };
    }

    const latest = fullSeries[fullSeries.length - 1];
    const prev = fullSeries.length >= 2 ? fullSeries[fullSeries.length - 2] : null;
    const monthRef = findPointNearDaysAgo(fullSeries, 30, 14, 55);
    const quarterRef = findPointNearDaysAgo(fullSeries, 90, 56, 140);
    const yearRef = findPointNearDaysAgo(fullSeries, 365, 280, 460);

    const makeComp = (ref) => {
        if (!ref) return null;
        const delta = Number((latest.value - ref.value).toFixed(3));
        return {
            refDate: ref.date,
            refValue: ref.value,
            delta,
            tone: classifyDeltaTone(delta, metricKey),
            formattedDelta: formatBodyDelta(delta, metricKey, unit)
        };
    };

    const vsPrev = makeComp(prev);
    const vsMonth = makeComp(monthRef);
    const vsQuarter = makeComp(quarterRef);
    const vsYear = makeComp(yearRef);

    // Recent 3-entry momentum
    const recentWindow = fullSeries.slice(-Math.min(fullSeries.length, 4));
    const recentDelta = recentWindow.length >= 2
        ? Number((recentWindow[recentWindow.length - 1].value - recentWindow[0].value).toFixed(3))
        : 0;

    // Count consecutive upward steps for early warning
    let upStreak = 0;
    let downStreak = 0;
    for (let i = fullSeries.length - 1; i >= 1; i--) {
        const d = fullSeries[i].delta;
        if (d > 0.05) {
            if (downStreak > 0) break;
            upStreak++;
        } else if (d < -0.05) {
            if (upStreak > 0) break;
            downStreak++;
        } else {
            break;
        }
    }

    const latestStr = formatBodyValue(latest.value, metricKey, unit);
    const prevDeltaStr = vsPrev ? vsPrev.formattedDelta : null;
    const recentDeltaStr = formatBodyDelta(recentDelta, metricKey, unit);
    const qDeltaStr = vsQuarter ? vsQuarter.formattedDelta : null;

    let signal = 'steady';
    let signalBadge = '→ STEADY';
    let signalTitle = `${meta.label} holding steady at ${latestStr}`;
    let signalDetail = prev ? `Latest change: ${prevDeltaStr} since ${formatShortDate(prev.date, true)}.` : 'Add one more entry to unlock trend analysis.';

    if (fullSeries.length === 1) {
        signal = 'steady';
        signalBadge = 'BASELINE SET';
        signalTitle = `Starting ${meta.label.toLowerCase()}: ${latestStr}`;
        signalDetail = 'Log again next week to see your movement & momentum.';
    } else if (!isLowerPositive(metricKey)) {
        // Chest: neutral/informative
        signal = 'neutral';
        const dir = recentDelta > 0.15 ? '↑ INCREASING' : recentDelta < -0.15 ? '↓ DECREASING' : '→ STEADY';
        signalBadge = dir;
        signalTitle = `${meta.label}: ${latestStr} (${prevDeltaStr} vs last)`;
        signalDetail = qDeltaStr
            ? `3-month change: ${qDeltaStr} • Recent trend: ${recentDeltaStr}.`
            : `Recent ${recentWindow.length}-entry change: ${recentDeltaStr}.`;
    } else {
        const stepThreshold = metricKey === 'weight' ? 0.35 : 0.4; // kg or cm/pct
        const driftThreshold = metricKey === 'weight' ? 1.0 : 1.0;
        const quarterDriftedUp = Boolean(vsQuarter && vsQuarter.delta >= driftThreshold);
        const recentDriftedUp = recentDelta >= driftThreshold;

        if (downStreak >= 2 || (vsPrev && vsPrev.delta <= -stepThreshold && recentDelta <= -stepThreshold)) {
            signal = 'improving';
            signalBadge = '↓ POSITIVE TREND';
            signalTitle = `${meta.label} trending down (${recentDeltaStr} recently)`;
            signalDetail = `${prevDeltaStr} since ${formatShortDate(prev.date, true)}${qDeltaStr ? ` • 3M: ${qDeltaStr}` : ''}. Keep the momentum going!`;
        } else if (vsPrev && vsPrev.delta <= -stepThreshold && (recentDriftedUp || quarterDriftedUp)) {
            signal = 'turning';
            signalBadge = '↘ EARLY TURNAROUND';
            signalTitle = `Latest log dropped ${prevDeltaStr} to ${latestStr}`;
            signalDetail = qDeltaStr
                ? `Good reversal after drifting ${qDeltaStr} over 3 months. Stay consistent to confirm the drop.`
                : `Good reversal after drifting ${recentDeltaStr} over prior entries.`;
        } else if (vsPrev && vsPrev.delta <= -stepThreshold) {
            signal = 'improving';
            signalBadge = '↓ MOVING DOWN';
            signalTitle = `${meta.label} down ${prevDeltaStr} to ${latestStr}`;
            signalDetail = `Down since ${formatShortDate(prev.date, true)}${qDeltaStr ? ` • 3M: ${qDeltaStr}` : ''}. Positive direction.`;
        } else if (upStreak >= 2 || ((recentDriftedUp || quarterDriftedUp) && (!vsPrev || vsPrev.delta >= 0))) {
            signal = 'warning';
            signalBadge = '⚠️ EARLY WARNING';
            const driftText = recentDriftedUp ? `${recentDeltaStr} over last ${recentWindow.length} logs` : `${qDeltaStr} over 3 months`;
            signalTitle = `${meta.label} creeping up (${driftText})`;
            signalDetail = `Latest: ${prevDeltaStr} since ${formatShortDate(prev.date, true)}${qDeltaStr ? ` • 3M: ${qDeltaStr}` : ''}. Worth tightening early.`;
        } else if (vsPrev && vsPrev.delta >= stepThreshold) {
            signal = 'caution';
            signalBadge = '↗ WATCH CLOSELY';
            signalTitle = `Uptick of ${prevDeltaStr} to ${latestStr}`;
            signalDetail = qDeltaStr
                ? `3-month trend is ${qDeltaStr}. Check next log to confirm it does not become a trend.`
                : `Watch next weigh-in to make sure it settles back down.`;
        } else {
            signal = 'steady';
            signalBadge = '→ HOLDING STEADY';
            signalTitle = `${meta.label} steady around ${latestStr}`;
            signalDetail = `${prevDeltaStr} vs ${formatShortDate(prev.date, true)}${qDeltaStr ? ` • 3M: ${qDeltaStr}` : ''}.`;
        }
    }

    return {
        hasData: true,
        latest,
        vsPrev,
        vsMonth,
        vsQuarter,
        vsYear,
        signal,
        signalBadge,
        signalTitle,
        signalDetail
    };
}

const SCRUB_HOLD_MS = 220;
const SCRUB_SLOP_PX = 8;

/**
 * Interactive Auto-Zoomed High-DPI Trend Chart on <canvas>
 */
export class BodyTrendChart {
    constructor(canvas, options = {}) {
        this.canvas = canvas;
        this.ctx = canvas ? canvas.getContext('2d') : null;
        this.onInspect = options.onInspect || (() => {});
        // Inside the swipe area a quick sideways drag changes page, so touch has
        // to hold briefly before it scrubs along the graph
        this.holdToScrub = Boolean(options.holdToScrub);
        this.scrubbing = false;

        this.series = [];
        this.metricKey = 'weight';
        this.unit = 'kg';
        this.signal = 'steady';
        this.activeIndex = -1;
        this.isRotated90 = false;

        this.cssWidth = 320;
        this.cssHeight = 220;
        this.dpr = 1;
        this.plotRect = { left: 52, right: 16, top: 18, bottom: 32 };
        this.pointCoords = [];

        this._bindPointer();
    }

    setRotated(isRotated) {
        this.isRotated90 = Boolean(isRotated);
    }

    setData({ series, metricKey, unit, signal = 'steady' }) {
        this.series = Array.isArray(series) ? series : [];
        this.metricKey = metricKey;
        this.unit = unit;
        this.signal = signal;
        this.activeIndex = this.series.length > 0 ? this.series.length - 1 : -1;
        this.resize();
        this._emitInspect();
    }

    resize() {
        if (!this.canvas || !this.ctx) return;
        const rect = this.canvas.getBoundingClientRect();
        // When parent is CSS-rotated 90deg, getBoundingClientRect swaps visual width/height;
        // clientWidth / clientHeight gives the true pre-transform layout box of the canvas!
        const cssWidth = Math.max(240, Math.floor(this.canvas.clientWidth || rect.width || 320));
        const cssHeight = Math.max(170, Math.floor(this.canvas.clientHeight || rect.height || 220));
        const dpr = Math.min(window.devicePixelRatio || 1, 3);

        if (this.canvas.width !== Math.floor(cssWidth * dpr) || this.canvas.height !== Math.floor(cssHeight * dpr)) {
            this.canvas.width = Math.floor(cssWidth * dpr);
            this.canvas.height = Math.floor(cssHeight * dpr);
        }
        this.cssWidth = cssWidth;
        this.cssHeight = cssHeight;
        this.dpr = dpr;
        this.draw();
    }

    _bindPointer() {
        if (!this.canvas) return;
        let holdTimer = null;
        let start = null;

        const pickFromEvent = (e) => {
            if (!this.pointCoords.length) return;
            const rect = this.canvas.getBoundingClientRect();
            let localX;
            if (this.isRotated90) {
                // Element rotated +90deg clockwise: visual top-to-bottom maps to local X left-to-right!
                const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
                localX = relY * this.cssWidth;
            } else {
                const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
                localX = relX * this.cssWidth;
            }

            let bestIdx = 0;
            let bestDist = Infinity;
            for (let i = 0; i < this.pointCoords.length; i++) {
                const dist = Math.abs(this.pointCoords[i].x - localX);
                if (dist < bestDist) {
                    bestDist = dist;
                    bestIdx = i;
                }
            }
            if (bestIdx !== this.activeIndex) {
                this.activeIndex = bestIdx;
                this.draw();
                this._emitInspect();
            }
        };

        const beginScrub = (e) => {
            this.scrubbing = true;
            try { this.canvas.setPointerCapture(e.pointerId); } catch (_) {}
            pickFromEvent(e);
        };
        const cancelHold = () => {
            clearTimeout(holdTimer);
            holdTimer = null;
        };

        this.canvas.addEventListener('pointerdown', (e) => {
            cancelHold();
            if (!this.holdToScrub || e.pointerType === 'mouse') {
                beginScrub(e);
                return;
            }
            start = e;
            holdTimer = setTimeout(() => {
                holdTimer = null;
                beginScrub(start);
            }, SCRUB_HOLD_MS);
        });
        this.canvas.addEventListener('pointermove', (e) => {
            if (this.scrubbing) {
                pickFromEvent(e);
            } else if (holdTimer && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > SCRUB_SLOP_PX) {
                cancelHold(); // a swipe or a page scroll, not a hold
            }
        });
        const stop = (e) => {
            // Released before the hold without moving: a tap picks the nearest point
            if (holdTimer && e.type === 'pointerup') pickFromEvent(e);
            cancelHold();
            this.scrubbing = false;
            try { this.canvas.releasePointerCapture(e.pointerId); } catch (_) {}
        };
        this.canvas.addEventListener('pointerup', stop);
        this.canvas.addEventListener('pointercancel', stop);
        // Keep the page still while scrubbing
        this.canvas.addEventListener('touchmove', (e) => {
            if (this.scrubbing && e.cancelable) e.preventDefault();
        }, { passive: false });
    }

    _emitInspect() {
        if (this.activeIndex < 0 || this.activeIndex >= this.series.length) {
            this.onInspect(null);
            return;
        }
        this.onInspect(this.series[this.activeIndex]);
    }

    _formatAxisTick(displayVal) {
        if (this.metricKey === 'weight' && this.unit === 'st_lb') {
            const { stones, remLbs } = formatStoneLbParts(displayVal);
            return `${stones}st ${Math.round(remLbs)}`;
        }
        const decimals = Math.abs(displayVal) >= 100 ? 0 : 1;
        return displayVal.toFixed(decimals);
    }

    draw() {
        if (!this.ctx) return;
        const ctx = this.ctx;
        const w = this.cssWidth;
        const h = this.cssHeight;
        const dpr = this.dpr || 1;

        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, w, h);

        // Background
        ctx.fillStyle = '#0c1220';
        ctx.fillRect(0, 0, w, h);

        if (!this.series || this.series.length === 0) {
            ctx.fillStyle = '#64748b';
            ctx.font = '700 14px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('No measurements in this timeframe yet', w / 2, h / 2);
            ctx.restore();
            this.pointCoords = [];
            return;
        }

        // Convert to active display units for plotting
        const displayPts = this.series.map(p => ({
            raw: p,
            val: toDisplayValue(p.value, this.metricKey, this.unit),
            trend: toDisplayValue(p.trend, this.metricKey, this.unit)
        }));

        // Tight auto-zoomed Y bounds (so slow 0.5 in / 2 lb changes fill the chart!)
        let minVal = Infinity;
        let maxVal = -Infinity;
        for (const pt of displayPts) {
            if (pt.val < minVal) minVal = pt.val;
            if (pt.val > maxVal) maxVal = pt.val;
            if (pt.trend < minVal) minVal = pt.trend;
            if (pt.trend > maxVal) maxVal = pt.trend;
        }

        const minSpan = this.metricKey === 'weight'
            ? (this.unit === 'kg' ? 2.0 : 4.0)
            : (this.unit === 'in' || this.metricKey === 'body_fat' ? 1.5 : 3.0);

        let span = maxVal - minVal;
        if (span < minSpan) {
            const mid = (minVal + maxVal) / 2;
            minVal = mid - minSpan / 2;
            maxVal = mid + minSpan / 2;
            span = minSpan;
        } else {
            const pad = span * 0.16;
            minVal -= pad;
            maxVal += pad;
            span = maxVal - minVal;
        }

        const leftPad = (this.metricKey === 'weight' && this.unit === 'st_lb') ? 54 : 46;
        const rightPad = 16;
        const topPad = 18;
        const bottomPad = 30;
        const plotW = Math.max(40, w - leftPad - rightPad);
        const plotH = Math.max(40, h - topPad - bottomPad);

        const yFor = (val) => topPad + plotH - ((val - minVal) / span) * plotH;

        // X positioning by true chronological date (or evenly spaced if single date)
        const minMs = displayPts[0].raw.ms;
        const maxMs = displayPts[displayPts.length - 1].raw.ms;
        const msSpan = maxMs - minMs;
        const xFor = (pt, idx) => {
            if (displayPts.length === 1) return leftPad + plotW / 2;
            if (msSpan <= 0) return leftPad + (idx / (displayPts.length - 1)) * plotW;
            return leftPad + ((pt.raw.ms - minMs) / msSpan) * plotW;
        };

        // 1. Horizontal Gridlines + Y-axis labels
        const yTicks = 4;
        ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';

        for (let i = 0; i <= yTicks; i++) {
            const frac = i / yTicks;
            const v = minVal + frac * span;
            const y = yFor(v);

            ctx.beginPath();
            ctx.moveTo(leftPad, y);
            ctx.lineTo(w - rightPad, y);
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
            ctx.lineWidth = 1;
            ctx.stroke();

            ctx.fillStyle = '#94a3b8';
            ctx.fillText(this._formatAxisTick(v), leftPad - 7, y);
        }

        // Compute screen coordinates
        this.pointCoords = displayPts.map((pt, idx) => ({
            x: xFor(pt, idx),
            y: yFor(pt.val),
            trendY: yFor(pt.trend),
            raw: pt.raw,
            val: pt.val
        }));

        // Accent color based on momentum signal
        const palette = {
            improving: { stroke: '#22c55e', fillTop: 'rgba(34, 197, 94, 0.28)', fillBot: 'rgba(34, 197, 94, 0.01)' },
            turning: { stroke: '#38bdf8', fillTop: 'rgba(56, 189, 248, 0.26)', fillBot: 'rgba(56, 189, 248, 0.01)' },
            warning: { stroke: '#f59e0b', fillTop: 'rgba(245, 158, 11, 0.28)', fillBot: 'rgba(245, 158, 11, 0.01)' },
            caution: { stroke: '#f59e0b', fillTop: 'rgba(245, 158, 11, 0.24)', fillBot: 'rgba(245, 158, 11, 0.01)' },
            steady: { stroke: '#38bdf8', fillTop: 'rgba(56, 189, 248, 0.25)', fillBot: 'rgba(56, 189, 248, 0.01)' },
            neutral: { stroke: '#a855f7', fillTop: 'rgba(168, 85, 247, 0.25)', fillBot: 'rgba(168, 85, 247, 0.01)' }
        }[this.signal] || { stroke: '#38bdf8', fillTop: 'rgba(56, 189, 248, 0.25)', fillBot: 'rgba(56, 189, 248, 0.01)' };

        // 2. Soft Gradient Area Fill
        if (this.pointCoords.length >= 2) {
            const areaGrad = ctx.createLinearGradient(0, topPad, 0, topPad + plotH);
            areaGrad.addColorStop(0, palette.fillTop);
            areaGrad.addColorStop(1, palette.fillBot);

            ctx.beginPath();
            ctx.moveTo(this.pointCoords[0].x, topPad + plotH);
            for (const c of this.pointCoords) {
                ctx.lineTo(c.x, c.y);
            }
            ctx.lineTo(this.pointCoords[this.pointCoords.length - 1].x, topPad + plotH);
            ctx.closePath();
            ctx.fillStyle = areaGrad;
            ctx.fill();

            // 3. Raw Data Line
            ctx.beginPath();
            this.pointCoords.forEach((c, idx) => {
                if (idx === 0) ctx.moveTo(c.x, c.y);
                else ctx.lineTo(c.x, c.y);
            });
            ctx.strokeStyle = palette.stroke;
            ctx.lineWidth = 2.4;
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            ctx.stroke();

            // 4. Smooth Dashed Trendline (highlights real trajectory through weekly noise)
            if (this.pointCoords.length >= 3) {
                ctx.save();
                ctx.setLineDash([5, 4]);
                ctx.beginPath();
                this.pointCoords.forEach((c, idx) => {
                    if (idx === 0) ctx.moveTo(c.x, c.trendY);
                    else ctx.lineTo(c.x, c.trendY);
                });
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
                ctx.lineWidth = 1.6;
                ctx.stroke();
                ctx.restore();
            }
        }

        // 5. Color-coded Data Point Dots (green = positive step, amber/red = upward step)
        const showDots = this.pointCoords.length <= 45;
        this.pointCoords.forEach((c, idx) => {
            if (!showDots && idx !== this.activeIndex && idx !== this.pointCoords.length - 1) return;
            const tone = classifyDeltaTone(c.raw.delta, this.metricKey);
            const dotColor = tone === 'positive'
                ? '#22c55e'
                : tone === 'negative'
                    ? '#f59e0b'
                    : '#38bdf8';

            ctx.beginPath();
            ctx.arc(c.x, c.y, idx === this.activeIndex ? 5.5 : 3.2, 0, Math.PI * 2);
            ctx.fillStyle = dotColor;
            ctx.fill();
            if (idx === this.activeIndex) {
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 2;
                ctx.stroke();
            }
        });

        // 6. Active Crosshair Line
        if (this.activeIndex >= 0 && this.activeIndex < this.pointCoords.length) {
            const activePt = this.pointCoords[this.activeIndex];
            ctx.save();
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(activePt.x, topPad);
            ctx.lineTo(activePt.x, topPad + plotH);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
            ctx.lineWidth = 1.2;
            ctx.stroke();
            ctx.restore();
        }

        // 7. X-axis Date Labels (start, middle, end — zero collision)
        const includeYear = msSpan > 260 * 86400000;
        ctx.fillStyle = '#94a3b8';
        ctx.font = '700 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        ctx.textBaseline = 'top';

        const xLabelY = topPad + plotH + 8;
        if (this.pointCoords.length === 1) {
            ctx.textAlign = 'center';
            ctx.fillText(formatShortDate(this.pointCoords[0].raw.date, true), this.pointCoords[0].x, xLabelY);
        } else {
            const firstPt = this.pointCoords[0];
            const lastPt = this.pointCoords[this.pointCoords.length - 1];
            ctx.textAlign = 'left';
            ctx.fillText(formatShortDate(firstPt.raw.date, includeYear), leftPad, xLabelY);

            if (plotW > 200 && this.pointCoords.length >= 3) {
                const midIdx = Math.floor(this.pointCoords.length / 2);
                const midPt = this.pointCoords[midIdx];
                ctx.textAlign = 'center';
                ctx.fillText(formatShortDate(midPt.raw.date, includeYear), leftPad + plotW / 2, xLabelY);
            }

            ctx.textAlign = 'right';
            ctx.fillText(formatShortDate(lastPt.raw.date, includeYear), w - rightPad, xLabelY);
        }

        ctx.restore();
    }
}
