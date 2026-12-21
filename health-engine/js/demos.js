/**
 * Original animated exercise demos: a shaded side-view figure drawn in SVG that moves
 * between a start and an end pose, with the working muscles highlighted (red = main,
 * orange = helping). No downloads, works offline, no rate limits.
 *
 * Angles are in degrees for a direction: 0 = down, 90 = forward (right), 180 = up, 270 = back.
 * Arms are relative to the torso unless the pose sets armsAbs. Legs are absolute.
 * Stored on an exercise (optional) as mediaUrl "demo:<template>".
 */

const NS = 'http://www.w3.org/2000/svg';
const L = { torso: 44, upper: 24, fore: 22, thigh: 34, shin: 34, foot: 11, neck: 12, head: 9 };
const GROUND = 134;

const d = (a) => [Math.sin(a * Math.PI / 180), Math.cos(a * Math.PI / 180)];
const add = (p, a, len) => { const v = d(a); return [p[0] + v[0] * len, p[1] + v[1] * len]; };

// ---------------------------------------------------------------------------
// Poses
// ---------------------------------------------------------------------------

const STAND = { foot: [100, GROUND], torso: 180, legs: [[0, 0], [0, 0]], arms: [[0, 0], [0, 0]] };
const pose = (over) => ({ ...STAND, ...over });
const both = (a) => [a, a];

const BENCH = { type: 'bench', x: 48, y: 100, w: 96, h: 7 };
const SEAT = { type: 'bench', x: 70, y: 102, w: 44, h: 7 };

