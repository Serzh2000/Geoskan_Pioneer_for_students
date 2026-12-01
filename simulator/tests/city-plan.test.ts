import { generateTrainingLayout } from '../public/modules/environment/training/layout.js';
import { spacingViolations } from './helpers/layout-rules.js';
import { distanceToPath, insidePolygon } from '../public/modules/environment/training/geography.js';
import { polygonsNear } from '../public/modules/environment/training/decal-geometry.js';
import { contourInLessonReserve } from '../public/modules/environment/training/lesson-reserve.js';


describe('big city generator', () => {
    const seeds = [1, 2, 3, 7, 20261009];

    it('fills the whole map and is repeatable', () => {
        const layout = generateTrainingLayout({ profile: 'city', seed: 5 });
        expect(layout.size).toBe(600);
        expect(generateTrainingLayout({ profile: 'city', seed: 5 })).toEqual(layout);
        expect(generateTrainingLayout({ profile: 'city', size: 480, seed: 5 }).size).toBe(480);
        expect(generateTrainingLayout({ profile: 'city', size: 1e9, seed: 5 }).size).toBe(600);
    });

    it.each(seeds)('seed %i keeps every spacing rule', seed => {
        const layout = generateTrainingLayout({ profile: 'city', seed });
        expect(spacingViolations(layout)).toEqual([]);
        expect(layout.objects.length).toBeLessThanOrEqual(4200);
        const { parcels, parking, fields } = layout.town!;
        expect(parcels.some(p => p.kind === 'court')).toBe(true);
        expect(parking.length).toBeGreaterThan(0);
        expect(parcels.some(p => contourInLessonReserve(p.points))).toBe(false);
        expect(parcels.filter(p => p.kind === 'yard').map(p => p.owner)).toEqual(layout.objects.filter(p => p.type === 'house'));
        expect(fields.map(f => f.parcel.owner)).toEqual(layout.objects.filter(p => p.type === 'school'));
        const side = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
        for (const { parcel } of fields) {
            expect(side(parcel.points[0], parcel.points[1])).toBeCloseTo(28);
            expect(side(parcel.points[1], parcel.points[2])).toBeCloseTo(15);
        }
        for (const { roadId, bays, apron, cars, curbs } of parking) {
            const road = layout.paths.find(p => p.id === roadId)!;
            expect(road).toBeDefined();
            expect(bays).toHaveLength(6);
            expect(apron.some(p => distanceToPath(p, road.points) < road.width / 2) ||
                distanceToPath({ x: (apron[0].x + apron[1].x) / 2, y: (apron[0].y + apron[1].y) / 2 }, road.points) < road.width / 2 ||
                distanceToPath({ x: (apron[2].x + apron[3].x) / 2, y: (apron[2].y + apron[3].y) / 2 }, road.points) < road.width / 2).toBe(true);
            for (const bay of bays) {
                expect(side(bay[0], bay[1])).toBeCloseTo(2.5);
                expect(side(bay[1], bay[2])).toBeCloseTo(5);
            }
            for (const car of cars) {
                expect(bays.some(bay => car.contour.every(p => insidePolygon(p, bay)))).toBe(true);
                expect(curbs.some(c => polygonsNear(c.points, car.contour, .005))).toBe(false);
            }
        }
    });

    it.each(seeds)('seed %i has a real city: landmarks, an overpass and a logical road network', seed => {
        const layout = generateTrainingLayout({ profile: 'city', seed });
        const types = new Map<string, number>();
        for (const prop of layout.objects) types.set(prop.type, (types.get(prop.type) ?? 0) + 1);
        for (const type of ['hospital', 'school', 'church', 'restaurant', 'fire-station', 'police-station', 'station', 'building', 'house', 'bench', 'cafe-table', 'bus-stop', 'power-pylon']) {
            expect([type, types.get(type) ?? 0]).not.toEqual([type, 0]);
        }
        expect(types.get('building')! + types.get('house')!).toBeGreaterThan(85);
        // Город, а не посёлок: многоэтажек (длинных, по нескольку подъездов) не меньше 40 у сетки; радиальный план - компактный
        // старый центр на кольцах (не шире полосы сбоку от урока), у него порог 18. Среди домов есть длинные.
        const radial = layout.paths.some(p => p.id.startsWith('city-ring'));
        expect(types.get('building')!).toBeGreaterThanOrEqual(radial ? 18 : 40);
        expect(layout.objects.some(p => p.type === 'building' && (p.sections ?? 1) >= 3)).toBe(true);
        const overpass = layout.bridges.find(b => b.kind === 'overpass');
        expect(overpass).toBeDefined();
        expect(overpass!.height).toBeGreaterThan(5);
        const rail = layout.paths.find(p => p.id === 'rail-main')!;
        expect(distanceToPath(overpass!, rail.points)).toBeLessThan(.5);
        // The overpass lifts a real road: that road reaches the railway from both sides.
        const artery = layout.paths.find(p => p.id === overpass!.pathId)!;
        expect(artery.kind).toBe('road');
        expect(Math.min(...artery.points.map(p => p.y))).toBeLessThan(rail.points[0].y - 5);
        expect(Math.max(...artery.points.map(p => p.y))).toBeGreaterThan(rail.points[0].y + 5);
        const roads = layout.paths.filter(p => p.kind === 'road');
        expect(roads.length).toBeGreaterThanOrEqual(12);
        // Every long street meets another road (or leaves the map): nothing floats free on the map.
        const half = layout.size / 2;
        for (const road of roads) {
            if (road.hierarchy === 'lane' || /-rib|^farm-lane|^airfield-road|^industry-road|^station-road/.test(road.id)) continue;
            const others = roads.filter(r => r !== road);
            for (const end of [road.points[0], road.points[road.points.length - 1]]) {
                const connected = Math.abs(end.x) > half - 12 || Math.abs(end.y) > half - 12 || others.some(other => distanceToPath(end, other.points) < .6)
                    || layout.paths.some(p => p.kind === 'footpath' && distanceToPath(end, p.points) < .6);
                expect([road.id, connected]).toEqual([road.id, true]);
            }
        }
        expect(layout.bridges.filter(b => b.kind === 'river').length).toBeGreaterThanOrEqual(1);
    });

    it('the lesson strip lies in a park block of the grid, or clear of a radial plan', () => {
        let parks = 0;
        for (let seed = 1; seed <= 16; seed++) {
            const layout = generateTrainingLayout({ profile: 'city', seed });
            const park = layout.districts.find(d => d.id === 'district-park-lesson');
            if (!park) continue;
            parks++;
            for (const marker of layout.checkpoints) expect(Math.abs(marker.x - park.x) < park.width / 2 && Math.abs(marker.y - park.y) < park.depth / 2).toBe(true);
        }
        expect(parks).toBeGreaterThan(2);
    });

    it('every seed builds a city, and the radial plan really occurs', () => {
        // Радиальный вариант раньше не помещался сбоку от урока (минимальный радиус шире полосы) и не строился ни разу;
        // на сиде 15 не встал ни один вариант, и «город» состоял из 10 многоэтажек посёлков.
        let radial = 0;
        for (let seed = 1; seed <= 40; seed++) {
            const layout = generateTrainingLayout({ profile: 'city', seed });
            if (layout.paths.some(p => p.id.startsWith('city-ring'))) radial++;
            expect([seed, layout.objects.filter(p => p.type === 'building').length >= 15]).toEqual([seed, true]);
        }
        expect(radial).toBeGreaterThanOrEqual(3);
    });

    it('generates fast enough to build on demand', () => {
        const start = Date.now();
        generateTrainingLayout({ profile: 'city', seed: 11, size: 600 });
        // Shared CI runners are several times slower and noisier than a dev machine.
        expect(Date.now() - start).toBeLessThan(4000 * (process.env.CI ? 3 : 1));
    });
});
