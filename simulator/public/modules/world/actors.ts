import * as THREE from 'three';
import { faceMaterial } from './person-close-face.js';
import { civilianAppearance, outfitAppearance, type CivilianAppearance, type CivilianSex } from './person-appearance.js';
import { updateExpression } from './person-expression.js';
import { poseSkirt } from './person-skirt.js';

/*
 * Люди для живого мира: шарнирная фигура ростом ~1.75 м (голова, шея, грудь, таз, бедро/голень/стопа, плечо/предплечье/кисть)
 * и набор поз. Перёд = +X, ступни стоят на z = 0, как у машин. Одна фигура = 12 мешей (торс, голова, 2x бедро, 2x голень, 2x стопа,
 * 2x плечо, 2x предплечье): геометрия общая для всех людей одного наряда, цвета запечены в вершины, материал один.
 *
 * Анимация считается по реальному перемещению root между вызовами placePerson и poseNow: фаза шага продвигается
 * на (пройденный путь / длина шага), поэтому ступня на земле не скользит, а `speed` влияет только на ритм
 * немобильных поз (work, fight). Поза — взвешенная смесь углов суставов (плавные переходы), а высота корпуса каждый кадр
 * выставляется кинематикой так, чтобы самая низкая точка стопы была ровно на z = 0 в любой позе.
 */
import {
    box, buildParts, civilianOutfit, ell, hashSeed, keyOf, material, merged, outfitFor, partsCache,
    peopleGeometry, personSize, tint, simplifiedSegment, type BodyProfile, type CivilianOutfit, type PersonSize, type Role
} from './person-model.js';
import { JOG_FLIGHT, stanceDepth, stepLength, STRIDES, swingFootPitch, type Stride } from './person-gait.js';

export * from './props.js';

const mesh = (g: THREE.BufferGeometry, name: string) => {
    const m = new THREE.Mesh(g, g.userData.civilianPortrait ? faceMaterial() : material);
    m.name = name; m.castShadow = true;
    return m;
};
const group = (x: number, y: number, z: number) => { const g = new THREE.Group(); g.position.set(x, y, z); return g; };
export type { Role };

export type PoseMode = 'idle' | 'walk' | 'run' | 'work' | 'fight' | 'handsUp' | 'cuffed' | 'sit' | 'carry' | 'crouch';
export const ROLES: readonly Role[] = ['civilian', 'firefighter', 'police', 'worker', 'thief', 'fighter'];
export const POSES: readonly PoseMode[] = ['idle', 'walk', 'run', 'work', 'fight', 'handsUp', 'cuffed', 'sit', 'carry', 'crouch'];

type Motion = { has: boolean; lx: number; ly: number; vs: number; clock: number; init: boolean; w: Record<PoseMode, number> };

export type Person = {
    root: THREE.Group;
    body: THREE.Group;                 // несёт суставы и опускается при приседе/посадке
    legs: [THREE.Group, THREE.Group];  // тазобедренные суставы [правая (y<0), левая (y>0)]
    arms: [THREE.Group, THREE.Group];  // плечевые суставы
    role: Role;
    mode: PoseMode;
    phase: number;
    upper: THREE.Group;                // таз + торс + голова: наклоняется вокруг бёдер
    knees: [THREE.Group, THREE.Group];
    elbows: [THREE.Group, THREE.Group];
    ankles: [THREE.Group, THREE.Group];
    chest: THREE.Mesh;
    head: THREE.Group;
    portrait?: { mesh: THREE.Mesh; seed: number };
    size: PersonSize;
    outfit?: CivilianOutfit;
    appearance?: CivilianAppearance;
    silhouetteOnly?: boolean;
    stride: Stride;
    strideLength: number;
    flight: boolean;
    scale: number;                     // рост относительно 1.75 м
    dims: { height: number; head: number; legLength: number; shoulderWidth: number; hipWidth: number };
    signature: string;                 // одинаковый seed и роль дают одинаковую подпись
    motion: Motion;
};