export const DEMO_TEMPLATES = {
    squat: {
        label: 'Barbell back squat', eq: 'barbell', eqAt: 'shoulder', eqOne: true,
        a: pose({ arms: both([330, 190]) }),
        b: pose({ torso: 142, legs: both([95, -30]), arms: both([330, 190]) })
    },
    goblet_squat: {
        label: 'Goblet squat', eq: 'dumbbell', eqOne: true,
        a: pose({ arms: both([25, 165]) }),
        b: pose({ torso: 158, legs: both([95, -28]), arms: both([25, 165]) })
    },
    split_squat: {
        label: 'Split squat', eq: 'dumbbell', props: [{ type: 'box', x: 34, y: 112, w: 26, h: 22 }],
        a: pose({ foot: [112, GROUND], legs: [[25, -8], [312, 262]] }),
        b: pose({ foot: [112, GROUND], legs: [[88, -12], [345, 270]] })
    },
    lunge: {
        label: 'Reverse lunge', eq: 'dumbbell',
        a: pose({ foot: [104, GROUND] }),
        b: pose({ foot: [104, GROUND], legs: [[85, -5], [348, 272]] })
    },
    step_up: {
        label: 'Step-up', eq: 'dumbbell', tall: true, props: [{ type: 'box', x: 96, y: 108, w: 46, h: 26 }],
        a: pose({ foot: [122, 108], legs: [[70, -25], [345, 0]] }),
        b: pose({ foot: [122, 108], legs: [[0, 0], [20, 340]] })
    },
    deadlift: {
        label: 'Deadlift', eq: 'barbell',
        a: pose({ torso: 112, legs: both([62, -25]), arms: both([0, 0]), armsAbs: true }),
        b: pose({ arms: both([0, 0]), armsAbs: true })
    },
    rdl: {
        label: 'Romanian deadlift', eq: 'dumbbell',
        a: pose({ arms: both([0, 0]), armsAbs: true }),
        b: pose({ torso: 100, legs: both([18, -8]), arms: both([0, 0]), armsAbs: true })
    },
    power_clean: {
        label: 'Power clean', eq: 'barbell',
        a: pose({ torso: 112, legs: both([62, -25]), arms: both([0, 0]), armsAbs: true }),
        b: pose({ legs: both([25, -12]), arms: both([25, 170]) })
    },
    bench_press: {
        label: 'Bench press', eq: 'barbell', props: [BENCH],
        a: { hip: [112, 94], torso: 270, legs: both([80, 0]), arms: both([180, 180]), armsAbs: true },
        b: { hip: [112, 94], torso: 270, legs: both([80, 0]), arms: both([28, 172]), armsAbs: true }
    },
    incline_press: {
        label: 'Incline press', eq: 'dumbbell', props: [{ type: 'incline', x: 66, y: 100 }],
        a: { hip: [112, 96], torso: 238, legs: both([88, 0]), arms: both([150, 150]), armsAbs: true },
        b: { hip: [112, 96], torso: 238, legs: both([88, 0]), arms: both([20, 160]), armsAbs: true }
    },
    db_fly: {
        label: 'Dumbbell fly', eq: 'dumbbell', props: [BENCH],
        a: { hip: [112, 94], torso: 270, legs: both([80, 0]), arms: both([180, 180]), armsAbs: true },
        b: { hip: [112, 94], torso: 270, legs: both([80, 0]), arms: [[238, 250], [122, 110]], armsAbs: true }
    },
    pullover: {
        label: 'Dumbbell pullover', eq: 'dumbbell', eqOne: true, props: [BENCH],
        a: { hip: [112, 94], torso: 270, legs: both([80, 0]), arms: both([180, 180]), armsAbs: true },
        b: { hip: [112, 94], torso: 270, legs: both([80, 0]), arms: both([262, 268]), armsAbs: true }
    },
    overhead_press: {
        label: 'Overhead press', eq: 'barbell', tall: true,
        a: pose({ arms: both([45, 168]) }),
        b: pose({ arms: both([176, 180]) })
    },
    seated_press: {
        label: 'Seated shoulder press', eq: 'dumbbell', props: [SEAT],
        a: { hip: [92, 98], torso: 180, legs: both([90, 0]), arms: both([60, 178]) },
        b: { hip: [92, 98], torso: 180, legs: both([90, 0]), arms: both([172, 180]) }
    },
    lateral_raise: {
        label: 'Lateral raise', eq: 'dumbbell',
        a: pose({ arms: [[8, 8], [352, 352]] }),
        b: pose({ arms: [[80, 86], [100, 94]] })
    },
    front_raise: {
        label: 'Front raise', eq: 'dumbbell',
        a: pose({ arms: both([4, 4]) }),
        b: pose({ arms: both([94, 94]) })
    },
    rear_delt_fly: {
        label: 'Rear delt fly', eq: 'dumbbell',
        a: pose({ torso: 108, legs: both([22, -10]), arms: both([0, 0]), armsAbs: true }),
        b: pose({ torso: 108, legs: both([22, -10]), arms: [[160, 168], [200, 192]], armsAbs: true })
    },
    barbell_row: {
        label: 'Bent-over row', eq: 'barbell',
        a: pose({ torso: 112, legs: both([28, -14]), arms: both([0, 0]), armsAbs: true }),
        b: pose({ torso: 112, legs: both([28, -14]), arms: both([300, 15]), armsAbs: true })
    },
    db_row: {
        label: 'Dumbbell row', eq: 'dumbbell',
        a: pose({ torso: 108, legs: both([28, -14]), arms: both([0, 0]), armsAbs: true }),
        b: pose({ torso: 108, legs: both([28, -14]), arms: both([300, 15]), armsAbs: true })
    },
    one_arm_row: {
        label: 'One-arm row', eq: 'dumbbell', eqOne: true, props: [{ type: 'bench', x: 112, y: 100, w: 64, h: 7 }],
        a: pose({ foot: [74, GROUND], torso: 100, legs: [[8, 0], [95, 0]], arms: [[0, 0], [8, 0]], armsAbs: true }),
        b: pose({ foot: [74, GROUND], torso: 100, legs: [[8, 0], [95, 0]], arms: [[300, 15], [8, 0]], armsAbs: true })
    },
    curl: {
        label: 'Bicep curl', eq: 'dumbbell',
        a: pose({ arms: both([4, 4]) }),
        b: pose({ arms: both([4, 150]) })
    },
    hammer_curl: {
        label: 'Hammer curl', eq: 'dumbbell',
        a: pose({ arms: both([4, 4]) }),
        b: pose({ arms: both([4, 150]) })
    },
    barbell_curl: {
        label: 'Barbell curl', eq: 'barbell',
        a: pose({ arms: both([4, 4]) }),
        b: pose({ arms: both([4, 150]) })
    },
    triceps_overhead: {
        label: 'Overhead triceps extension', eq: 'dumbbell', tall: true, eqOne: true,
        a: pose({ arms: both([162, 172]) }),
        b: pose({ arms: both([160, 300]) })
    },
    close_grip_bench: {
        label: 'Close-grip bench press', eq: 'barbell', props: [BENCH],
        a: { hip: [112, 94], torso: 270, legs: both([80, 0]), arms: both([180, 180]), armsAbs: true },
        b: { hip: [112, 94], torso: 270, legs: both([80, 0]), arms: both([40, 168]), armsAbs: true }
    },
    db_bench: {
        label: 'Dumbbell bench press', eq: 'dumbbell', props: [BENCH],
        a: { hip: [112, 94], torso: 270, legs: both([80, 0]), arms: both([180, 180]), armsAbs: true },
        b: { hip: [112, 94], torso: 270, legs: both([80, 0]), arms: both([28, 172]), armsAbs: true }
    },
    calf_raise: {
        label: 'Calf raise', eq: 'dumbbell',
        a: pose({}),
        b: pose({ lift: 8, footAngle: 50 })
    },
    glute_bridge: {
        label: 'Glute bridge', eq: 'dumbbell', eqOne: true, eqAt: 'hip',
        a: { hip: [98, 124], torso: 272, legs: both([118, 8]), arms: both([88, 88]), armsAbs: true, footAngle: 90 },
        b: { hip: [98, 100], torso: 248, legs: both([88, 352]), arms: both([66, 88]), armsAbs: true, footAngle: 90 }
    },
    plank: {
        label: 'Plank', eq: 'none',
        a: { hip: [102, 112], torso: 262, legs: both([97, 97]), arms: both([0, 270]), armsAbs: true, footAngle: 0 },
        b: { hip: [102, 109], torso: 263, legs: both([96, 96]), arms: both([0, 270]), armsAbs: true, footAngle: 0 }
    },
    russian_twist: {
        label: 'Russian twist', eq: 'dumbbell', eqOne: true,
        a: { hip: [92, 126], torso: 222, legs: both([132, 20]), arms: both([110, 110]), armsAbs: true },
        b: { hip: [92, 126], torso: 222, legs: both([132, 20]), arms: both([70, 72]), armsAbs: true }
    },
    walk: {
        label: 'Treadmill walk', eq: 'none', props: [{ type: 'treadmill' }], ground: 124,
        a: pose({ foot: [96, 124], legs: [[22, 0], [338, 352]], arms: [[340, 350], [25, 40]] }),
        b: pose({ foot: [96, 124], legs: [[338, 352], [22, 0]], arms: [[25, 40], [340, 350]] })
    }
};

