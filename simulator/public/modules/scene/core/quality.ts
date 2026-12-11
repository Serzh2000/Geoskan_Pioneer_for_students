import * as THREE from 'three';
import { fixedMapView } from './ground-overview.js';
import { IndexedLandscape } from '../../environment/kudrovo/tiles.js';
import { simClock } from '../../physics/sim-clock.js';

/**
 * Graphics quality governor: tiers, the pure step-up/step-down decision, and the runtime that applies a tier
 * (pixel ratio, sun shadow, distance culling of far props, tree thinning).
 */

export type QualitySetting = 'auto' | 'high' | 'medium' | 'low';
export const QUALITY_SETTINGS: QualitySetting[] = ['auto', 'high', 'medium', 'low'];
export const QUALITY_STORAGE_KEY = 'pioneer.graphicsQuality';

export interface QualityTier {
    /** Cap for the device pixel ratio (the real value is min(devicePixelRatio, cap)). */
    pixelRatioCap: number;
    shadows: boolean;
    shadowMapSize: number;
    /** Props farther than this from the camera and every drone stop casting shadows. */
    shadowDistance: number;
    /**
     * Props farther than this may be hidden while the camera is low (see LOW_CAMERA_HEIGHT): those that are lost in the fog,
     * and small ones without a far stand-in that look smaller than `hideAngle`. A building with a stand-in stays.
     */
    hideDistance: number;
    /** Radius over distance (radians) under which a small prop beyond `hideDistance` is not worth a draw call. */
    hideAngle: number;
    /** Balconies and railings of apartment blocks are drawn only closer than this. */
    detailDistance: number;
    /** Buildings farther than this are drawn as a single box (see environment/obstacles/far-proxy.ts). Infinity: never, the machine copes. */
    proxyDistance: number;
    /** Share of the instanced trees that is drawn, 0..1. */
    treeDensity: number;
}

/*
 * Cheaper tiers first simplify what is far (stand-ins, shadows, small props, trees) and only then the resolution: a picture
 * rendered at 0.6 of the screen is blurred everywhere, the target and the landing pad included. The last tier, with that
 * blur, is a last resort of the automatic setting for a machine that is still too slow; "Низкое" stops one tier before it.
 */
export const QUALITY_TIERS: readonly QualityTier[] = [
    { pixelRatioCap: 2, shadows: true, shadowMapSize: 2048, shadowDistance: Infinity, hideDistance: Infinity, hideAngle: 0, detailDistance: 90, proxyDistance: Infinity, treeDensity: 1 },
    { pixelRatioCap: 1.5, shadows: true, shadowMapSize: 1024, shadowDistance: 140, hideDistance: Infinity, hideAngle: 0, detailDistance: 60, proxyDistance: 220, treeDensity: 1 },
    { pixelRatioCap: 1, shadows: false, shadowMapSize: 1024, shadowDistance: 0, hideDistance: 320, hideAngle: .004, detailDistance: 40, proxyDistance: 150, treeDensity: 0.75 },
    { pixelRatioCap: 0.85, shadows: false, shadowMapSize: 1024, shadowDistance: 0, hideDistance: 200, hideAngle: .006, detailDistance: 25, proxyDistance: 100, treeDensity: 0.5 },
    { pixelRatioCap: 0.65, shadows: false, shadowMapSize: 1024, shadowDistance: 0, hideDistance: 160, hideAngle: .008, detailDistance: 20, proxyDistance: 80, treeDensity: 0.4 }
];
export const MAX_TIER = QUALITY_TIERS.length - 1;
/** Tier of the manual "Низкое": the one before the automatic last resort. */
export const LOW_TIER = MAX_TIER - 1;

/** Compare measured frame intervals on either side of the native-resolution tier. A compositor limited to 30 Hz
 * can return the same intervals at every resolution. In that case keep cheaper distant geometry, but recover edges. */