export function createPerson(role: Role, seed = 0, options: {
    profile?: BodyProfile; stride?: Stride; scale?: number; outfit?: CivilianOutfit; identity?: number; sex?: CivilianSex; silhouetteOnly?: boolean;
} = {}): Person {
    const profile = role === 'civilian' ? options.profile ?? (options.outfit?.split('_')[0] as BodyProfile | undefined) ?? 'Adult' : 'Adult';
    const o = outfitFor(role, seed);
    const outfit = role === 'civilian' ?
        options.outfit ?? civilianOutfit(profile, seed, undefined, false, profile === 'Adult' && options.stride === 'stroller', options.sex) : undefined;
    const ordinal = options.identity ?? hashSeed(seed+37)%10;
    const appearance = outfit ? (options.sex ? civilianAppearance(profile, options.sex, ordinal) : outfitAppearance(outfit, ordinal)) : undefined;
    const silhouetteOnly=Boolean(outfit && options.silhouetteOnly);
    const key = outfit ?? keyOf(o);
    let parts = partsCache.get(key);
    if (!outfit && !parts) partsCache.set(key, parts = buildParts(o));
    const s = options.scale ?? (outfit ? 1 + (o.stature - 1) * .6 : o.stature);
    const g = outfit ? 1 : o.girth;
    const size = personSize(profile, s, g);
    if (outfit) size.hipY *= .92;
    const stride = options.stride ?? (profile === 'Child' ? 'child' : profile === 'Elder' ? 'elder' :
        profile === 'Schoolkid' ? 'school' : profile === 'Teen' ? 'teen' : 'adult');
    const root = new THREE.Group(), body = new THREE.Group(), upper = group(0, 0, size.hipZ);
    if (appearance) {
        // Different builds remain recognisable through a change of coat. Children have
        // less variation in shoulder breadth. The leg reach along the path stays unchanged.
        const builds = [-.10, .055, -.035, .12, -.065, .085, .015, -.08, .10, -.01];
        const young = profile === 'Child' || profile === 'Schoolkid';
        const breadth = builds[appearance.index] * (young ? .55 : 1);
        root.scale.y = 1 + breadth + (young ? 0 : appearance.sex === 'male' ? .045 : -.025);
    }
    root.add(body); body.add(upper);
    const segment = (name: keyof NonNullable<typeof parts>, side = '') => {
        const part=name+side;
        const geometry=outfit ? (silhouetteOnly ? simplifiedSegment(outfit,part,2) : peopleGeometry(outfit+'_'+part,appearance)) : parts![name];
        const m = mesh(geometry,name);
        m.scale.set(s * g, s * g, s);
        m.userData.personSegment = name + side;
        return m;
    };
    const chest = segment('torso'); chest.userData.girth = s * g; upper.add(chest);
    const head = group(size.headX, 0, size.headZ - size.hipZ);
    const headMesh = segment('head');
    head.add(headMesh);
    const legs: THREE.Group[] = [], arms: THREE.Group[] = [], knees: THREE.Group[] = [], elbows: THREE.Group[] = [], ankles: THREE.Group[] = [];
    for (const side of [-1, 1]) {
        const suffix = side === -1 ? '_R' : '_L';
        const leg = group(0, side * size.hipY, size.hipZ), knee = group(0, 0, -size.thigh), ankle = group(0, 0, -size.shin);
        const foot = segment('foot', suffix); foot.scale.set(s, s * (1 + (g - 1) * .6), s);
        leg.add(segment('thigh', suffix), knee); knee.add(segment('shin', suffix), ankle); ankle.add(foot); body.add(leg);
        legs.push(leg); knees.push(knee); ankles.push(ankle);
        const arm = group(size.shoulderX, side * size.shoulderY, size.shoulderZ - size.hipZ), elbow = group(0, 0, -size.upperArm);
        arm.add(segment('upperArm', suffix), elbow); elbow.add(segment('foreArm', suffix)); upper.add(arm);
        arms.push(arm); elbows.push(elbow);
    }
    // Keep torso and shoulders in the original slots used by existing lessons.
    upper.add(head);
    root.traverse(node => { node.userData.collidable = false; });
    root.userData.person = true;          // lets tools and tests tell people from props
    root.userData.role = role;
    root.userData.actorRole = role;
    const w = {} as Record<PoseMode, number>; for (const m of POSES) w[m] = 0; w.idle = 1;
    const person: Person = {
        root, body, legs: legs as [THREE.Group, THREE.Group], arms: arms as [THREE.Group, THREE.Group], role, mode: 'idle', phase: (hashSeed(seed) % 6283) / 1000,
        upper, knees: knees as [THREE.Group, THREE.Group], elbows: elbows as [THREE.Group, THREE.Group], ankles: ankles as [THREE.Group, THREE.Group], chest, scale: s,
        head, portrait: outfit ? { mesh: headMesh, seed } : undefined,
        size, outfit, appearance, silhouetteOnly, stride, strideLength: stepLength(size, stride, s), flight: false,
        dims: { height: size.height, head: size.head, legLength: size.hipZ, shoulderWidth: size.shoulderY * 2, hipWidth: size.hipY * 2 },
        signature: `${role}:${key}:${appearance ? appearance.id+':' : ''}${s.toFixed(3)}:${g.toFixed(3)}`,
        motion: { has: false, lx: 0, ly: 0, vs: 0, clock: (hashSeed(seed) % 1000) / 100, init: false, w }
    };
    if (!outfit) poseNow(person, 'idle', 0);
    return person;
}