// Best demo for the app's own lifts and the PureHim plan
const BY_ID = {
    squat: 'squat', bench_press: 'bench_press', deadlift: 'deadlift', overhead_press: 'overhead_press', power_clean: 'power_clean',
    custom_db_incline_press: 'incline_press', custom_db_flyes: 'db_fly', custom_close_grip_bench: 'close_grip_bench',
    custom_overhead_db_triceps_ext: 'triceps_overhead', custom_db_bulgarian_split_squat: 'split_squat',
    custom_db_goblet_squat: 'goblet_squat', custom_standing_db_calf_raise: 'calf_raise', custom_db_reverse_lunge: 'lunge',
    custom_barbell_bent_over_row: 'barbell_row', custom_one_arm_db_row: 'one_arm_row', custom_db_pullover: 'pullover',
    custom_barbell_curl: 'barbell_curl', custom_db_hammer_curl: 'hammer_curl', custom_seated_db_shoulder_press: 'seated_press',
    custom_db_lateral_raise: 'lateral_raise', custom_db_rear_delt_fly: 'rear_delt_fly', custom_db_front_raise: 'front_raise',
    custom_plank: 'plank', custom_db_russian_twist: 'russian_twist', custom_db_romanian_deadlift: 'rdl',
    custom_db_step_up: 'step_up', custom_db_glute_bridge: 'glute_bridge', custom_db_flat_bench_press: 'db_bench',
    custom_db_bent_over_row: 'db_row', custom_db_shoulder_press: 'seated_press', custom_db_bicep_curl: 'curl',
    custom_db_triceps_extension: 'triceps_overhead', custom_treadmill_walk: 'walk'
};

// For exercises you create yourself: first keyword that matches the name wins
const BY_NAME = [
    [/goblet/, 'goblet_squat'], [/split squat|bulgarian/, 'split_squat'], [/squat/, 'squat'],
    [/lunge/, 'lunge'], [/step.?up/, 'step_up'],
    [/romanian|rdl|stiff/, 'rdl'], [/deadlift/, 'deadlift'], [/clean/, 'power_clean'],
    [/close.?grip/, 'close_grip_bench'], [/incline/, 'incline_press'], [/fly|flye/, 'db_fly'], [/pullover/, 'pullover'],
    [/(dumbbell|db).*(bench|chest) press|(bench|chest) press.*(dumbbell|db)/, 'db_bench'], [/bench|chest press|push.?up/, 'bench_press'],
    [/seated.*press|shoulder press|arnold/, 'seated_press'], [/overhead press|military|ohp|press/, 'overhead_press'],
    [/lateral|side raise/, 'lateral_raise'], [/front raise/, 'front_raise'], [/rear delt|reverse fly/, 'rear_delt_fly'],
    [/one.?arm.*row/, 'one_arm_row'], [/(dumbbell|db).*row/, 'db_row'], [/row/, 'barbell_row'],
    [/tricep|skull/, 'triceps_overhead'], [/hammer/, 'hammer_curl'], [/barbell curl|ez.*curl/, 'barbell_curl'], [/curl/, 'curl'],
    [/calf/, 'calf_raise'], [/bridge|hip thrust/, 'glute_bridge'], [/plank/, 'plank'], [/twist/, 'russian_twist'],
    [/treadmill|walk|run|jog/, 'walk']
];