export function resolutionTrial(previous:{baseline:number;native:boolean}|null, before:number, after:number,
    frameMs:number, stableMs:number):{baseline:number;native:boolean}|null {
    if (after<LOW_TIER) return null;
    if (before<LOW_TIER) return {baseline:frameMs,native:false};
    if (!previous) return null;
    if (previous.native && frameMs>previous.baseline*1.3) return {baseline:frameMs,native:false};
    if (!previous.native && before===MAX_TIER && after===MAX_TIER && stableMs>=3000 &&
        frameMs>=previous.baseline*.94) return {...previous,native:true};
    return previous;
}
export function canvasPixelRatio(tier:number,dpr:number,cssPixels:number,native=false) {
    const cap= Math.max(QUALITY_TIERS[tier].pixelRatioCap,native?1:0);
    // Give thin rotor tips and railings subpixel coverage on standard-density screens.
    // Limit additional sampling to 2.4 MP and always honour native HiDPI within the tier's cap.
    const supersample=tier===0 ? Math.min(1.5,Math.sqrt(2400000/Math.max(1,cssPixels))) : 0;
    return Math.min(cap,Math.max(dpr,supersample));
}
/** Far props are hidden only while the camera is below this height (an overview needs the whole map). */
export const LOW_CAMERA_HEIGHT = 80;

/** Fixed tier of a manual setting; `auto` has none. */
export function tierOfSetting(setting: QualitySetting): number | null {
    return setting === 'high' ? 0 : setting === 'medium' ? 2 : setting === 'low' ? LOW_TIER : null;
}

export function parseQualitySetting(raw: unknown): QualitySetting {
    return QUALITY_SETTINGS.includes(raw as QualitySetting) ? raw as QualitySetting : 'auto';
}

export interface GovernorState {
    tier: number;
    /** Time of the last tier change, ms. */
    changedAt: number;
    /** Since when the frame time has been comfortably good, ms; null when it is not. */
    goodSince: number | null;
    /** Stepping up is forbidden until this time, ms. Grows after an up-step that had to be undone. */
    upBlockedUntil: number;
    upBlockMs: number;
    lastDirection: 'up' | 'down' | null;
}

export const GOVERNOR = {
    /** Median frame time that is too slow (< ~40 fps: a drone sim that stutters is hard to fly, so step down early). */
    slowMs: 24,
    /** Median frame time that counts as good (about 60 fps held). */
    goodMs: 18.5,
    minSamples: 40,
    downCooldownMs: 3000,
    upAfterGoodMs: 15000,
    upCooldownMs: 15000,
    firstUpBlockMs: 20000,
    maxUpBlockMs: 300000,
    /** An up-step undone within this time doubles the ban on going up. */
    failedUpWindowMs: 12000
};

export function createGovernorState(tier = 0, now = 0): GovernorState {
    return { tier, changedAt: now, goodSince: null, upBlockedUntil: 0, upBlockMs: GOVERNOR.firstUpBlockMs, lastDirection: null };
}