function applyWardrobe(person: Person, outfit: CivilianOutfit) {
    person.body.traverse(node => {
        const segment = node.userData.personSegment as string | undefined;
        if (!segment) return;
        const part=node as THREE.Mesh;
        part.geometry=person.silhouetteOnly ? simplifiedSegment(outfit,segment,2) : peopleGeometry(outfit+'_'+segment,person.appearance);
        part.material=part.geometry.userData.civilianPortrait ? faceMaterial() : material;
    });
    person.chest.updateMorphTargets();
    poseSkirt(person.chest, person.legs[0].rotation.y - person.upper.rotation.y, person.legs[1].rotation.y - person.upper.rotation.y);
    if (person.portrait) {
        const { mesh, seed } = person.portrait;
        mesh.updateMorphTargets();
        updateExpression(mesh.morphTargetInfluences, seed, person.motion.clock);
    }
}

export function promoteCivilian(person: Person) {
    if (!person.outfit || !person.silhouetteOnly) return;
    person.silhouetteOnly=false;
    applyWardrobe(person,person.outfit);
}

export function dressPerson(person: Person, outfit: CivilianOutfit): void {
    if (person.outfit === outfit) return;
    person.outfit = outfit;
    applyWardrobe(person,outfit);
}

/** Сумка вора на плече. */
const sackGeometry = ell(.14, .13, .17, 0, 0, 0, 0x7a6840, 10, 8);
export function giveSack(person: Person) {
    if (person.upper.getObjectByName('sack')) return;
    const m = new THREE.Mesh(sackGeometry, material); m.name = 'sack'; m.castShadow = true; m.userData.collidable = false;
    m.scale.setScalar(person.scale); m.position.set(-.17 * person.scale, .08 * person.scale, 1.3 * person.scale - person.size.hipZ); m.rotation.x = .3; person.upper.add(m);
}

/** Наручники на запястьях за спиной. */
const cuffGeometry = merged([box(.05, .1, .035, 0, 0, 0, 0xaab2bb), tint(new THREE.TorusGeometry(.035, .008, 5, 10).rotateY(Math.PI / 2).translate(0, .05, 0), 0xaab2bb), tint(new THREE.TorusGeometry(.035, .008, 5, 10).rotateY(Math.PI / 2).translate(0, -.05, 0), 0xaab2bb)]);
export function giveCuffs(person: Person) {
    if (person.body.getObjectByName('cuffs')) return;
    const m = new THREE.Mesh(cuffGeometry, material); m.name = 'cuffs'; m.castShadow = true; m.userData.collidable = false;
    m.scale.setScalar(person.scale); m.position.set(-.135 * person.scale, 0, .955 * person.scale - person.size.hipZ); person.upper.add(m);
}
export function removeCuffs(person: Person) { person.body.getObjectByName('cuffs')?.removeFromParent(); }