export function findDemoTemplate(ex) {
    if (!ex) return null;
    if (BY_ID[ex.id]) return BY_ID[ex.id];
    const name = String(ex.name || '').toLowerCase();
    const hit = BY_NAME.find(([re]) => re.test(name));
    return hit ? hit[1] : null;
}

export function isDemoMedia(url) {
    return String(url || '').startsWith('demo:');
}

export function demoRef(template) {
    return `demo:${template}`;
}

// ---------------------------------------------------------------------------
// Muscles worked: [main, helping]
// ---------------------------------------------------------------------------

export const MUSCLE_NAMES = {
    chest: 'Chest', shoulders: 'Shoulders', triceps: 'Triceps', biceps: 'Biceps', forearms: 'Forearms',
    back: 'Back', traps: 'Traps', lower_back: 'Lower back', abs: 'Abs', obliques: 'Obliques',
    glutes: 'Glutes', quads: 'Quads', hamstrings: 'Hamstrings', calves: 'Calves'
};

export const DEMO_MUSCLES = {
    squat: [['quads', 'glutes'], ['hamstrings', 'lower_back']],
    goblet_squat: [['quads', 'glutes'], ['abs']],
    split_squat: [['quads', 'glutes'], ['hamstrings']],
    lunge: [['quads', 'glutes'], ['hamstrings']],
    step_up: [['quads', 'glutes'], ['hamstrings', 'calves']],
    deadlift: [['glutes', 'hamstrings', 'lower_back'], ['quads', 'back', 'traps', 'forearms']],
    rdl: [['hamstrings', 'glutes'], ['lower_back']],
    power_clean: [['glutes', 'quads', 'traps'], ['hamstrings', 'shoulders', 'calves']],
    bench_press: [['chest'], ['triceps', 'shoulders']],
    incline_press: [['chest', 'shoulders'], ['triceps']],
    db_fly: [['chest'], ['shoulders']],
    pullover: [['back', 'chest'], ['triceps']],
    overhead_press: [['shoulders'], ['triceps', 'traps']],
    seated_press: [['shoulders'], ['triceps', 'traps']],
    lateral_raise: [['shoulders'], ['traps']],
    front_raise: [['shoulders'], ['chest']],
    rear_delt_fly: [['shoulders', 'back'], ['traps']],
    barbell_row: [['back'], ['biceps', 'shoulders', 'lower_back']],
    db_row: [['back'], ['biceps', 'shoulders']],
    one_arm_row: [['back'], ['biceps', 'shoulders']],
    curl: [['biceps'], ['forearms']],
    hammer_curl: [['biceps', 'forearms'], []],
    barbell_curl: [['biceps'], ['forearms']],
    triceps_overhead: [['triceps'], []],
    close_grip_bench: [['triceps', 'chest'], ['shoulders']],
    db_bench: [['chest'], ['triceps', 'shoulders']],
    calf_raise: [['calves'], []],
    glute_bridge: [['glutes'], ['hamstrings']],
    plank: [['abs'], ['shoulders', 'obliques']],
    russian_twist: [['abs', 'obliques'], []],
    walk: [['quads', 'calves'], ['glutes', 'hamstrings']]
};

