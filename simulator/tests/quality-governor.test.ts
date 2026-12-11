import * as THREE from 'three';
/** @jest-environment node */
import { QUALITY_TIERS, GOVERNOR, MAX_TIER, LOW_TIER, fogTransmittance, createGovernorState, decideTier, followDroneWithSun, initialTier, onQualityChange, shadowRedrawEvery, SHADOW_FOLLOW_EXTENT, snapToStep, lodFlags, median, parseQualitySetting, tierOfSetting, setQualitySetting, updateQuality } from '../public/modules/scene/core/quality.js';

const slow = GOVERNOR.slowMs + 10, good = GOVERNOR.goodMs - 2, enough = GOVERNOR.minSamples;

describe('quality governor', () => {
    it('applies the current tier to editable props and trees when a preset is added later', () => {
        const scene = new THREE.Scene(), root = new THREE.Group(), preset = new THREE.Group();
        const renderer = { getPixelRatio: () => .85, shadowMap: {} } as THREE.WebGLRenderer;
        const context = { scene, renderer, camera: new THREE.PerspectiveCamera(), envRoot: () => root, anchors: () => [] };
        scene.add(root);
        setQualitySetting('low');
        try {
            updateQuality(context, 1000);
            preset.userData.presetName = 'residential';
            const bench = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
            bench.userData.presetObjectId = 'bench';
            bench.position.x = 400;
            const trees = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 12);
            trees.userData.treeTotal = 12;
            preset.add(trees, bench);
            root.add(preset);
            updateQuality(context, 1500);
            expect(bench.visible).toBe(false);
            expect(trees.count).toBe(6);
        } finally {
            setQualitySetting('auto');
        }
    });
    it('median and setting parsing', () => {
        expect(median([5, 1, 9])).toBe(5);
        expect(median([])).toBe(0);
        expect(parseQualitySetting('nonsense')).toBe('auto');
        expect(parseQualitySetting('low')).toBe('low');
        expect(tierOfSetting('auto')).toBeNull();
        expect(tierOfSetting('high')).toBe(0);
        // "Низкое" stops before the last tier: that one, with its blur, is left to the automatic setting.
        expect(tierOfSetting('low')).toBe(LOW_TIER);
        expect(LOW_TIER).toBe(MAX_TIER - 1);
    });

    it('the manual tiers render at least 0.85 of the screen; only the automatic last resort goes lower', () => {
        for (let i = 0; i <= LOW_TIER; i++) expect(QUALITY_TIERS[i].pixelRatioCap).toBeGreaterThanOrEqual(0.85);
        expect(QUALITY_TIERS[MAX_TIER].pixelRatioCap).toBeLessThan(0.85);
    });

    it('hides only what is not seen: lost in fog or tiny, never a building with a stand-in or a task target', () => {
        const tier = QUALITY_TIERS[LOW_TIER], far = tier.hideDistance * 1.5;
        // A building with a far stand-in at 300 m on a clear day stays: the stand-in costs one draw call.
        expect(lodFlags(tier, far, 5, true, 1, { radius: 12, hasProxy: true, fogDensity: 0.0004 }).hidden).toBe(false);
        // A bench at the same distance is a couple of pixels: hidden.
        expect(lodFlags(tier, far, 5, false, 1, { radius: 1, fogDensity: 0.0004 }).hidden).toBe(true);
        // A big prop without a stand-in (a radio mast) is still a visible landmark.
        expect(lodFlags(tier, far, 5, false, 1, { radius: 13, fogDensity: 0.0004 }).hidden).toBe(false);
        // In thick fog even the building is gone for the eye, so it goes for the GPU.
        expect(fogTransmittance(far, 0.008)).toBeLessThan(0.03);
        expect(lodFlags(tier, far, 5, true, 1, { radius: 12, hasProxy: true, fogDensity: 0.008 }).hidden).toBe(true);
        // A marker or a landing pad is never hidden, nor is anything while the camera looks from above.
        expect(lodFlags(tier, far, 5, false, 1, { radius: 0.5, keep: true, fogDensity: 0.008 }).hidden).toBe(false);
        expect(lodFlags(tier, far, 200, false, 1, { radius: 3 }).hidden).toBe(false);
        // Nearer than hideDistance nothing is hidden.
        expect(lodFlags(tier, tier.hideDistance - 1, 5, false, 1, { radius: 0.1, fogDensity: 0.1 }).hidden).toBe(false);
    });

    it('ignores too few samples and does not mutate its input', () => {
        const state = createGovernorState(0, 0);
        expect(decideTier(state, slow, enough - 1, 10000)).toBe(state);
        const next = decideTier(state, slow, enough, 10000);
        expect(next.tier).toBe(1);
        expect(state.tier).toBe(0);
    });

    it('steps down one tier at a time with a cooldown, never below the last tier', () => {
        let state = createGovernorState(0, 0);
        state = decideTier(state, slow, enough, 5000);
        expect(state.tier).toBe(1);
        state = decideTier(state, slow, enough, 5000 + GOVERNOR.downCooldownMs - 1);
        expect(state.tier).toBe(1);
        state = decideTier(state, slow, enough, 5000 + GOVERNOR.downCooldownMs);
        expect(state.tier).toBe(2);
        for (let t = 20000; t < 60000; t += 4000) state = decideTier(state, slow, enough, t);
        expect(state.tier).toBe(MAX_TIER);
    });

    it('steps up only after a long good stretch and after the up-ban', () => {
        let state = createGovernorState(0, 0);
        state = decideTier(state, slow, enough, 5000); // tier 1, ban until 25000
        let now = 6000;
        while (now < 24000) { state = decideTier(state, good, enough, now); now += 1000; }
        expect(state.tier).toBe(1);
        while (now < 40000) { state = decideTier(state, good, enough, now); now += 1000; }
        expect(state.tier).toBe(0);
    });

    it('a middling frame time neither raises nor lowers and resets the good streak', () => {
        let state = createGovernorState(1, 0);
        state = decideTier(state, good, enough, 1000);
        expect(state.goodSince).toBe(1000);
        state = decideTier(state, (GOVERNOR.goodMs + GOVERNOR.slowMs) / 2, enough, 2000);
        expect(state.goodSince).toBeNull();
        expect(state.tier).toBe(1);
    });

    it('doubles the up-ban when an up-step is undone quickly (no flapping)', () => {
        let state = { ...createGovernorState(1, 0), upBlockedUntil: 0 };
        state = decideTier(state, good, enough, 1000);
        state = decideTier(state, good, enough, 1000 + GOVERNOR.upAfterGoodMs);
        expect(state.tier).toBe(0);
        const upAt = state.changedAt;
        const before = state.upBlockMs;
        state = decideTier(state, slow, enough, upAt + GOVERNOR.downCooldownMs);
        expect(state.tier).toBe(1);
        expect(state.upBlockMs).toBe(before * 2);
    });

    it('drops two tiers at once when the machine is far too slow, and never past the last', () => {
        let state = createGovernorState(0, 0);
        state = decideTier(state, GOVERNOR.slowMs * 2 + 1, enough, GOVERNOR.downCooldownMs + 1);
        expect(state.tier).toBe(2);
        state = decideTier(state, GOVERNOR.slowMs * 2 + 1, enough, 3 * GOVERNOR.downCooldownMs);
        expect(state.tier).toBe(MAX_TIER);
    });

    it('starts from the hardware: discrete GPUs at full quality, integrated and phone GPUs lower, software lowest', () => {
        expect(initialTier('ANGLE (NVIDIA, NVIDIA GeForce GTX 1060 6GB Direct3D11)', 2_000_000)).toBe(0);
        expect(initialTier('ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11)', 2_000_000)).toBe(1);
        expect(initialTier('Intel(R) Arc(TM) A770', 2_000_000)).toBe(0);
        expect(initialTier('Mali-G78', 1_000_000)).toBe(1);
        expect(initialTier('Google SwiftShader', 1_000_000)).toBe(2);
        expect(initialTier('NVIDIA GeForce RTX 4070', 12_000_000)).toBe(1);
        expect(initialTier('', 2_000_000)).toBe(0);
        expect(initialTier('SwiftShader', 20_000_000)).toBe(3);
    });

    it('reports the initial automatic quality chosen for the renderer', () => {
        const renderer = {
            getSize: (size: THREE.Vector2) => size.set(1310, 844),
            getPixelRatio: () => 1,
            getContext: () => ({
                getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 0x9246 }),
                getParameter: () => 'Google SwiftShader'
            }),
            shadowMap: {}
        } as unknown as THREE.WebGLRenderer;
        const context = {
            renderer, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(),
            envRoot: () => null, anchors: () => []
        };
        const changes: number[] = [];
        setQualitySetting('auto');
        const unsubscribe = onQualityChange(({ tier }) => changes.push(tier));
        try {
            updateQuality(context, 1000);
            updateQuality(context, 1016);
            expect(changes).toEqual([2]);
        } finally {
            unsubscribe();
            setQualitySetting('auto');
        }
    });

    it('tiers get cheaper and lodFlags follows them', () => {
        for (let i = 1; i < QUALITY_TIERS.length; i++) {
            expect(QUALITY_TIERS[i].pixelRatioCap).toBeLessThanOrEqual(QUALITY_TIERS[i - 1].pixelRatioCap);
            expect(QUALITY_TIERS[i].hideDistance).toBeLessThanOrEqual(QUALITY_TIERS[i - 1].hideDistance);
            expect(QUALITY_TIERS[i].treeDensity).toBeLessThanOrEqual(QUALITY_TIERS[i - 1].treeDensity);
            expect(QUALITY_TIERS[i].proxyDistance).toBeLessThan(QUALITY_TIERS[i - 1].proxyDistance);
        }
        expect(lodFlags(QUALITY_TIERS[0], 500, 5)).toEqual({ hidden: false, shadow: true, detail: false, far: false });
        expect(lodFlags(QUALITY_TIERS[3], 250, 5).hidden).toBe(true);
        expect(lodFlags(QUALITY_TIERS[3], 250, 200).hidden).toBe(false); // overview camera keeps the whole map
        expect(lodFlags(QUALITY_TIERS[3], 100, 5).hidden).toBe(false);
    });

    it('swaps a building for its box far away, with a margin that stops flicker, and later for big buildings', () => {
        // A machine that copes (tier 0) never swaps buildings for boxes.
        expect(lodFlags(QUALITY_TIERS[0], 5000, 5).far).toBe(false);
        const tier = QUALITY_TIERS[1];
        const edge = tier.proxyDistance;
        expect(lodFlags(tier, edge - 1, 5).far).toBe(false);
        expect(lodFlags(tier, edge + 1, 5).far).toBe(true);
        // Already a box: it stays one until clearly closer (inside PROXY_HYSTERESIS of the distance).
        expect(lodFlags(tier, edge * 0.95, 5, true).far).toBe(true);
        expect(lodFlags(tier, edge * 0.85, 5, true).far).toBe(false);
        // A prop that is not yet a box does not turn into one on the hysteresis margin.
        expect(lodFlags(tier, edge * 0.95, 5, false).far).toBe(false);
        // A big building keeps its detail from farther away.
        expect(lodFlags(tier, edge * 1.5, 5, false, 2).far).toBe(false);
        expect(lodFlags(tier, edge * 2.5, 5, false, 2).far).toBe(true);
    });

    it('keeps the sun shadow window on the drone, in whole texels, with the sun direction intact', () => {
        const sun = new THREE.DirectionalLight(0xffffff, 1);
        sun.castShadow = true;
        sun.position.set(-60, -40, 120);
        Object.assign(sun.shadow.camera, { left: -450, right: 450, top: 450, bottom: -450 });
        followDroneWithSun(sun, new THREE.Vector3(200.37, -130.11, 2), 2048);
        expect(sun.shadow.camera.right).toBe(SHADOW_FOLLOW_EXTENT);
        const texel = 2 * SHADOW_FOLLOW_EXTENT / 2048;
        expect(sun.target.position.x / texel).toBeCloseTo(Math.round(sun.target.position.x / texel), 6);
        expect(Math.abs(sun.target.position.x - 200.37)).toBeLessThanOrEqual(texel);
        const offset = sun.position.clone().sub(sun.target.position);
        expect([offset.x, offset.y, offset.z]).toEqual([-60, -40, 120]);
        // The sky model moves the sun: that becomes the new direction, the window stays on the drone.
        sun.position.set(30, 50, 100);
        followDroneWithSun(sun, new THREE.Vector3(200.37, -130.11, 2), 2048);
        const next = sun.position.clone().sub(sun.target.position);
        expect(next.x).toBeCloseTo(30 - 0, 5);
        expect(Math.abs(sun.target.position.x - 200.37)).toBeLessThanOrEqual(texel);
    });

    it('leaves a small arena window alone and snaps to texels', () => {
        const sun = new THREE.DirectionalLight(0xffffff, 1);
        sun.shadow.camera.right = 14; sun.shadow.camera.left = -14;
        followDroneWithSun(sun, null, 2048);
        expect(sun.shadow.camera.right).toBe(14);
        expect(snapToStep(1.23, .5)).toBe(1);
        expect(snapToStep(5, 0)).toBe(5);
        expect(shadowRedrawEvery(0)).toBe(1);
        expect(shadowRedrawEvery(1)).toBe(2);
    });
});
