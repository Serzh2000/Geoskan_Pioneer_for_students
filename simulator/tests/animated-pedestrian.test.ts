import * as THREE from 'three';
import { jest } from '@jest/globals';
import { instantiatePedestrian, pedestrianAnimationSlot, pedestrianCastHeight, pedestrianCastVariant, pedestrianMaterialTint, pedestrianVariant, preparePedestrianRig, type AnimatedPedestrian } from '../public/modules/world/animated-pedestrian.js';

function sampleRig() {
    const scene = new THREE.Group();
    const mesh = new THREE.SkinnedMesh(new THREE.BoxGeometry(.7, 2, .35), new THREE.MeshBasicMaterial());
    mesh.position.y = 1;
    const vertexCount = mesh.geometry.getAttribute('position').count;
    mesh.geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(vertexCount * 4), 4));
    mesh.geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Array.from({ length: vertexCount * 4 }, (_, i) => i % 4 ? 0 : 1), 4));
    const hips = new THREE.Bone(); hips.name = 'Hips';
    for (const name of ['Head', 'upperarm_r', 'lowerarm_r']) {
        const bone = new THREE.Bone();
        bone.name = name;
        hips.add(bone);
    }
    mesh.add(hips);
    mesh.bind(new THREE.Skeleton([hips]));
    scene.add(mesh);
    return preparePedestrianRig({ scene, animations: ['Idle', 'Walk', 'Run'].map(name => new THREE.AnimationClip(name, 1, [
        new THREE.VectorKeyframeTrack('Hips.position', [0, 1], [0, 0, 0, 4, name === 'Idle' ? 0 : .1, 3])
    ])) });
}

it('grounds a Y-up skinned actor at the requested scene height and faces +X', () => {
    const model = instantiatePedestrian(sampleRig(), 1.7);
    model.root.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(model.root, true);
    expect(bounds.min.z).toBeCloseTo(0, 5);
    expect(bounds.max.z).toBeCloseTo(1.7, 5);
    const basis = model.root.children[0];
    const facing = new THREE.Vector3(0, 0, 1).transformDirection(basis.matrixWorld);
    expect(facing.x).toBeCloseTo(1, 6);
    model.dispose();
});

it('isolates skeletal poses and keeps animated translation in place', () => {
    const rig = sampleRig(), a = instantiatePedestrian(rig, 1.7), b = instantiatePedestrian(rig, 1.7);
    const x = a.root.getObjectByName('Hips') as THREE.Bone;
    const y = b.root.getObjectByName('Hips') as THREE.Bone;
    const parent = new THREE.Group(); parent.add(a.root, b.root);
    expect(x).not.toBe(y);
    for (let i = 0; i < 6; i++) a.update('run', 2.7, .08);
    expect(x.position.x).toBeCloseTo(0);
    expect(x.position.z).toBeCloseTo(0);
    expect(x.position.y).toBeGreaterThan(.02);
    expect(y.position.y).toBeCloseTo(0);
    a.dispose(); a.dispose();
    expect(parent.children).toEqual([b.root]);
    expect(a.root.children).toHaveLength(0);
    b.update('walk', 1.4, .1);
    expect(y.position.y).toBeGreaterThan(0);
    b.dispose();
});

it('disposes an obsolete asynchronous load before it can attach', async () => {
    const root = new THREE.Group(), slot = pedestrianAnimationSlot();
    const rig = instantiatePedestrian(sampleRig(), 1.7), release = jest.spyOn(rig, 'dispose');
    const ready = jest.fn();
    let complete!: (value: AnimatedPedestrian) => void;
    slot.update(root, true, () => new Promise(resolve => { complete = resolve; }), ready);
    slot.clear(root);
    complete(rig);
    await Promise.resolve();
    expect(ready).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
    expect(root.children).toHaveLength(0);
    expect(root.userData.animatedPedestrian).toBeUndefined();
});

it('corrects ground penetration after the mixer deforms the legs', () => {
    const rig = sampleRig();
    rig.clips.walk = new THREE.AnimationClip('Walk', 1, [
        new THREE.VectorKeyframeTrack('Hips.position', [0, .5, 1], [0, 0, 0, 0, -.2, 0, 0, 0, 0])
    ]);
    const model = instantiatePedestrian(rig, 1.7);
    for (let i = 0; i < 10; i++) {
        model.update('walk', 1.35, .05);
        const bounds = new THREE.Box3().setFromObject(model.root, true);
        expect(bounds.min.z).toBeCloseTo(0, 6);
    }
    model.dispose();
});

it('samples the simulation phase when a rig appears while paused', () => {
    const model = instantiatePedestrian(sampleRig(), 1.7);
    const hips = model.root.getObjectByName('Hips')!;
    const head = model.root.getObjectByName('Head')!;
    const rest = head.quaternion.clone();
    model.update('walk', 1.35, 0, .3, undefined, { phase: .75, gazePitch: .4 });
    expect(hips.position.y).toBeCloseTo(.075);
    expect(head.quaternion.angleTo(rest)).toBeGreaterThan(.4);
    model.update('walk', 1.35, .05, 0, undefined, { phase: .25 });
    expect(hips.position.y).toBeCloseTo(.025);
    expect(head.quaternion.angleTo(rest)).toBeCloseTo(0, 5);
    model.update('idle', 0, 0, 0, undefined, { phase: .25 });
    expect(hips.position.y).toBeCloseTo(0);
    model.dispose();
});