// ------------------------------------------------------------------ позы
// Углы суставов (вперёд положительно): F — бедро, K — сгиб колена, S — плечо, E — сгиб локтя, A — отведение руки,
// R — заведение предплечья к середине, LEAN — наклон корпуса вперёд, TWIST/ROLL — поворот и крен корпуса, BX/BY — сдвиг таза, HAB — разведение ног.
const F0 = 0, F1 = 1, K0 = 2, K1 = 3, S0 = 4, S1 = 5, A0 = 6, A1 = 7, E0 = 8, E1 = 9, R0 = 10, R1 = 11, LEAN = 12, TWIST = 13, ROLL = 14, BX = 15, BY = 16, HAB = 17, NJ = 18;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const TAU = Math.PI * 2, K_TRI = .95, TRI_NORM = Math.asin(K_TRI);
/** Почти треугольная волна: угол ноги меняется почти равномерно, поэтому опорная ступня не «едет». */
const tri = (th: number) => Math.asin(K_TRI * Math.sin(th)) / TRI_NORM;
const GAIT = {
    walk: { A: .42, K: 1.0, S: .42, Eb: .15, Ea: .3, lean: .05, ref: 1.4, strideStep: .5 },
    run: { A: .74, K: 1.9, S: .85, Eb: 1.3, Ea: .35, lean: .22, ref: 3.6, strideStep: .5 }
};

// кинематика ноги в плоскости XZ; rot — поворот вокруг Y (положительный уводит стопу назад)
type Leg = { ankleZ: number; sum: number };
const legFK = (size: PersonSize, hip: number, knee: number, cab: number): Leg => {
    const sum = hip + knee;
    return {
        ankleZ: (-size.thigh * Math.cos(hip) - size.shin * Math.cos(sum)) * cab,
        sum,
    };
};
const footLow = (size: PersonSize, leg: Leg, pitch: number) => leg.ankleZ
    - (pitch >= 0 ? size.toeX : size.heelX) * Math.sin(pitch) + size.footZ * Math.cos(pitch) - size.footR;
const toePitch = (f: number) => clamp(-f * .9, -.35, .6);        // угол стопы относительно земли, когда она не стоит

/** Путь голеностопа относительно таза за фазу опоры: за это время (полцикла) тело проходит столько же. */
const stanceTravel = (size: PersonSize, a: number) => 2.24 * (size.thigh + size.shin * Math.cos(.1)) * Math.sin(a);

type Ctx = { t: number; p: number; gA: number; r: number; A: number; K: number; S: number; Eb: number; Ea: number; lean: number; twist: number; ik: boolean; stride?: Stride };
const swingK = (th: number) => {            // сгиб колена: в переносе большой, в опоре небольшой
    const u = ((((th + Math.PI / 2) % TAU) + TAU) % TAU) / Math.PI;
    return u <= 1 ? Math.pow(Math.sin(Math.PI * u), .9) * (1 - .25 * u) : 0;
};
const stanceK = (th: number) => {
    const u = ((((th + Math.PI / 2) % TAU) + TAU) % TAU) / Math.PI;
    return u > 1 ? Math.sin(Math.PI * (u - 1)) : 0;
};

