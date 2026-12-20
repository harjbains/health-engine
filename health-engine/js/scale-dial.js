/**
 * Starting Strength Tracker - Interactive Curved Bathroom-Scale Dial & Body Unit Converter
 * Renders a tactile curved analog dial inspired by classic bathroom scales:
 *  - Swipe left / right to smoothly adjust values with inertia & 0.1 snapping
 *  - Tap the scale to cycle units (Weight: lbs -> st lb -> kg | Measurements: in <-> cm)
 *  - Starts LOCKED so a stray touch can't move it; unlock with the lock button.
 *    It relocks itself after a few seconds without being touched.
 */

// How long the dial stays unlocked after the last touch
export const DIAL_AUTO_LOCK_MS = 6000;
// Finger must travel this far sideways before the dial starts to turn
const DRAG_START_PX = 10;

export const KG_TO_LB = 2.20462262185;
export const IN_TO_CM = 2.54;

export const BODY_METRICS = {
    weight: {
        key: 'weight',
        field: 'weightKg',
        label: 'Weight',
        shortLabel: 'Weight',
        unitGroup: 'weight',
        minMetric: 30,     // kg
        maxMetric: 250,    // kg
        defaultMetric: 80  // kg
    },
    body_fat: {
        key: 'body_fat',
        field: 'bodyFatPct',
        label: 'Body Fat',
        shortLabel: 'Body Fat',
        unitGroup: 'percent',
        minMetric: 3,      // %
        maxMetric: 60,     // %
        defaultMetric: 18  // %
    },
    chest: {
        key: 'chest',
        field: 'chestCm',
        label: 'Chest',
        shortLabel: 'Chest',
        unitGroup: 'length',
        minMetric: 50,     // cm
        maxMetric: 180,    // cm
        defaultMetric: 100 // cm
    },
    waist: {
        key: 'waist',
        field: 'waistCm',
        label: 'Waist',
        shortLabel: 'Waist',
        unitGroup: 'length',
        minMetric: 45,     // cm
        maxMetric: 180,    // cm
        defaultMetric: 85  // cm
    },
    hips: {
        key: 'hips',
        field: 'hipsCm',
        label: 'Hips',
        shortLabel: 'Hips',
        unitGroup: 'length',
        minMetric: 50,     // cm
        maxMetric: 185,    // cm
        defaultMetric: 98  // cm
    }
};

export const BODY_METRIC_ORDER = ['weight', 'body_fat', 'chest', 'waist', 'hips'];

export function getNextUnit(metricKey, currentUnit) {
    const meta = BODY_METRICS[metricKey];
    if (!meta) return currentUnit;
    if (meta.unitGroup === 'weight') {
        const order = ['lbs', 'st_lb', 'kg'];
        const idx = order.indexOf(currentUnit);
        return order[(idx + 1) % order.length];
    }
    if (meta.unitGroup === 'length') {
        return currentUnit === 'in' ? 'cm' : 'in';
    }
    return 'pct';
}

export function getUnitLabel(metricKey, unit) {
    const meta = BODY_METRICS[metricKey];
    if (!meta) return '';
    if (meta.unitGroup === 'percent') return '%';
    if (meta.unitGroup === 'weight') {
        if (unit === 'lbs') return 'lb';
        if (unit === 'st_lb') return 'st lb';
        return 'kg';
    }
    return unit === 'in' ? 'in' : 'cm';
}

export function toDisplayValue(canonicalMetricVal, metricKey, unit) {
    const meta = BODY_METRICS[metricKey];
    const v = Number(canonicalMetricVal);
    if (!meta || isNaN(v)) return 0;

    if (meta.unitGroup === 'weight') {
        if (unit === 'lbs' || unit === 'st_lb') {
            return v * KG_TO_LB;
        }
        return v; // kg
    }
    if (meta.unitGroup === 'length') {
        if (unit === 'in') {
            return v / IN_TO_CM;
        }
        return v; // cm
    }
    return v; // percent
}