/** Names of the muscles a demo works, e.g. { main: ['Quads', 'Glutes'], helping: ['Hamstrings'] } */
export function demoMuscles(template) {
    const [main = [], helping = []] = DEMO_MUSCLES[template] || [];
    const names = (list) => list.map(m => MUSCLE_NAMES[m] || m);
    return { main: names(main), helping: names(helping) };
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

function lerp(a, b, t) { return a + (b - a) * t; }
function lerpAngle(a, b, t) {
    let diff = ((b - a) % 360 + 540) % 360 - 180;
    return a + diff * t;
}

function mixPose(a, b, t) {
    const out = { ...a };
    out.torso = lerpAngle(a.torso, b.torso, t);
    out.legs = a.legs.map((l, i) => [lerpAngle(l[0], b.legs[i][0], t), lerpAngle(l[1], b.legs[i][1], t)]);
    out.arms = a.arms.map((l, i) => [lerpAngle(l[0], b.arms[i][0], t), lerpAngle(l[1], b.arms[i][1], t)]);
    out.lift = lerp(a.lift || 0, b.lift || 0, t);
    out.footAngle = lerpAngle(a.footAngle ?? 90, b.footAngle ?? 90, t);
    if (a.hip && b.hip) out.hip = [lerp(a.hip[0], b.hip[0], t), lerp(a.hip[1], b.hip[1], t)];
    if (a.foot && b.foot) out.foot = [lerp(a.foot[0], b.foot[0], t), lerp(a.foot[1], b.foot[1], t)];
    return out;
}

// Joint positions plus each segment's absolute direction
function joints(p) {
    let hip;
    if (p.hip) {
        hip = p.hip;
    } else {
        const [th, sh] = p.legs[0];
        const k = add([0, 0], th, L.thigh);
        const an = add(k, sh, L.shin);
        hip = [p.foot[0] - an[0], p.foot[1] - an[1] - (p.lift || 0)];
    }
    const shoulder = add(hip, p.torso, L.torso);
    const off = p.armsAbs ? 0 : p.torso - 180;
    const arms = p.arms.map(([ua, fa]) => {
        const elbow = add(shoulder, ua + off, L.upper);
        return { upper: ua + off, fore: fa + off, elbow, hand: add(elbow, fa + off, L.fore) };
    });
    const legs = p.legs.map(([th, sh]) => {
        const knee = add(hip, th, L.thigh);
        const ankle = add(knee, sh, L.shin);
        return { thigh: th, shin: sh, foot: p.footAngle ?? 90, knee, ankle };
    });
    return { hip, shoulder, arms, legs, torso: p.torso };
}

function el(tag, attrs = {}) {
    const n = document.createElementNS(NS, tag);
    Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, String(v)));
    return n;
}

const f1 = (n) => (Math.round(n * 10) / 10).toString();

// Smooth closed outline through points (Catmull-Rom as cubic Béziers)
function smooth(pts) {
    const n = pts.length;
    let dStr = `M ${f1(pts[0][0])} ${f1(pts[0][1])}`;
    for (let i = 0; i < n; i++) {
        const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
        const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
        const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
        dStr += ` C ${f1(c1[0])} ${f1(c1[1])} ${f1(c2[0])} ${f1(c2[1])} ${f1(p2[0])} ${f1(p2[1])}`;
    }
    return dStr + ' Z';
}

// A limb drawn along +x from its joint, r1 wide at the joint and r2 at the far end.
// bulge widens one side in the middle (negative = front, positive = back).
function limb(len, r1, r2, frontBulge = 1, backBulge = 1) {
    const rm = (r1 + r2) / 2;
    return smooth([
        [-r1 * 0.75, 0], [0, -r1], [len * 0.45, -(rm + frontBulge)], [len, -r2],
        [len + r2 * 0.8, 0], [len, r2], [len * 0.45, rm + backBulge], [0, r1]
    ]);
}

// Body shapes in each segment's own frame: x runs along the segment from its joint.
// For the torso +y is the chest side; for arms and legs -y is the front.
const SHAPES = {
    torso: smooth([[-7, 1], [-4, -9], [5, -11], [17, -8], [29, -9.5], [41, -9], [48, -5], [50, 1],
        [46, 8], [36, 11], [27, 9.5], [16, 8.5], [5, 9.5], [-4, 7]]),
    neck: limb(12, 4.2, 4, 0, 0),
    thigh: limb(L.thigh, 9.5, 6, 1.6, 0.8),
    shin: smooth([[-4, 0], [0, -5.6], [17, -4.2], [L.shin, -3.4], [L.shin + 3, 0], [L.shin, 3.6], [22, 4.4], [10, 7], [1, 5.6]]),
    foot: smooth([[-4.5, -1.5], [-1, -4], [6, -2.6], [11.5, -0.6], [13, 2.4], [5, 3.6], [-3.5, 3.4]]),
    upper: limb(L.upper, 6.4, 4.4, 1, 1.2),
    fore: limb(L.fore, 4.4, 3, 0.8, 0.6)
};

// Muscle areas: [segment, cx, cy, rx, ry]
const MUSCLE_AREAS = {
    chest: [['torso', 36, 8.5, 8, 4.6]],
    abs: [['torso', 16, 7.2, 10.5, 3.4]],
    obliques: [['torso', 15, 1.5, 9, 4]],
    back: [['torso', 30, -7, 11, 4.6]],
    lower_back: [['torso', 13, -6.6, 7, 3.4]],
    traps: [['torso', 46, -3.5, 5, 3.6]],
    glutes: [['torso', 1, -6.5, 8.5, 6]],
    quads: [['thigh', 17, -4.2, 14, 5]],
    hamstrings: [['thigh', 17, 3.8, 13, 4.2]],
    calves: [['shin', 12, 3, 9.5, 4]],
    shoulders: [['upper', 2, 0, 8, 6.8]],
    biceps: [['upper', 13.5, -2.6, 8, 3.2]],
    triceps: [['upper', 12.5, 2.6, 9, 3.2]],
    forearms: [['fore', 6.5, 0, 7.5, 4]]
};