function idleBase(J: Float64Array, c: Ctx) {
    J.fill(0);
    const t = c.t;
    J[K0] = J[K1] = .04; J[S0] = .06 + .03 * Math.sin(t * .9); J[S1] = .06 - .03 * Math.sin(t * .9 + .7);
    J[A0] = J[A1] = .07; J[E0] = .22; J[E1] = .24; J[LEAN] = .02 + .012 * Math.sin(t * .35);
    J[ROLL] = .016 * Math.sin(t * .31 + 1); J[BY] = .008 * Math.sin(t * .31 + 1); J[HAB] = .03;
    if (c.stride === 'elder') { J[LEAN] += .025; J[E0] += .12; J[E1] += .12; }
    if (c.stride === 'child' || c.stride === 'skip') { J[A0] += .055; J[A1] += .055; J[E0] += .08; J[E1] += .08; }
}
function gaitLegs(J: Float64Array, c: Ctx, mode: 'walk' | 'run' | 'carry') {
    const th = c.p;
    if (!c.ik) {
        J[F0] = c.A * tri(th); J[F1] = -J[F0];
        J[K0] = c.K * swingK(th) + .1 * stanceK(th) + .03; J[K1] = c.K * swingK(th + Math.PI) + .1 * stanceK(th + Math.PI) + .03;
    }
    J[ROLL] = .035 * -Math.cos(th) * (1 - c.r * .4); J[BY] = .018 * Math.cos(th); J[LEAN] = c.lean;
    if (mode !== 'carry') {
        // On the civilian stance cycle the right foot is behind at +π/2.
        const right = c.stride && (mode === 'walk' || c.stride === 'jog') ? Math.sin(th) : -tri(th);
        J[S0] = c.S * right; J[S1] = -J[S0];
        J[E0] = c.Eb + c.Ea * Math.max(0, right); J[E1] = c.Eb + c.Ea * Math.max(0, -right);
        J[TWIST] = c.twist * right; J[A0] = J[A1] = .07;
    }
}
const tmpIdle = new Float64Array(NJ);
function fill(mode: PoseMode, J: Float64Array, c: Ctx) {
    const p = c.p;
    idleBase(J, c);
    switch (mode) {
        case 'idle': break;
        case 'walk': case 'run': case 'carry': {
            tmpIdle.set(J); gaitLegs(J, c, mode);
            for (let i = 0; i < NJ; i++) J[i] = lerp(tmpIdle[i], J[i], c.gA);
            if (mode === 'carry') { J[S0] = J[S1] = 1.25; J[E0] = J[E1] = .5; J[A0] = J[A1] = .05; J[LEAN] += .03; J[TWIST] = 0; }
            break;
        }
        case 'work': {       // молоток/струя над головой: одна рука работает, другая придерживает
            J[S0] = 2.35 + .12 * Math.sin(p); J[E0] = .5 + .45 * (.5 + .5 * Math.sin(p)); J[S1] = 2.0; J[E1] = .3;
            J[F0] = .12; J[F1] = -.08; J[K0] = J[K1] = .16; J[LEAN] = -.05; J[TWIST] = .1 * Math.sin(p); J[A0] = J[A1] = .12;
            break;
        }
        case 'fight': {      // стойка боксёра, чередующиеся удары
            const p0 = Math.max(0, Math.sin(p)), p1 = Math.max(0, -Math.sin(p));
            J[S0] = 1.0 + .45 * p0; J[E0] = 1.6 - 1.5 * p0; J[S1] = 1.0 + .45 * p1; J[E1] = 1.6 - 1.5 * p1; J[A0] = J[A1] = .12;
            J[F0] = .3; J[F1] = -.26; J[K0] = .3 + .08 * Math.sin(p * 2); J[K1] = .3 + .08 * Math.sin(p * 2 + 1);
            J[LEAN] = .2; J[TWIST] = .35 * (p0 - p1); J[HAB] = .1;
            break;
        }
        case 'handsUp': {
            J[S0] = 2.95 + .03 * Math.sin(c.t * 7); J[S1] = 2.95 + .03 * Math.sin(c.t * 7 + 2); J[A0] = J[A1] = .25; J[E0] = J[E1] = .25;
            J[K0] = J[K1] = .1; J[LEAN] = -.02;
            break;
        }
        case 'cuffed': {     // руки за спиной, кисти сведены у поясницы
            J[S0] = J[S1] = -.3; J[A0] = J[A1] = .22; J[E0] = J[E1] = 0; J[R0] = J[R1] = 1.05; J[LEAN] = .1; J[K0] = J[K1] = .06;
            break;
        }
        case 'sit': {
            J[F0] = J[F1] = 1.5; J[K0] = J[K1] = 1.5; J[S0] = J[S1] = .5; J[E0] = J[E1] = .9; J[A0] = J[A1] = .08; J[LEAN] = .05; J[HAB] = .07;
            break;
        }
        case 'crouch': {
            J[F0] = J[F1] = 1.15; J[K0] = J[K1] = 2.1; J[S0] = J[S1] = .8; J[E0] = J[E1] = .7; J[LEAN] = .5; J[A0] = J[A1] = .1; J[HAB] = .08;
            break;
        }
    }
}