export function fromDisplayValue(displayVal, metricKey, unit) {
    const meta = BODY_METRICS[metricKey];
    const v = Number(displayVal);
    if (!meta || isNaN(v)) return 0;

    if (meta.unitGroup === 'weight') {
        if (unit === 'lbs' || unit === 'st_lb') {
            return v / KG_TO_LB;
        }
        return v; // kg
    }
    if (meta.unitGroup === 'length') {
        if (unit === 'in') {
            return v * IN_TO_CM;
        }
        return v; // cm
    }
    return v; // percent
}

export function formatStoneLbParts(totalLbs) {
    const rounded = Math.round(Number(totalLbs) * 10) / 10;
    const sign = rounded < 0 ? -1 : 1;
    const absLbs = Math.abs(rounded);
    let stones = Math.floor(absLbs / 14);
    let remLbs = Number((absLbs - stones * 14).toFixed(1));
    if (remLbs >= 14) {
        stones += 1;
        remLbs = 0;
    }
    return { sign, stones, remLbs };
}

export function formatBodyValue(canonicalMetricVal, metricKey, unit) {
    if (canonicalMetricVal === null || canonicalMetricVal === undefined || isNaN(Number(canonicalMetricVal))) {
        return '--';
    }
    const meta = BODY_METRICS[metricKey];
    if (!meta) return String(canonicalMetricVal);

    const displayVal = toDisplayValue(canonicalMetricVal, metricKey, unit);
    if (meta.unitGroup === 'weight') {
        if (unit === 'st_lb') {
            const { stones, remLbs } = formatStoneLbParts(displayVal);
            return `${stones} st ${remLbs.toFixed(1)} lb`;
        }
        if (unit === 'lbs') {
            return `${displayVal.toFixed(1)} lb`;
        }
        return `${displayVal.toFixed(1)} kg`;
    }
    if (meta.unitGroup === 'length') {
        return `${displayVal.toFixed(1)} ${unit === 'in' ? 'in' : 'cm'}`;
    }
    return `${displayVal.toFixed(1)} %`;
}

export function formatBodyDelta(canonicalDelta, metricKey, unit) {
    if (canonicalDelta === null || canonicalDelta === undefined || isNaN(Number(canonicalDelta))) {
        return '--';
    }
    const meta = BODY_METRICS[metricKey];
    if (!meta) return '--';

    const displayDelta = toDisplayValue(canonicalDelta, metricKey, unit);
    const rounded = Math.round(displayDelta * 10) / 10;
    const sign = rounded > 0 ? '+' : rounded < 0 ? '-' : '';
    const absVal = Math.abs(rounded);

    if (meta.unitGroup === 'weight') {
        if (unit === 'st_lb') {
            if (absVal >= 14) {
                const { stones, remLbs } = formatStoneLbParts(absVal);
                return `${sign}${stones}st ${remLbs.toFixed(1)}lb`;
            }
            return `${sign}${absVal.toFixed(1)} lb`;
        }
        return `${sign}${absVal.toFixed(1)} ${unit === 'lbs' ? 'lb' : 'kg'}`;
    }
    if (meta.unitGroup === 'length') {
        return `${sign}${absVal.toFixed(1)} ${unit === 'in' ? 'in' : 'cm'}`;
    }
    return `${sign}${absVal.toFixed(1)} %`;
}

export class CurvedScaleDial {
    constructor(canvas, options = {}) {
        this.canvas = canvas;
        this.ctx = canvas ? canvas.getContext('2d') : null;
        this.onChange = options.onChange || (() => {});
        this.onTap = options.onTap || (() => {});
        this.onLockChange = options.onLockChange || (() => {});

        // Lock state: locked by default so the dial never moves by accident
        this.locked = true;
        this.autoLockTimer = null;
        this.dragEngaged = false;

        this.metricKey = 'weight';
        this.unit = 'kg';
        this.displayValue = 80.0;
        this.minDisplay = 30.0;
        this.maxDisplay = 250.0;

        // Interaction state
        this.isDragging = false;
        this.activePointerId = null;
        this.startX = 0;
        this.startY = 0;
        this.lastX = 0;
        this.lastTime = 0;
        this.startTime = 0;
        this.totalDragDist = 0;
        this.velocity = 0; // display units per ms
        this.inertiaFrame = null;
        this.lastWholeTick = Math.round(this.displayValue);

        // Visual geometry constants
        this.pixelsPerUnit = 128;

        this._bindEvents();
        this.resize();
    }

