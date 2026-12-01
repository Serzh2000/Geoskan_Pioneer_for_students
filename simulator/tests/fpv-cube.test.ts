import * as THREE from 'three';
import { createFpvCubeMesh, updateFpvCubeHeight } from '../public/modules/environment/obstacles/fpv-cube.js';
import { DRONE_COLLISION_RADIUS } from '../public/modules/physics/constants.js';
import { obstacleHasCollision } from '../public/modules/physics/collisions.js';
import { DRONE_DIMENSIONS } from '../public/modules/core/drone-dimensions.js';
import { restoreFpvCubeSize } from '../public/modules/shared/drone-scale.js';
import {
    clampFpvCubeHeight,
    fpvCubeFrameCentre,
    FPV_CUBE_DEFAULT_HEIGHT,
    FPV_CUBE_FRAMES,
    FPV_CUBE_FRAME_SIZE,
    FPV_CUBE_FRAME_THICKNESS,
    FPV_CUBE_LEG_INSET,
    FPV_CUBE_MAX_HEIGHT,
    FPV_CUBE_MIN_HEIGHT,
    FPV_CUBE_OPENING
} from '../public/modules/shared/fpv-cube-geometry.js';
import { OBJECT_TYPE } from '../public/modules/shared/object-types.js';
import { getCatalogCategory } from '../public/modules/ui/scene-manager/catalog.js';

const cube = (height?: number) => {
    const object = createFpvCubeMesh(height);
    object.updateMatrixWorld(true);
    return object;
};
const hit = (object: THREE.Object3D, x: number, y: number, z: number) => obstacleHasCollision(object, [new THREE.Vector3(x, y, z)]);

describe('FPV cube proportions', () => {
    it('uses the product dimensions directly in scene metres', () => {
        expect(FPV_CUBE_FRAME_SIZE).toBe(0.8);
        expect(FPV_CUBE_OPENING).toBe(0.6);
        expect(FPV_CUBE_MIN_HEIGHT).toBe(1.05);
        expect(FPV_CUBE_MAX_HEIGHT).toBe(1.45);
    });

    it('lets the whole drone through the opening with room to spare', () => {
        for (const { width } of Object.values(DRONE_DIMENSIONS)) {
            expect(FPV_CUBE_OPENING).toBeGreaterThan(width * 1.9);
        }
    });

    it.each([undefined, 1.25, 1.45])('preserves the dimensions and collision opening of an old cube (height %s)', height => {
        const oldFactor = 0.56854 / 0.29, transform = { x: 1.2, y: 1.2, z: 1.2 };
        const saved = restoreFpvCubeSize(height === undefined ? undefined : height * oldFactor, transform);
        const object = cube(saved.height);
        object.scale.set(saved.scale.x, saved.scale.y, saved.scale.z);
        object.updateMatrixWorld(true);
        const factor = oldFactor * transform.z;
        const top = (height ?? 1.05) * factor, centre = top - .4 * factor;
        expect(new THREE.Box3().setFromObject(object).max.z).toBeCloseTo(top, 5);
        expect(hit(object, 0, .4 * factor, centre)).toBe(false);
        expect(hit(object, .35 * factor, .4 * factor, centre)).toBe(true);
        expect(restoreFpvCubeSize(saved.height, saved.scale)).toEqual(saved);
    });
});