/** The stance ankle moves backwards by exactly one step each half-cycle. */
function civilianLegs(person: Person, j: Float64Array, weight: number, clearance: number, length: number, runBlend: number): number {
    const { size, stride } = person;
    const cycle = ((person.phase / Math.PI + .5) % 2 + 2) % 2;
    const interval = cycle % 1;
    const skipping = stride === 'skip' && runBlend === 0;
    const flight = JOG_FLIGHT * runBlend;
    const exchange = Math.min(interval, 1 - interval);
    // Jogging has a short airborne exchange between left and right support.
    const lift = exchange < flight ? .042 * person.scale * runBlend * (1 - (exchange / flight) ** 2) :
        skipping && interval > .80 ? .037 * person.scale * Math.sin(Math.PI * (interval - .80) / .20) : 0;
    person.flight = lift > .001 && weight > .9;
    const reach = size.thigh + size.shin;
    const walkingDepth = stanceDepth(size, stride, length, interval, person.scale);
    const down = runBlend > 0
        ? lerp(walkingDepth, stanceDepth(size, stride, length, interval, person.scale, true), runBlend)
        : walkingDepth;
    for (let i = 0; i < 2; i++) {
        const t = (cycle + i) % 2, grounded = t >= flight && t <= 1 - flight;
        const swingTime = 1 + 2 * flight, u = (t + 1 + flight) % 2 / swingTime;
        const x = grounded ? length * (.5 - t) : length * (flight - .5 - swingTime * u + 2 * u * u * (3 - 2 * u));
        const swing = grounded ? 0 : Math.sin(Math.PI * u) ** 2 * clearance;
        const z = Math.min(down - swing, Math.sqrt(reach * reach - x * x) - .001);
        const knee = Math.acos(clamp((x * x + z * z - size.thigh ** 2 - size.shin ** 2) / (2 * size.thigh * size.shin), -1, 1));
        const hip = Math.atan2(x, z) + Math.atan2(size.shin * Math.sin(knee), size.thigh + size.shin * Math.cos(knee));
        j[i] = lerp(j[i], hip, weight);
        j[K0 + i] = lerp(j[K0 + i], knee, weight);
    }
    return lift * weight;
}

const total = new Float64Array(NJ), part = new Float64Array(NJ);
const CTX: Ctx = { t: 0, p: 0, gA: 0, r: 0, A: 0, K: 0, S: 0, Eb: 0, Ea: 0, lean: 0, twist: 0, ik: false };
const sgn = [-1, 1];

/**
 * Применяет позу. `dt` — секунды; темп ходьбы/бега берётся из фактического перемещения root между вызовами (placePerson
 * вызывается до poseNow), `speed` масштабирует ритм поз на месте (work, fight).
 */