let uid = 0;

function defs(svg, id) {
    const d = el('defs');
    const grad = (gid, y1, y2, stops, units = 'userSpaceOnUse') => {
        const g = el('linearGradient', { id: gid, x1: 0, y1, x2: 0, y2, gradientUnits: units });
        stops.forEach(([o, c]) => g.appendChild(el('stop', { offset: o, 'stop-color': c })));
        d.appendChild(g);
    };
    const skin = [[0, '#9aa8bc'], [0.32, '#e9eef5'], [0.55, '#c9d3e0'], [1, '#7f8ca1']];
    grad(`${id}-tor`, -11, 11, skin);
    grad(`${id}-lim`, -7, 7, skin);
    grad(`${id}-m1`, 0, 1, [[0, '#ff7a63'], [0.45, '#ef4a37'], [1, '#c02c1f']], 'objectBoundingBox');
    grad(`${id}-m2`, 0, 1, [[0, '#ffc07a'], [0.5, '#ffa04a'], [1, '#e07b26']], 'objectBoundingBox');
    grad(`${id}-pad`, 0, 1, [[0, '#56637a'], [1, '#2f3a4d']], 'objectBoundingBox');
    Object.entries(SHAPES).forEach(([k, path]) => {
        const c = el('clipPath', { id: `${id}-c-${k}` });
        c.appendChild(el('path', { d: path }));
        d.appendChild(c);
    });
    const head = el('clipPath', { id: `${id}-c-head` });
    head.appendChild(el('ellipse', { cx: 62, cy: 1, rx: 9.6, ry: 8.4 }));
    d.appendChild(head);
    svg.appendChild(d);
}

function drawProps(svg, tpl, id) {
    const ground = tpl.ground || GROUND;
    const treadmill = (tpl.props || []).some(p => p.type === 'treadmill');
    const floor = ground + (treadmill ? 8 : 0);
    svg.appendChild(el('rect', { x: -20, y: floor, width: 240, height: 60, class: 'dm-floor' }));
    svg.appendChild(el('line', { x1: -20, y1: floor, x2: 220, y2: floor, class: 'dm-ground' }));
    const leg = (x, y, h) => svg.appendChild(el('rect', { x, y, width: 4, height: h, rx: 1, class: 'dm-prop-leg' }));
    const pad = (x, y, w, h) => svg.appendChild(el('rect', { x, y, width: w, height: h, rx: 3, fill: `url(#${id}-pad)`, class: 'dm-pad' }));
    (tpl.props || []).forEach(p => {
        if (p.type === 'bench') {
            leg(p.x + 8, p.y + p.h, ground - p.y - p.h);
            leg(p.x + p.w - 12, p.y + p.h, ground - p.y - p.h);
            svg.appendChild(el('rect', { x: p.x + 4, y: ground - 3, width: p.w - 8, height: 3, rx: 1.5, class: 'dm-prop-leg' }));
            pad(p.x, p.y, p.w, p.h);
        } else if (p.type === 'box') {
            svg.appendChild(el('rect', { x: p.x, y: p.y, width: p.w, height: p.h, rx: 3, class: 'dm-box' }));
            svg.appendChild(el('rect', { x: p.x, y: p.y, width: p.w, height: 4, rx: 2, class: 'dm-box-top' }));
        } else if (p.type === 'incline') {
            leg(p.x + 40, p.y + 5, ground - p.y - 5);
            leg(p.x + 70, p.y + 5, ground - p.y - 5);
            svg.appendChild(el('path', { d: `M ${p.x + 42} ${p.y + 4} L ${p.x + 14} ${ground}`, class: 'dm-strut' }));
            svg.appendChild(el('path', { d: `M ${p.x + 44} ${p.y} L ${p.x - 4} ${p.y - 36}`, class: 'dm-incline', stroke: `url(#${id}-pad)` }));
            pad(p.x + 36, p.y - 2, 42, 7);
        } else if (p.type === 'treadmill') {
            svg.appendChild(el('rect', { x: 36, y: ground, width: 132, height: 8, rx: 4, fill: `url(#${id}-pad)` }));
            svg.appendChild(el('path', { d: `M 160 ${ground} L 168 ${ground - 62}`, class: 'dm-strut' }));
            svg.appendChild(el('path', { d: `M 160 ${ground - 64} L 182 ${ground - 68}`, class: 'dm-incline', stroke: `url(#${id}-pad)` }));
        }
    });
}