    setLocked(locked) {
        const next = !!locked;
        this._clearAutoLock();
        if (next) {
            this.cancelInertia();
            if (this.isDragging) {
                this.isDragging = false;
                this.activePointerId = null;
            }
        }
        const changed = next !== this.locked;
        this.locked = next;
        if (!next) this._armAutoLock();
        if (changed) {
            this.draw();
            this.onLockChange(this.locked);
        }
    }

    toggleLock() {
        this.setLocked(!this.locked);
    }

    _clearAutoLock() {
        if (this.autoLockTimer) {
            clearTimeout(this.autoLockTimer);
            this.autoLockTimer = null;
        }
    }

    _armAutoLock() {
        this._clearAutoLock();
        if (this.locked) return;
        this.autoLockTimer = setTimeout(() => {
            this.autoLockTimer = null;
            // Never lock mid-swipe or mid-glide; try again shortly
            if (this.isDragging || this.inertiaFrame) {
                this._armAutoLock();
                return;
            }
            this.setLocked(true);
        }, DIAL_AUTO_LOCK_MS);
    }

    configure({ metricKey, unit, canonicalValue }) {
        this.cancelInertia();
        // Switching to a different measurement locks the dial again
        if (metricKey !== this.metricKey) this.setLocked(true);
        this.metricKey = metricKey;
        this.unit = unit;
        const meta = BODY_METRICS[metricKey] || BODY_METRICS.weight;

        this.minDisplay = Number(toDisplayValue(meta.minMetric, metricKey, unit).toFixed(1));
        this.maxDisplay = Number(toDisplayValue(meta.maxMetric, metricKey, unit).toFixed(1));

        const rawDisplay = toDisplayValue(canonicalValue, metricKey, unit);
        this.displayValue = this._clamp(Math.round(rawDisplay * 10) / 10);
        this.lastWholeTick = Math.round(this.displayValue);
        this.draw();
    }

    setCanonicalValue(canonicalValue) {
        this.cancelInertia();
        const rawDisplay = toDisplayValue(canonicalValue, this.metricKey, this.unit);
        this.displayValue = this._clamp(Math.round(rawDisplay * 10) / 10);
        this.lastWholeTick = Math.round(this.displayValue);
        this.draw();
    }

    nudge(deltaDisplayUnits) {
        this.cancelInertia();
        const next = this._clamp(Math.round((this.displayValue + deltaDisplayUnits) * 10) / 10);
        if (next !== this.displayValue) {
            this.displayValue = next;
            this.draw();
            this._emitChange();
        }
    }

    _clamp(val) {
        return Math.max(this.minDisplay, Math.min(this.maxDisplay, val));
    }

    _emitChange() {
        const snappedDisplay = Math.round(this.displayValue * 10) / 10;
        const canonical = fromDisplayValue(snappedDisplay, this.metricKey, this.unit);
        this.onChange(canonical, snappedDisplay);
    }

    resize() {
        if (!this.canvas || !this.ctx) return;
        const rect = this.canvas.getBoundingClientRect();
        const cssWidth = Math.max(260, Math.floor(rect.width || this.canvas.parentElement?.clientWidth || 340));
        const cssHeight = Math.max(150, Math.floor(rect.height || 175));
        const dpr = Math.min(window.devicePixelRatio || 1, 3);

        if (this.canvas.width !== Math.floor(cssWidth * dpr) || this.canvas.height !== Math.floor(cssHeight * dpr)) {
            this.canvas.width = Math.floor(cssWidth * dpr);
            this.canvas.height = Math.floor(cssHeight * dpr);
        }
        this.cssWidth = cssWidth;
        this.cssHeight = cssHeight;
        this.dpr = dpr;
        // Scale sensitivity nicely across phone widths
        this.pixelsPerUnit = Math.max(108, Math.min(148, cssWidth * 0.36));
        this.draw();
    }

