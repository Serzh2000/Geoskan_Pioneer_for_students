import kit from '../public/assets/models/props/people-ru-v2.mesh.json';
import { peopleGeometry } from '../public/modules/world/person-model.js';

test('all civilian outfits keep indexed, single-material clothing and the original sole and wrist pivots', () => {
    const assets = kit.assets as Record<string, Array<{ index: number[]; position: number[] }>>;
    for (const [outfit, look] of Object.entries(kit.meta.outfits)) {
        const { lengths, width } = kit.meta.profiles[look.profile as keyof typeof kit.meta.profiles];
        let bodyTriangles = 0;
        for (const [key, [source]] of Object.entries(assets)) {
            if (!key.startsWith(outfit + '_') || key.endsWith('_head')) continue;
            const geometry = peopleGeometry(key);
            expect(geometry.groups).toHaveLength(0);
            const count = geometry.getAttribute('position').count;
            for (const attr of ['position', 'normal', 'color']) {
                const data = geometry.getAttribute(attr);
                expect(data.count).toBe(count);
                expect(data.array.every(Number.isFinite)).toBe(true);
            }
            const index = geometry.getIndex()!;
            expect(index.array.every((i) => i >= 0 && i < count)).toBe(true);
            bodyTriangles += index.count / 3;
            if (/_(foot|foreArm)_[LR]$/.test(key) || key.endsWith('_torso')) {
                expect(index.count).toBeGreaterThan(source.index.length);
            }
            if (/_foot_[LR]$/.test(key)) expect(geometry.boundingBox!.min.z).toBeCloseTo(-lengths.ankleToSole, 5);
            if (/_foreArm_[LR]$/.test(key)) {
                const fingertipsBelowWrist = -lengths.foreArm - geometry.boundingBox!.min.z;
                expect(fingertipsBelowWrist / width).toBeGreaterThan(0.073);
                expect(fingertipsBelowWrist / width).toBeLessThan(0.086);
            }
        }
        expect(bodyTriangles).toBeLessThan(13_000);
    }
});