it('retains the fallback during a load failure and throttles the next attempt', async () => {
    jest.useFakeTimers();
    try {
        const slot = pedestrianAnimationSlot(), root = new THREE.Group();
        const load = jest.fn<() => Promise<AnimatedPedestrian>>()
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce(instantiatePedestrian(sampleRig(), 1.7));
        const loaded = jest.fn();
        const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
        slot.update(root, true, load, loaded);
        await settle();
        expect(root.children).toHaveLength(0);
        slot.update(root, true, load, loaded);
        expect(load).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(15_000);
        slot.update(root, true, load, loaded);
        await settle();
        expect(load).toHaveBeenCalledTimes(2);
        expect(loaded).toHaveBeenCalledTimes(1);
        expect(root.userData.animatedPedestrian).toBe(true);
        slot.clear(root);
    } finally {
        jest.useRealTimers();
    }
});

it('applies and resets gaze and arm offsets without changing the cached rig', () => {
    const model = instantiatePedestrian(sampleRig(), 1.7);
    const head = model.root.getObjectByName('Head')!;
    const arm = model.root.getObjectByName('lowerarm_r')!;
    const rest = head.quaternion.clone();
    model.update('idle', 0, .05, .4, { side: 0, weight: 1 });
    expect(head.quaternion.angleTo(rest)).toBeCloseTo(.4, 5);
    expect(arm.quaternion.angleTo(rest)).toBeCloseTo(.85, 5);
    model.update('idle', 0, .05, .4, { side: 0, weight: 1 });
    expect(head.quaternion.angleTo(rest)).toBeCloseTo(.4, 5);
    model.update('idle', 0, .05);
    expect(head.quaternion.angleTo(rest)).toBeCloseTo(0, 5);
    expect(arm.quaternion.angleTo(rest)).toBeCloseTo(0, 5);
    model.dispose();
});

it('shares deterministic wardrobe materials and preserves source maps and eye shading', () => {
    const rig = sampleRig();
    const texture = new THREE.Texture();
    const top = new THREE.MeshStandardMaterial({ name: 'tee / top', map: texture, roughness: .8 });
    const eyes = new THREE.MeshStandardMaterial({ name: 'Eyes', color: 0x443822, roughness: .23 });
    (rig.scene.children[0] as THREE.Mesh).material = [top, eyes];
    const look = { index: 4, sex: 'female', skin: 0xb58a70, hair: 0x463126, wardrobe: 1 } as const;
    const first = instantiatePedestrian(rig, 1.7, look);
    const same = instantiatePedestrian(rig, 1.6, look);
    const other = instantiatePedestrian(rig, 1.7, { ...look, index: 5 });
    function materials(actor: AnimatedPedestrian) {
        const mesh = actor.root.children[0].children[0].children[0] as THREE.Mesh;
        return mesh.material as THREE.MeshStandardMaterial[];
    }
    expect(pedestrianVariant(4)).toBe(1);
    expect(pedestrianVariant(5)).toBe(2);
    expect(pedestrianMaterialTint('Eyes', look)).toBeUndefined();
    expect(pedestrianMaterialTint('tee / lace', look)).toBeUndefined();
    expect(pedestrianMaterialTint('tee / trousers', look)).toBe(pedestrianMaterialTint('Bottom', look));
    expect(materials(first)[0]).toBe(materials(same)[0]);
    expect(materials(first)[0]).not.toBe(materials(other)[0]);
    expect(materials(first)[0].color.getHex()).toBe(pedestrianMaterialTint('Top', look));
    expect(materials(first)[0].map).toBe(texture);
    expect(materials(first)[0].roughness).toBe(top.roughness);
    expect(materials(first)[1]).toBe(eyes);
    expect(top.color.getHex()).toBe(0xffffff);
    first.dispose(); same.dispose(); other.dispose();
});

it('selects age and sex authentically and preserves the authored scale', () => {
    expect(pedestrianCastVariant({ sex: 'female', profile: 'Schoolkid', index: 9 })).toBe(0);
    expect(pedestrianCastVariant({ sex: 'female', profile: 'Adult', index: 0 })).toBe(1);
    expect(pedestrianCastVariant({ sex: 'female', profile: 'Elder', index: 2 })).toBe(2);
    expect(pedestrianCastVariant({ sex: 'male', profile: 'Teen', index: 3 })).toBe(0);
    expect(pedestrianCastVariant({ sex: 'male', profile: 'Adult', index: 0 })).toBe(1);
    expect(pedestrianCastVariant({ sex: 'male', profile: 'Adult', index: 1 })).toBe(2);
    expect(pedestrianCastVariant({ sex: 'male', profile: 'Child', index: 0 })).toBeUndefined();
    expect(pedestrianCastVariant({ sex: 'female', profile: 'Teen', index: 1 })).toBeUndefined();
    expect(pedestrianCastVariant({ sex: 'male', profile: 'Elder', index: 4 })).toBeUndefined();
    expect(pedestrianCastHeight('female', 0)).toBeLessThan(pedestrianCastHeight('female', 1));
    expect(pedestrianCastHeight('male', 1)).toBeGreaterThan(pedestrianCastHeight('male', 2));
});

it('advertises and plays a supplied wait clip, using idle when an optional clip is absent', () => {
    const rig = sampleRig();
    rig.clips.wait = new THREE.AnimationClip('Wait', 1, [
        new THREE.VectorKeyframeTrack('Hips.position', [0, 1], [0, 0, 0, 0, .2, 0])
    ]);
    const model = instantiatePedestrian(rig, 1.7);
    const hips = model.root.getObjectByName('Hips')!;
    expect(model.hasAnimation?.('wait')).toBe(true);
    expect(model.hasAnimation?.('talk')).toBe(false);
    for (let i = 0; i < 7; i++) model.update('wait', 0, .08);
    expect(hips.position.y).toBeGreaterThan(.09);
    for (let i = 0; i < 7; i++) model.update('talk', 0, .08);
    expect(hips.position.y).toBeCloseTo(0, 5);
    model.dispose();
});