    cancelInertia() {
        if (this.inertiaFrame) {
            cancelAnimationFrame(this.inertiaFrame);
            this.inertiaFrame = null;
        }
        this.velocity = 0;
    }

    _bindEvents() {
        if (!this.canvas) return;

        this.canvas.addEventListener('pointerdown', (e) => {
            this.cancelInertia();
            this.isDragging = true;
            this.activePointerId = e.pointerId;
            this.startX = e.clientX;
            this.startY = e.clientY;
            this.lastX = e.clientX;
            this.startTime = performance.now();
            this.lastTime = this.startTime;
            this.totalDragDist = 0;
            this.velocity = 0;
            this.dragEngaged = false;
            if (this.locked) {
                // Let the page scroll normally; a quick tap still changes units
                return;
            }
            this._clearAutoLock();
            try {
                this.canvas.setPointerCapture(e.pointerId);
            } catch (_) {}
            e.preventDefault();
        });

        this.canvas.addEventListener('pointermove', (e) => {
            if (!this.isDragging || e.pointerId !== this.activePointerId) return;
            if (this.locked) return;
            const now = performance.now();

            // Dead zone: ignore small or mostly-vertical movement so a touch
            // or a page scroll doesn't nudge the value
            if (!this.dragEngaged) {
                const fromStartX = e.clientX - this.startX;
                const fromStartY = e.clientY - this.startY;
                this.totalDragDist = Math.abs(fromStartX);
                if (Math.abs(fromStartX) < DRAG_START_PX || Math.abs(fromStartX) < Math.abs(fromStartY)) {
                    e.preventDefault();
                    return;
                }
                this.dragEngaged = true;
                this.lastX = e.clientX;
                this.lastTime = now;
                e.preventDefault();
                return;
            }

            const dx = e.clientX - this.lastX;
            const dt = Math.max(1, now - this.lastTime);

            this.totalDragDist += Math.abs(dx);
            this.lastX = e.clientX;
            this.lastTime = now;

            // Dragging left increases the number under the red center pointer
            const deltaVal = -dx / this.pixelsPerUnit;
            const prevVal = this.displayValue;
            this.displayValue = this._clamp(this.displayValue + deltaVal);

            // Smooth velocity estimate
            const instantVel = deltaVal / dt;
            this.velocity = this.velocity * 0.6 + instantVel * 0.4;

            if (this.displayValue !== prevVal) {
                const wholeTick = Math.round(this.displayValue);
                if (wholeTick !== this.lastWholeTick) {
                    this.lastWholeTick = wholeTick;
                    try {
                        if ('vibrate' in navigator) navigator.vibrate(6);
                    } catch (_) {}
                }
                this.draw();
                this._emitChange();
            }
            e.preventDefault();
        });

        const finishPointer = (e) => {
            if (!this.isDragging || e.pointerId !== this.activePointerId) return;
            this.isDragging = false;
            this.activePointerId = null;
            try {
                this.canvas.releasePointerCapture(e.pointerId);
            } catch (_) {}

            const elapsed = performance.now() - this.startTime;
            const movedY = Math.abs(e.clientY - this.startY);
            const movedX = Math.abs(e.clientX - this.startX);

            // Quick tap without dragging -> cycle scale unit
            if (this.totalDragDist < 8 && movedX < 8 && movedY < 10 && elapsed < 350) {
                this.onTap();
                if (!this.locked) this._armAutoLock();
                return;
            }

            if (this.locked) return;
            this._armAutoLock();

            if (!this.dragEngaged) {
                // Never turned: leave the value exactly as it was
                return;
            }

            // Start inertial glide if flicked fast enough
            if (Math.abs(this.velocity) > 0.0008) {
                this._startInertia();
            } else {
                this._snapToTenth();
            }
        };

        this.canvas.addEventListener('pointerup', finishPointer);
        this.canvas.addEventListener('pointercancel', finishPointer);

        // Desktop scroll-wheel support
        this.canvas.addEventListener('wheel', (e) => {
            if (this.locked) return; // let the page scroll
            e.preventDefault();
            this._armAutoLock();
            const step = (e.deltaY > 0 || e.deltaX > 0) ? 0.1 : -0.1;
            this.nudge(step);
        }, { passive: false });

        window.addEventListener('resize', () => this.resize());
    }