describe('FPV cube', () => {
    it('is a draggable scene object of its own type and appears among the flight props', () => {
        const object = cube();
        expect(object.userData.type).toBe(OBJECT_TYPE.FPV_CUBE);
        expect(object.userData.draggable).toBe(true);
        expect(getCatalogCategory('fpv-cube')).toBe('flight');
    });

    it('keeps its height within what the product allows', () => {
        expect(clampFpvCubeHeight(undefined)).toBe(FPV_CUBE_DEFAULT_HEIGHT);
        expect(clampFpvCubeHeight(0.5)).toBe(FPV_CUBE_MIN_HEIGHT);
        expect(clampFpvCubeHeight(30)).toBe(FPV_CUBE_MAX_HEIGHT);
        expect(cube(FPV_CUBE_MAX_HEIGHT).userData.fpvCubeHeight).toBeCloseTo(FPV_CUBE_MAX_HEIGHT, 6);
    });

    it('stands on the ground and tops out at the requested height', () => {
        for (const height of [FPV_CUBE_MIN_HEIGHT, FPV_CUBE_MAX_HEIGHT]) {
            const box = new THREE.Box3().setFromObject(cube(height));
            expect(box.min.z).toBeGreaterThanOrEqual(-1e-6);
            expect(box.max.z).toBeCloseTo(height, 2);
            expect(box.max.x - box.min.x).toBeLessThan(FPV_CUBE_FRAME_SIZE * 1.2);
        }
    });

    describe('collisions (default height)', () => {
        const object = cube();
        const centre = fpvCubeFrameCentre(FPV_CUBE_DEFAULT_HEIGHT);
        const half = FPV_CUBE_FRAME_SIZE / 2;
        const bandMiddle = (FPV_CUBE_OPENING + FPV_CUBE_FRAME_SIZE) / 4;

        it('lets a drone fly through the middle of every opening', () => {
            for (const frame of FPV_CUBE_FRAMES) {
                const [x, y] = frame.normal === 'y' ? [0, frame.offset] : [frame.offset, 0];
                expect(hit(object, x, y, centre)).toBe(false);
            }
            expect(hit(object, 0, 0, centre)).toBe(false); // inside the cube
        });

        it('hits the border of a frame, beside, above and below the opening', () => {
            expect(hit(object, bandMiddle, half, centre)).toBe(true);
            expect(hit(object, 0, half, centre + bandMiddle)).toBe(true);
            expect(hit(object, 0, half, centre - bandMiddle)).toBe(true);
        });

        it('is clear anywhere away from the frames, and a close pass beside one is clear too', () => {
            expect(hit(object, 0, half + 2, centre)).toBe(false);
            expect(hit(object, 0, half + FPV_CUBE_FRAME_THICKNESS / 2 + DRONE_COLLISION_RADIUS + 0.03, centre)).toBe(false);
        });

        it('hits a leg of the stand, but not the space between the legs', () => {
            const legMiddle = (centre - half) / 2;
            expect(hit(object, FPV_CUBE_LEG_INSET, FPV_CUBE_LEG_INSET, legMiddle)).toBe(true);
            expect(hit(object, 0, 0, legMiddle)).toBe(false);
        });
    });
});

describe('changing the height of a placed cube', () => {
    it('rebuilds the cube in place, clamps to the product range and reports no change when the height is the same', () => {
        const cube = createFpvCubeMesh(FPV_CUBE_MIN_HEIGHT);
        cube.position.set(2, 3, 0);
        const identity = cube.uuid;
        const before = new THREE.Box3().setFromObject(cube).max.z;

        expect(updateFpvCubeHeight(cube, FPV_CUBE_MAX_HEIGHT)).toBe(true);
        expect(cube.uuid).toBe(identity);
        expect(cube.position.toArray()).toEqual([2, 3, 0]);
        expect(cube.userData.fpvCubeHeight).toBeCloseTo(FPV_CUBE_MAX_HEIGHT, 6);
        expect(new THREE.Box3().setFromObject(cube).max.z).toBeGreaterThan(before);

        expect(updateFpvCubeHeight(cube, FPV_CUBE_MAX_HEIGHT)).toBe(false);
        expect(updateFpvCubeHeight(cube, 99)).toBe(false); // 99 m is clamped back to the maximum
        expect(updateFpvCubeHeight(cube, 0.01)).toBe(true);
        expect(cube.userData.fpvCubeHeight).toBeCloseTo(FPV_CUBE_MIN_HEIGHT, 6);
    });
});