export function median(values: readonly number[]): number {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

/**
 * One decision step. Pure: returns the next state, the input is not changed.
 * Down: median frame time is slow and the last change is old enough. Up: it has been good for a long time,
 * the up-ban is over, and the tier is not the best one. Hysteresis comes from the gap between slowMs and goodMs,
 * the long "good" requirement and an up-ban that doubles whenever an up-step has to be undone.
 */
export function decideTier(state: GovernorState, medianMs: number, sampleCount: number, now: number): GovernorState {
    if (sampleCount < GOVERNOR.minSamples) return state;
    const next = { ...state };
    const sinceChange = now - state.changedAt;
    if (medianMs > GOVERNOR.slowMs) {
        next.goodSince = null;
        if (state.tier < MAX_TIER && sinceChange >= GOVERNOR.downCooldownMs) {
            if (state.lastDirection === 'up' && sinceChange < GOVERNOR.failedUpWindowMs) {
                next.upBlockMs = Math.min(GOVERNOR.maxUpBlockMs, state.upBlockMs * 2);
            }
            // Far too slow (under ~20 fps): one step would take seconds to be noticed again, so take two.
            next.tier = Math.min(MAX_TIER, state.tier + (medianMs > GOVERNOR.slowMs * 2 ? 2 : 1));
            next.changedAt = now;
            next.lastDirection = 'down';
            next.upBlockedUntil = now + next.upBlockMs;
        }
        return next;
    }
    if (medianMs <= GOVERNOR.goodMs) {
        next.goodSince = state.goodSince ?? now;
        if (state.tier > 0 && now >= state.upBlockedUntil && sinceChange >= GOVERNOR.upCooldownMs
            && now - next.goodSince >= GOVERNOR.upAfterGoodMs) {
            next.tier = state.tier - 1;
            next.changedAt = now;
            next.lastDirection = 'up';
            next.goodSince = null;
        }
        return next;
    }
    next.goodSince = null;
    return next;
}

/**
 * Where the automatic setting starts, from what is known before the first frame: the GPU name and the pixels to fill. A
 * software rasteriser starts two tiers down, a phone or integrated GPU one, and a very large canvas one more; the
 * governor then moves from there by the measured frame time, in either direction.
 */
export function initialTier(gpuName: string, pixels: number): number {
    const name = gpuName.toLowerCase();
    let tier = 0;
    if (/swiftshader|llvmpipe|software|basic render/.test(name)) tier = 2;
    else if (/mali|adreno|powervr|apple gpu|videocore/.test(name)) tier = 1;
    else if (/intel/.test(name) && !/arc/.test(name)) tier = 1;
    if (pixels > 8_000_000) tier += 1;
    return Math.min(MAX_TIER, tier);
}

function gpuNameOf(renderer: THREE.WebGLRenderer): string {
    try {
        const gl = renderer.getContext();
        const info = gl.getExtension('WEBGL_debug_renderer_info');
        return info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    } catch { return ''; }
}

let startTierChosen = false;

/** Half-width (m) of the sun-shadow window that follows the drone on a big map: 3.4 cm per texel at 2048. */
export const SHADOW_FOLLOW_EXTENT = 35;

/** Snaps `value` to a multiple of `step`, so the shadow window moves in whole texels and the edges do not shimmer. */
export function snapToStep(value: number, step: number): number {
    return step > 0 ? Math.round(value / step) * step : value;
}

/** A shadow frame is redrawn this often: every frame at full quality, every second one below it (the drone moves little in 16 ms). */
export function shadowRedrawEvery(tier: number): number {
    return tier <= 0 ? 1 : 2;
}

let shadowFrame = 0;
const followState = new WeakMap<THREE.DirectionalLight, { applied: THREE.Vector3; offset: THREE.Vector3 }>();

/**
 * The sun's shadow window stays on the first drone instead of covering the whole map: on a 600 m map that is a window of
 * 900 m at 44 cm per texel, too coarse for a sub-metre airframe. Shadows follow the drone at
 * high resolution and the casters outside the window cost nothing. Whoever else places the sun (the sky model, the map
 * builder) keeps doing so: an outside change of the position is taken as the new direction.
 */
export function followDroneWithSun(light: THREE.DirectionalLight, center: THREE.Vector3 | null, mapSize: number): void {
    const camera = light.shadow.camera;
    if (camera.right > SHADOW_FOLLOW_EXTENT) {
        Object.assign(camera, { left: -SHADOW_FOLLOW_EXTENT, right: SHADOW_FOLLOW_EXTENT, top: SHADOW_FOLLOW_EXTENT, bottom: -SHADOW_FOLLOW_EXTENT });
        camera.updateProjectionMatrix();
    }
    let state = followState.get(light);
    if (!state) { state = { applied: new THREE.Vector3(NaN, NaN, NaN), offset: new THREE.Vector3() }; followState.set(light, state); }
    if (!state.applied.equals(light.position)) {
        state.offset.copy(light.position);    // other sky controls specify a direction relative to the origin
        // A regional map can be 70 km across. Keep directional shading local to the followed aircraft.
        state.offset.clampLength(0,700);
    }
    const far=Math.min(camera.far,Math.max(100,state.offset.length()+550));
    if(camera.far!==far) { camera.far=far; camera.updateProjectionMatrix(); }
    light.shadow.bias=-Math.min(.0001,.003/Math.max(1,camera.far-camera.near));
    const texel = (camera.right - camera.left) / Math.max(1, mapSize);
    const x = center ? snapToStep(center.x, texel) : light.target.position.x;
    const y = center ? snapToStep(center.y, texel) : light.target.position.y;
    const z=center ? snapToStep(center.z,texel) : light.target.position.z;
    light.target.position.set(x, y, z);
    light.position.set(x + state.offset.x, y + state.offset.y, z + state.offset.z);
    light.target.updateMatrixWorld();
    state.applied.copy(light.position);
}

/** Share of the proxy distance below which a far prop goes back to its full model: stops it flickering at the border. */
export const PROXY_HYSTERESIS = 0.9;
/** Fog lets through less than this share of a prop's colour: it is gone for the eye, so it may go for the GPU too. */
const FOG_GONE = 0.03;

/** What the hiding rule knows of a prop. Without it a prop beyond `hideDistance` is hidden (the old, size-blind rule). */
export interface LodProp {
    /** Bounding-sphere radius, metres. */
    radius?: number;
    /** It has a far stand-in: that is shown instead of hiding it. */
    hasProxy?: boolean;
    /** A target or landmark of the task (a marker, a landing pad, a building with an incident): never hidden. */
    keep?: boolean;
    /** Density of the scene's exponential fog, 0 without fog. */
    fogDensity?: number;
}

/** Share of a prop's colour that exponential fog of `density` lets through at `distance`. */
export function fogTransmittance(distance: number, density = 0): number {
    return Math.exp(-((density * distance) ** 2));
}

/**
 * Is a prop at `distance` from the nearest viewer hidden / out of the sun shadow / minus its detail / a far box.
 * `wasFar` is its previous state: a prop that is already a box stays one until it is clearly closer again.
 */
export function lodFlags(tier: QualityTier, distance: number, cameraHeight: number, wasFar = false, proxyScale = 1, prop: LodProp = {}) {
    const beyond = cameraHeight < LOW_CAMERA_HEIGHT && distance > tier.hideDistance && !prop.keep;
    const fogged = fogTransmittance(distance, prop.fogDensity) < FOG_GONE;
    const tiny = prop.radius === undefined || prop.radius / distance < tier.hideAngle;
    return {
        hidden: beyond && (fogged || (!prop.hasProxy && tiny)),
        shadow: distance <= tier.shadowDistance,
        detail: distance <= tier.detailDistance,
        far: distance > tier.proxyDistance * proxyScale * (wasFar ? PROXY_HYSTERESIS : 1)
    };
}

// ------------------------------------------------------------------ runtime

interface QualityContext {
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.Camera;
    /** Positions of everything that must stay fully drawn and collidable (drones). */
    anchors: () => THREE.Object3D[];
    envRoot: () => THREE.Object3D | null;
}

let setting: QualitySetting = loadSetting();
let governor = createGovernorState(0, 0);
let appliedTier = -1;
let frameTimes: number[] = [];
let resolution:ReturnType<typeof resolutionTrial>=null;
let lastFrameAt = 0;
let lastLodAt = 0;
let sun: THREE.DirectionalLight | null = null;
const listeners = new Set<(info: { setting: QualitySetting; tier: number }) => void>();
const viewer = new THREE.Vector3();
const probe = new THREE.Vector3();

function loadSetting(): QualitySetting {
    try { return parseQualitySetting(globalThis.localStorage?.getItem(QUALITY_STORAGE_KEY)); } catch { return 'auto'; }
}

export function getQualitySetting(): QualitySetting { return setting; }
export function getQualityTier(): number { return manualTier() ?? governor.tier; }
function manualTier() { return tierOfSetting(setting); }

export function onQualityChange(listener: (info: { setting: QualitySetting; tier: number }) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function setQualitySetting(next: QualitySetting): void {
    setting = parseQualitySetting(next);
    try { globalThis.localStorage?.setItem(QUALITY_STORAGE_KEY, setting); } catch { /* storage unavailable */ }
    frameTimes = [];
    resolution = null;
    governor = createGovernorState(manualTier() ?? 0, performance.now());
    startTierChosen = manualTier() !== null;
    appliedTier = -1;
    lastLodAt = 0;
    listeners.forEach(listener => listener({ setting, tier: getQualityTier() }));
}

function findSun(scene: THREE.Scene): THREE.DirectionalLight | null {
    if (sun && sun.parent) return sun;
    sun = null;
    scene.traverse(node => { if (!sun && (node as THREE.DirectionalLight).isDirectionalLight && node.castShadow) sun = node as THREE.DirectionalLight; });
    return sun;
}

function applyTier(ctx: QualityContext, tierIndex: number) {
    const tier = QUALITY_TIERS[tierIndex];
    const light = findSun(ctx.scene);
    if (light) {
        if (light.castShadow !== tier.shadows) light.castShadow = tier.shadows;
        if (light.shadow.mapSize.x !== tier.shadowMapSize) {
            light.shadow.mapSize.set(tier.shadowMapSize, tier.shadowMapSize);
            light.shadow.map?.dispose();
            light.shadow.map = null;
        }
    }
    appliedTier = tierIndex;
    lastLodAt = 0;
}

function setShadowCasting(object: THREE.Object3D, cast: boolean) {
    object.traverse(node => { if ((node as THREE.Mesh).isMesh && !(node as THREE.Mesh).userData.noShadowLod) (node as THREE.Mesh).castShadow = cast; });
}

/**
 * Far: the box stands in for the real meshes. Parts that arrive later (window modules load asynchronously) are caught by
 * the child count; the roof marker and incident effects stay as they are.
 */
function applyFarProxy(prop: THREE.Object3D, far: boolean) {
    const proxy = prop.userData.lodProxy as THREE.Object3D | undefined;
    if (!proxy || !proxy.parent) return;
    if (prop.userData.lodFar === far && prop.userData.lodChildCount === prop.children.length) return;
    prop.userData.lodFar = far;
    prop.userData.lodChildCount = prop.children.length;
    for (const child of prop.children) {
        if (child === proxy || child.userData.keepSeparate || child.userData.isIncidentEffect) continue;
        child.visible = !far;
    }
    proxy.visible = far;
    // Parts shown again must get their detail flags re-applied by the pass below.
    if (!far) prop.userData.lodDetailOn = undefined;
}

const sizeBox = new THREE.Box3();
const sizeSphere = new THREE.Sphere();

/** Bounding radius of a prop, measured once it has geometry (models that load later are measured when they arrive). */
function lodRadius(prop: THREE.Object3D): number | undefined {
    if (prop.userData.lodRadiusChildren === prop.children.length) return prop.userData.lodRadius as number | undefined;
    sizeBox.setFromObject(prop);
    const radius = sizeBox.isEmpty() ? undefined : sizeBox.getBoundingSphere(sizeSphere).radius;
    prop.userData.lodRadius = radius;
    prop.userData.lodRadiusChildren = prop.children.length;
    return radius;
}

/** Targets of a task stay drawn at any distance: markers, landing pads, buildings with a fire, smoke or a thief in a window. */
function isKept(prop: THREE.Object3D): boolean {
    if (prop.userData.lodKeep || prop.userData.markerKind) return true;
    if (String(prop.userData.type ?? '').startsWith('Площадка')) return true;
    return prop.children.some(child => child.userData.isIncidentEffect);
}

/** Distance LOD of the props of training maps and presets. Cheap enough to run a few times a second. */
function updateDistanceLod(ctx: QualityContext, tier: QualityTier) {
    const root = ctx.envRoot();
    if (!root) return;
    const viewers: THREE.Vector3[] = [ctx.camera.getWorldPosition(viewer).clone()];
    for (const anchor of ctx.anchors()) viewers.push(anchor.getWorldPosition(new THREE.Vector3()));
    const cameraHeight = viewers[0].z;
    const fog = ctx.scene.fog as THREE.FogExp2 | null;
    const fogDensity = fog && 'density' in fog ? fog.density : 0;
    for (const holder of root.children) {
        if (!holder.userData.presetName) continue;
        for (const prop of holder.children) {
            const batch = prop as THREE.InstancedMesh;
            if (batch.isInstancedMesh) {
                if (batch.userData.treeTotal) batch.count = Math.max(1, Math.round(batch.userData.treeTotal * tier.treeDensity));
                continue;
            }
            if (!prop.userData.presetObjectId) continue;
            prop.getWorldPosition(probe);
            let distance = Infinity;
            for (const v of viewers) distance = Math.min(distance, Math.hypot(v.x - probe.x, v.y - probe.y, (v.z - probe.z) * 0.25));
            const flags = lodFlags(tier, distance, cameraHeight, prop.userData.lodFar === true, Number(prop.userData.lodScale) || 1,
                { radius: lodRadius(prop), hasProxy: Boolean(prop.userData.lodProxy), keep: isKept(prop), fogDensity });
            applyFarProxy(prop, flags.far);
            if (flags.hidden && prop.visible) { prop.visible = false; prop.userData.lodHidden = true; }
            else if (!flags.hidden && prop.userData.lodHidden) { prop.visible = true; prop.userData.lodHidden = false; }
            if (prop.userData.lodShadow !== flags.shadow) {
                prop.userData.lodShadow = flags.shadow;
                setShadowCasting(prop, flags.shadow);
            }
            const detail = prop.userData.lodDetail as THREE.Object3D[] | undefined;
            if (detail && !flags.far && prop.userData.lodDetailOn !== flags.detail) {
                prop.userData.lodDetailOn = flags.detail;
                for (const part of detail) part.visible = flags.detail;
            }
        }
    }
}

const previousMapFar = new WeakMap<THREE.PerspectiveCamera, number>();
const mapEye = new THREE.Vector3();

/** Keep the whole footprint in an aerial overview and avoid drawing distant streets at low altitude. */
export function updateLandscapeRange(camera: THREE.Camera, scene: THREE.Scene, tier = getQualityTier()) {
    const lens = camera as THREE.PerspectiveCamera;
    if (!lens.isPerspectiveCamera) return;
    const map = fixedMapView(scene);
    const original = previousMapFar.get(lens);
    if (!map) {
        if (original !== undefined) {
            lens.far = original;
            lens.updateProjectionMatrix();
            previousMapFar.delete(lens);
        }
        return;
    }
    if (original === undefined) previousMapFar.set(lens,lens.far);
    lens.getWorldPosition(mapEye);
    if (map.root instanceof IndexedLandscape) map.root.updateStreetWalkers?.(simClock(), mapEye, tier);
    const bounds = map.bounds;
    const dx = Math.max(0, bounds.min.x - mapEye.x, mapEye.x - bounds.max.x);
    const dy = Math.max(0, bounds.min.y - mapEye.y, mapEye.y - bounds.max.y);
    const dz = Math.max(0, bounds.min.z - mapEye.z, mapEye.z - bounds.max.z);
    const local = [4600,1800,900,550,400][tier];
    const reach = local + 3 * Math.hypot(dx, dy, dz);
    const distance = Math.ceil(reach/25)*25;
    if (lens.far !== distance) { lens.far=distance; lens.updateProjectionMatrix(); }
}

/** Call once per rendered frame, before renderer.render. Cheap: a few comparisons per call. */
export function updateQuality(ctx: QualityContext, now = performance.now()): void {
    if (!startTierChosen) {
        startTierChosen = true;
        if (manualTier() === null) {
            const size = ctx.renderer.getSize(new THREE.Vector2());
            const ratio = ctx.renderer.getPixelRatio();
            const tier = initialTier(gpuNameOf(ctx.renderer), size.x * size.y * ratio * ratio);
            const changed = tier !== governor.tier;
            governor = createGovernorState(tier, now);
            if (changed) listeners.forEach(listener => listener({ setting, tier }));
        }
    }
    if (lastFrameAt) {
        const delta = now - lastFrameAt;
        if (delta < 1000) {
            frameTimes.push(delta);
            if (frameTimes.length > 120) frameTimes.shift();
        } else frameTimes = [];
    }
    lastFrameAt = now;
    if (manualTier() === null && frameTimes.length >= GOVERNOR.minSamples && now - lastDecisionAt > 500) {
        lastDecisionAt = now;
        const before = governor.tier, duration=median(frameTimes), stableMs=now-governor.changedAt;
        governor = decideTier(governor, duration, frameTimes.length, now);
        const lastResolution=resolution;
        resolution=resolutionTrial(resolution,before,governor.tier,duration,stableMs);
        if(!!lastResolution?.native!==!!resolution?.native) {
            frameTimes=[];
            governor.changedAt=now;
        }
        if (governor.tier !== before) {
            frameTimes = [];
            listeners.forEach(listener => listener({ setting, tier: governor.tier }));
        }
    }
    const tierIndex = getQualityTier();
    if (tierIndex !== appliedTier) applyTier(ctx, tierIndex);
    const canvas=ctx.renderer.domElement;
    const current=ctx.renderer.getPixelRatio();
    const cssPixels=canvas ? canvas.width*canvas.height/(current*current) : 0;
    const ratio=canvasPixelRatio(tierIndex,globalThis.devicePixelRatio||1,cssPixels,!!resolution?.native);
    if(Math.abs(current-ratio)>.01) ctx.renderer.setPixelRatio(ratio);
    updateLandscapeRange(ctx.camera,ctx.scene,tierIndex);
    const light = findSun(ctx.scene);
    if (light && light.castShadow) {
        const anchor = ctx.anchors()[0];
        followDroneWithSun(light, anchor ? anchor.getWorldPosition(probe) : null, light.shadow.mapSize.x);
        // Redrawn on demand: the renderer would otherwise redraw it every frame, wanted or not.
        ctx.renderer.shadowMap.autoUpdate = false;
        if (shadowFrame++ % shadowRedrawEvery(tierIndex) === 0) ctx.renderer.shadowMap.needsUpdate = true;
    } else ctx.renderer.shadowMap.autoUpdate = true;
    if (now - lastLodAt > 250) {
        lastLodAt = now;
        updateDistanceLod(ctx, QUALITY_TIERS[tierIndex]);
    }
}
let lastDecisionAt = 0;