// One body segment: the shaded shape, its highlighted muscles, and a darker veil for the far side
function segment(kind, id, far, muscles) {
    const g = el('g', { class: `dm-seg dm-${kind}` });
    const fill = kind === 'torso' ? `url(#${id}-tor)` : `url(#${id}-lim)`;
    g.appendChild(el('path', { d: SHAPES[kind], fill, class: 'dm-body' }));
    const clip = el('g', { 'clip-path': `url(#${id}-c-${kind})` });
    muscles.forEach(([name, level]) => {
        (MUSCLE_AREAS[name] || []).filter(a => a[0] === kind).forEach(([, cx, cy, rx, ry]) => {
            clip.appendChild(el('ellipse', { cx, cy, rx, ry, fill: `url(#${id}-m${level})`, class: 'dm-muscle' }));
        });
    });
    if (kind === 'torso') {
        // head and neck ride on the torso
        const neck = el('path', { d: SHAPES.neck, fill: `url(#${id}-lim)`, class: 'dm-body', transform: 'translate(44 -0.5)' });
        g.insertBefore(neck, g.firstChild);
        const head = el('g', {});
        head.appendChild(el('ellipse', { cx: 62, cy: 1, rx: 9.6, ry: 8.4, fill: `url(#${id}-tor)`, class: 'dm-body' }));
        const hair = el('g', { 'clip-path': `url(#${id}-c-head)` });
        hair.appendChild(el('ellipse', { cx: 67.5, cy: -5.5, rx: 8.8, ry: 7.8, class: 'dm-hair' }));
        head.appendChild(hair);
        head.appendChild(el('path', { d: 'M 61.5 9 L 60 11.6 L 58 9.6 Z', fill: '#c9d3e0', class: 'dm-nose' }));
        head.appendChild(el('ellipse', { cx: 60.5, cy: -0.5, rx: 2.2, ry: 1.6, class: 'dm-ear' }));
        g.appendChild(head);
    }
    if (clip.childNodes.length) g.appendChild(clip);
    if (kind === 'shin') g.appendChild(el('path', { d: SHAPES.foot, fill: `url(#${id}-lim)`, class: 'dm-body dm-foot' }));
    if (kind === 'fore') g.appendChild(el('ellipse', { cx: L.fore + 2.5, cy: 0, rx: 4.4, ry: 3.4, fill: `url(#${id}-lim)`, class: 'dm-body' }));
    if (far) g.appendChild(el('path', { d: SHAPES[kind], class: 'dm-veil' }));
    return g;
}

function equipment(tpl) {
    if (tpl.eq === 'barbell') {
        const g = el('g', { class: 'dm-eq' });
        g.appendChild(el('circle', { r: 13, class: 'dm-plate' }));
        g.appendChild(el('circle', { r: 9.5, class: 'dm-plate-ring' }));
        g.appendChild(el('circle', { r: 3, class: 'dm-hub' }));
        return g;
    }
    if (tpl.eq === 'dumbbell') {
        // seen end-on, a dumbbell head is a hexagon
        const g = el('g', { class: 'dm-eq' });
        const hex = (r) => Array.from({ length: 6 }, (_, i) => {
            const a = Math.PI / 6 + i * Math.PI / 3;
            return `${f1(Math.cos(a) * r)},${f1(Math.sin(a) * r)}`;
        }).join(' ');
        g.appendChild(el('polygon', { points: hex(7), class: 'dm-bell' }));
        g.appendChild(el('polygon', { points: hex(4.4), class: 'dm-bell-face' }));
        g.appendChild(el('circle', { r: 1.6, class: 'dm-hub' }));
        return g;
    }
    return null;
}

function build(svg, tpl, id, muscles) {
    const g = el('g', { class: 'dm-figure' });
    const seg = (kind, far) => segment(kind, id, far, muscles);
    const side = (far) => ({
        thigh: seg('thigh', far), shin: seg('shin', far), upper: seg('upper', far), fore: seg('fore', far)
    });
    const parts = { near: side(false), far: side(true), torso: seg('torso', false), eq: [] };
    const hands = tpl.eq === 'none' ? 0 : (tpl.eqOne ? 1 : 2);
    for (let i = 0; i < hands; i++) {
        const node = equipment(tpl);
        if (node) parts.eq.push(node);
    }
    // back to front: far arm and leg, the far weight, torso, near leg, near arm and its weight
    g.append(parts.far.upper, parts.far.fore, parts.far.thigh, parts.far.shin);
    if (parts.eq[1]) g.append(parts.eq[1]);
    g.append(parts.torso, parts.near.shin, parts.near.thigh, parts.near.upper, parts.near.fore);
    if (parts.eq[0]) g.append(parts.eq[0]);
    svg.appendChild(g);
    return parts;
}