    _snapToTenth() {
        this.displayValue = this._clamp(Math.round(this.displayValue * 10) / 10);
        this.draw();
        this._emitChange();
    }

    _startInertia() {
        let lastFrameTime = performance.now();
        const step = (now) => {
            const dt = Math.min(32, Math.max(8, now - lastFrameTime));
            lastFrameTime = now;

            const nextVal = this._clamp(this.displayValue + this.velocity * dt);
            const hitEdge = nextVal === this.minDisplay || nextVal === this.maxDisplay;
            this.displayValue = nextVal;
            this.velocity *= Math.pow(0.92, dt / 16);

            this.draw();
            this._emitChange();

            if (hitEdge || Math.abs(this.velocity) < 0.00025) {
                this.inertiaFrame = null;
                this.velocity = 0;
                this._snapToTenth();
                return;
            }
            this.inertiaFrame = requestAnimationFrame(step);
        };
        this.inertiaFrame = requestAnimationFrame(step);
    }

    _formatDialTickLabel(wholeInt) {
        if (this.metricKey === 'weight' && this.unit === 'st_lb') {
            const stones = Math.floor(wholeInt / 14);
            const lbs = wholeInt - stones * 14;
            return lbs === 0 ? `${stones}st` : `${stones}·${lbs}`;
        }
        return String(wholeInt);
    }

    draw() {
        if (!this.ctx || !this.cssWidth || !this.cssHeight) return;

        const ctx = this.ctx;
        const w = this.cssWidth;
        const h = this.cssHeight;
        const dpr = this.dpr || 1;

        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, w, h);