export function poseNow(person: Person, mode: PoseMode, dt: number, speed = 1, seatHeight?: number, covered?: number, clock?: number) {
    const m = person.motion, size = person.size, step = clamp(dt, 0, .1), pos = person.root.position;
    person.mode = mode;
    // фактическая скорость по земле (со сглаживанием); скачок > 14 м/с — телепорт, не движение
    let distance = covered ?? 0;
    if (m.has && dt > 1e-5) {
        distance = covered ?? Math.hypot(pos.x - m.lx, pos.y - m.ly);
        const v = distance / dt;
        if (v > 14) { m.vs = 0; distance = 0; } else m.vs += (v - m.vs) * (1 - Math.exp(-step / .12));
    }
    m.lx = pos.x; m.ly = pos.y; m.has = true;
    m.clock = clock ?? m.clock + step;
    // веса поз: плавный переход (~0.2 с), без щелчков
    if (!m.init || m.w[mode] > .998 && m.w[mode] < 1) {
        for (const k of POSES) m.w[k] = k === mode ? 1 : 0;
        m.init = true;
    } else if (m.w[mode] < 1) {
        const k = 1 - Math.exp(-step / .2);
        for (const q of POSES) m.w[q] += ((q === mode ? 1 : 0) - m.w[q]) * k;
    }
    // параметры шага по скорости
    const vs = m.vs, locomotion = m.w.walk + m.w.run + m.w.carry > .05;
    const stride = STRIDES[person.stride];
    const fullWalk = person.outfit && 'clearance' in stride ? stride.speed * .5 : .7;
    const gA = smooth(.12, fullWalk, vs);
    const r = lerp(smooth(2.6, 3.6, vs), smooth(1.4, 2.6, vs), m.w.run);
    const gw = GAIT.walk, gr = GAIT.run;
    const q = clamp(.55 + .45 * vs / lerp(gw.ref, gr.ref, r), .55, 1.2);
    const A = lerp(gw.A, gr.A, r) * q;
    const ctx = CTX;
    ctx.stride = person.outfit ? person.stride : undefined;
    ctx.ik = !!person.outfit && (mode === 'walk' || mode === 'run') && m.w[mode] > .98;
    ctx.t = m.clock; ctx.p = person.phase; ctx.gA = gA; ctx.r = r; ctx.A = A; ctx.K = lerp(gw.K, gr.K, r); ctx.S = lerp(gw.S, gr.S, r) * q;
    ctx.Eb = lerp(gw.Eb, gr.Eb, r); ctx.Ea = lerp(gw.Ea, gr.Ea, r); ctx.lean = lerp(gw.lean, gr.lean, r);
    ctx.twist = .2 + .1 * r;
    if (person.outfit && mode !== 'run') {
        ctx.S = stride.arm * Math.PI / 180;
        ctx.lean = stride.lean * Math.PI / 180;
        if (person.stride === 'child' || person.stride === 'skip') { ctx.Eb += .16; ctx.Ea += .07; }
        if (person.stride === 'elder') ctx.Eb += .10;
    }
    let clearance = (person.stride === 'skip' ? .14 : .10) * person.scale, footAngle = 0;
    if (person.outfit && 'clearance' in stride && m.w.walk > 0) {
        const pace = clamp(vs / stride.speed, .60, 1.35), rad = Math.PI / 180;
        clearance = (size.thigh + size.shin) * stride.clearance * (.80 + .20 * pace);
        footAngle = stride.toe * rad * (.7 + .3 * pace);
        if (mode === 'walk') {
            // A resident's relaxed arm carriage survives outfit changes. Instanced poses use the group mean.
            const carriage = person.appearance && !person.silhouetteOnly ? ((person.appearance.index * 7) % 10 - 4.5) / 4.5 : 0;
            ctx.S = stride.arm * rad * (.25 + .75 * pace) * (1 + carriage * .10);
            ctx.Eb += carriage * 4 * rad;
            ctx.lean = Math.max(.3, stride.lean + (pace - 1) * 4 + carriage * .6) * rad;
            ctx.twist = stride.twist * rad * (.45 + .55 * pace);
            ctx.Ea *= .65 + .35 * pace;
        }
    }
    const runBlend = person.outfit ? m.w.run * smooth(.7, 1.4, vs) : 0;
    const civilianLength = lerp(person.strideLength, stepLength(size, 'jog', person.scale), runBlend);
    clearance = lerp(clearance, .235 * (size.thigh + size.shin), runBlend);
    footAngle = lerp(footAngle, .53, runBlend);
    if (locomotion) {
        const length = person.outfit ? civilianLength : Math.max(.2, stanceTravel(size, A));
        person.phase += Math.PI * distance / length;
    } else if (mode === 'fight' || mode === 'work') person.phase += step * (mode === 'fight' ? 9 : 6) * speed;
    if (person.phase > 1e4) person.phase -= Math.floor(person.phase / TAU) * TAU;
    ctx.p = person.phase;

    if (m.w[mode] === 1) {
        fill(mode, total, ctx);
    } else {
        total.fill(0);
        for (const k of POSES) {
            const w = m.w[k]; if (w < .002) continue;
            fill(k, part, ctx);
            for (let i = 0; i < NJ; i++) total[i] += w * part[i];
        }
    }
    const J = total;
    const resting = person.appearance ? m.w.idle : 0;
    if (resting > .001 && person.appearance) {
        const { index, profile } = person.appearance;
        const side = index % 2 ? 1 : -1;
        const ease = resting * (.70 + .30 * Math.sin(m.clock * .26 + index));
        // Settle onto one foot. The other knee and elbow relax, while the
        // shoulders counterbalance the pelvis instead of holding a symmetric pose.
        J[BY] += side * .024 * ease;
        J[ROLL] -= side * .040 * ease;
        J[TWIST] += side * .052 * ease;
        J[side > 0 ? K0 : K1] += .11 * ease;
        J[side > 0 ? F0 : F1] += .055 * ease;
        J[side > 0 ? E1 : E0] += (.14 + (index % 3) * .045) * ease;
        J[side > 0 ? S0 : S1] -= .085 * ease;
        if (profile === 'Child') J[LEAN] -= .025 * ease;
    }
    const walkWeight = person.outfit ? (m.w.walk + m.w.run) * gA : 0;
    person.flight = false;
    const rise = walkWeight > .001 ? civilianLegs(person, J, walkWeight, clearance, civilianLength, runBlend) : 0;
    if (person.stride === 'bags') {
        J[S0] *= .25;
        J[E0] *= .25;
    }
    for (let i = 0; i < 2; i++) {
        const sg = sgn[i], arm = person.arms[i];
        person.legs[i].rotation.set(sg * J[HAB], -J[i === 0 ? F0 : F1], 0);
        person.knees[i].rotation.set(0, J[i === 0 ? K0 : K1], 0);
        const sw = J[i === 0 ? S0 : S1];
        arm.rotation.set(sg * J[i === 0 ? A0 : A1] * (Math.cos(sw) >= 0 ? 1 : -1), -sw, 0);
        person.elbows[i].rotation.set(-sg * J[i === 0 ? R0 : R1], -J[i === 0 ? E0 : E1], 0);
    }
    person.upper.rotation.set(J[ROLL], J[LEAN], J[TWIST]);
    poseSkirt(person.chest, person.legs[0].rotation.y - J[LEAN], person.legs[1].rotation.y - J[LEAN]);
    if (person.outfit) person.head.rotation.z = -.45 * J[TWIST];
    if (person.portrait) updateExpression(person.portrait.mesh.morphTargetInfluences, person.portrait.seed, m.clock);
    // дыхание: грудная клетка слегка раздувается
    const b = Math.sin(m.clock * 1.75 + 1) * (1 - gA * .6);
    const g = person.chest.userData.girth as number;
    person.chest.scale.set(g * (1 + .008 * b), g * (1 + .012 * b), person.scale * (1 + .006 * b));
    // опора: подбираем высоту корпуса так, чтобы самая низкая точка стоп была ровно на земле
    const cab = Math.cos(J[HAB]);
    const right = legFK(size, -J[F0], J[K0], cab), left = legFK(size, -J[F1], J[K1], cab);
    const zmin = Math.min(right.ankleZ, left.ankleZ);
    let low = Infinity;
    for (let i = 0; i < 2; i++) {
        const leg = i === 0 ? right : left;
        const pitch = person.outfit ? (footAngle ? swingFootPitch(person.phase, i, footAngle * walkWeight, JOG_FLIGHT * runBlend) : 0)
            : smooth(0, .06 * person.scale, leg.ankleZ - zmin) * toePitch(J[i === 0 ? F0 : F1]);
        person.ankles[i].rotation.set(0, pitch - leg.sum, 0);
        low = Math.min(low, size.hipZ + footLow(size, leg, pitch));
    }
    const s = person.scale;
    const z = seatHeight === undefined ? -low + rise : lerp(-low, seatHeight + size.seatOffset - size.hipZ, m.w.sit);
    person.body.position.set(J[BX] * s, J[BY] * s, z);
}

export function placePerson(person: Person, x: number, y: number, z: number, heading: number) {
    person.root.position.set(x, y, z);
    person.root.rotation.z = heading;
}