// Screen rotation (degrees) for a segment pointing in direction a (0 = down, 90 = forward)
const rot = (a) => 90 - a;
const at = (node, p, a) => node.setAttribute('transform', `translate(${f1(p[0])} ${f1(p[1])}) rotate(${f1(rot(a))})`);

function place(parts, tpl, p) {
    const j = joints(p);
    at(parts.torso, j.hip, j.torso);
    [parts.near, parts.far].forEach((side, i) => {
        const arm = j.arms[i], leg = j.legs[i];
        at(side.upper, j.shoulder, arm.upper);
        at(side.fore, arm.elbow, arm.fore);
        at(side.thigh, j.hip, leg.thigh);
        // the foot rides in the shin group, so turn it back to its own angle
        at(side.shin, leg.knee, leg.shin);
        const foot = side.shin.querySelector('.dm-foot');
        foot.setAttribute('transform', `translate(${L.shin} 0) rotate(${f1(rot(leg.foot) - rot(leg.shin))})`);
    });
    parts.eq.forEach((node, i) => {
        const pos = tpl.eqAt === 'hip' ? [j.hip[0] + 2, j.hip[1] - 12]
            : tpl.eqAt === 'shoulder' ? add(add(j.shoulder, p.torso + 90, 7), p.torso, -4)
            : add(j.arms[i].hand, j.arms[i].fore, 3);
        node.setAttribute('transform', `translate(${f1(pos[0])} ${f1(pos[1])})`);
    });
}

// Top left: red dot = main muscles, orange dot = helping muscles, one line each
function legend(svg, tpl, template) {
    const [main = [], helping = []] = DEMO_MUSCLES[template] || [];
    const g = el('g', { class: 'dm-legend' });
    let y = (tpl.tall ? -40 : -22) + 11;
    [[main, 1], [helping, 2]].forEach(([list, level]) => {
        if (!list.length) return;
        g.appendChild(el('circle', { cx: (tpl.tall ? -12 : 0) + 9, cy: y - 2.8, r: 3.2, class: `dm-dot dm-dot${level}` }));
        const t = el('text', { x: (tpl.tall ? -12 : 0) + 15, y, class: 'dm-legend-text' });
        t.textContent = list.map(m => MUSCLE_NAMES[m]).join(', ');
        g.appendChild(t);
        y += 11;
    });
    if (g.childNodes.length) svg.appendChild(g);
}

/**
 * An animated <svg> for a demo template. It stops animating once it is removed from the page.
 * still: true draws only the start pose ('b' the end pose), for small thumbnails, without the legend.
 */
export function createDemoSvg(template, { className = '', still = false, label = '' } = {}) {
    const tpl = DEMO_TEMPLATES[template];
    if (!tpl) return null;
    const id = `dm${++uid}`;
    // tall moves: zoom out a little so raised hands stay in the picture
    const svg = el('svg', { viewBox: tpl.tall ? '-12 -40 224 193' : '0 -22 200 172', role: 'img', class: `demo-svg ${className}`.trim() });
    const worked = demoMuscles(template);
    svg.setAttribute('aria-label', (label || `${tpl.label} demo`) + (worked.main.length ? `. Works ${worked.main.join(', ').toLowerCase()}` : ''));
    const [main = [], helping = []] = DEMO_MUSCLES[template] || [];
    const muscles = [...main.map(m => [m, 1]), ...helping.map(m => [m, 2])];
    defs(svg, id);
    drawProps(svg, tpl, id);
    const parts = build(svg, tpl, id, muscles);
    place(parts, tpl, still === 'b' ? tpl.b : tpl.a);
    if (!still) legend(svg, tpl, template);
    if (still || typeof requestAnimationFrame !== 'function') return svg;

    const period = 2600;
    const start = performance.now();
    let seen = false;
    const startedAt = Date.now();
    const tick = (now) => {
        if (svg.isConnected) seen = true;
        else if (seen || Date.now() - startedAt > 10000) return;
        // ease in and out, with a short hold at each end
        const phase = ((now - start) % period) / period;
        const tri = phase < 0.5 ? phase * 2 : 2 - phase * 2;
        const held = Math.min(1, Math.max(0, (tri - 0.1) / 0.8));
        const t = 0.5 - Math.cos(held * Math.PI) / 2;
        place(parts, tpl, mixPose(tpl.a, tpl.b, t));
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return svg;
}