        // 1. Dark metallic housing backdrop
        const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
        bgGrad.addColorStop(0, '#1e293b');
        bgGrad.addColorStop(0.5, '#111827');
        bgGrad.addColorStop(1, '#090d16');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, w, h);

        // 2. Curved fan-shaped bathroom scale window geometry
        const cx = w / 2;
        const outerR = Math.max(290, w * 1.05);
        const dialBandHeight = h - 22;
        const innerR = outerR - dialBandHeight;
        const cy = outerR + 10; // places top apex of outer arc 10px from top edge

        // Angular half-span of the curved window
        const maxChordHalf = (w * 0.45);
        const halfAngle = Math.min(0.42, Math.asin(Math.min(0.92, maxChordHalf / outerR)));
        const startAngle = -Math.PI / 2 - halfAngle;
        const endAngle = -Math.PI / 2 + halfAngle;

        const buildWindowPath = () => {
            ctx.beginPath();
            ctx.arc(cx, cy, outerR, startAngle, endAngle, false);
            ctx.arc(cx, cy, innerR, endAngle, startAngle, true);
            ctx.closePath();
        };

        // Subtle outer recessed bezel glow/border
        ctx.save();
        buildWindowPath();
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#05080f';
        ctx.stroke();
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.stroke();
        ctx.restore();

        // Clip inside curved dial window
        ctx.save();
        buildWindowPath();
        ctx.clip();

        // Crisp white/ivory curved bathroom scale enamel face
        const faceGrad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
        faceGrad.addColorStop(0, '#cbd5e1');
        faceGrad.addColorStop(0.18, '#f1f5f9');
        faceGrad.addColorStop(0.75, '#ffffff');
        faceGrad.addColorStop(1, '#e2e8f0');
        ctx.fillStyle = faceGrad;
        ctx.fillRect(0, 0, w, h);

        // 3. Draw curved radial ticks & numerals
        const radiansPerUnit = this.pixelsPerUnit / outerR;
        const visibleUnitsHalf = (halfAngle / radiansPerUnit) + 0.6;
        const minTickTenth = Math.max(
            Math.round(this.minDisplay * 10),
            Math.floor((this.displayValue - visibleUnitsHalf) * 10)
        );
        const maxTickTenth = Math.min(
            Math.round(this.maxDisplay * 10),
            Math.ceil((this.displayValue + visibleUnitsHalf) * 10)
        );

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        for (let t = minTickTenth; t <= maxTickTenth; t++) {
            const val = t / 10;
            const diff = val - this.displayValue;
            const angle = -Math.PI / 2 + diff * radiansPerUnit;

            if (angle < startAngle - 0.08 || angle > endAngle + 0.08) continue;

            const isMajor = (t % 10 === 0);
            const isHalf = (!isMajor && t % 5 === 0);
            const isExactStone = isMajor && this.metricKey === 'weight' && this.unit === 'st_lb' && ((t / 10) % 14 === 0);

            const tickOuter = outerR - 3;
            const tickLen = isExactStone ? 34 : isMajor ? 28 : isHalf ? 19 : 11;
            const tickInner = tickOuter - tickLen;

            const cosA = Math.cos(angle);
            const sinA = Math.sin(angle);

            ctx.beginPath();
            ctx.moveTo(cx + cosA * tickOuter, cy + sinA * tickOuter);
            ctx.lineTo(cx + cosA * tickInner, cy + sinA * tickInner);
            ctx.strokeStyle = isExactStone ? '#0369a1' : isMajor ? '#0f172a' : isHalf ? '#334155' : '#64748b';
            ctx.lineWidth = isExactStone ? 3.2 : isMajor ? 2.4 : isHalf ? 1.6 : 1.1;
            ctx.stroke();

            if (isMajor) {
                const wholeInt = Math.round(val);
                const label = this._formatDialTickLabel(wholeInt);
                const labelR = tickInner - 26;
                const lx = cx + cosA * labelR;
                const ly = cy + sinA * labelR;

                ctx.save();
                ctx.translate(lx, ly);
                ctx.rotate(angle + Math.PI / 2);
                const isStLb = this.metricKey === 'weight' && this.unit === 'st_lb';
                ctx.font = isExactStone
                    ? '900 22px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
                    : isStLb
                        ? '800 18px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
                        : '800 25px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
                ctx.fillStyle = isExactStone ? '#0369a1' : '#0f172a';
                ctx.fillText(label, 0, 0);
                ctx.restore();
            }
        }

        // Subtle inner edge vignette shadows (top curve & side edges for curved-wheel realism)
        const sideShadowL = ctx.createLinearGradient(0, 0, w * 0.24, 0);
        sideShadowL.addColorStop(0, 'rgba(15, 23, 42, 0.28)');
        sideShadowL.addColorStop(1, 'rgba(15, 23, 42, 0)');
        ctx.fillStyle = sideShadowL;
        ctx.fillRect(0, 0, w * 0.25, h);

        const sideShadowR = ctx.createLinearGradient(w, 0, w * 0.76, 0);
        sideShadowR.addColorStop(0, 'rgba(15, 23, 42, 0.28)');
        sideShadowR.addColorStop(1, 'rgba(15, 23, 42, 0)');
        ctx.fillStyle = sideShadowR;
        ctx.fillRect(w * 0.75, 0, w * 0.25, h);

        // 4. Fixed Red Center Indicator Needle (classic bathroom scale red line)
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(cx, cy - outerR);
        ctx.lineTo(cx, cy - innerR);
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
        ctx.lineWidth = 5;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(cx, cy - outerR);
        ctx.lineTo(cx, cy - innerR);
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 2.6;
        ctx.stroke();

        // Small red indicator triangle at top apex of center line
        ctx.beginPath();
        ctx.moveTo(cx - 5, cy - outerR + 1);
        ctx.lineTo(cx + 5, cy - outerR + 1);
        ctx.lineTo(cx, cy - outerR + 9);
        ctx.closePath();
        ctx.fillStyle = '#dc2626';
        ctx.fill();
        ctx.restore();

        ctx.restore(); // end clip

        // Locked: grey veil over the face so it's obvious the dial won't turn
        if (this.locked) {
            ctx.save();
            buildWindowPath();
            ctx.fillStyle = 'rgba(15, 23, 42, 0.38)';
            ctx.fill();
            ctx.restore();
        }

        // Subtle inner rim highlight
        ctx.save();
        buildWindowPath();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.65)';
        ctx.stroke();
        ctx.restore();

        ctx.restore();
    }
}
