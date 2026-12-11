import * as THREE from 'three';
import type { FacadeStyle } from './kudrovo/facade-atlas.js';
import type { Building, Plan, Road } from './kudrovo/plan.js';
import { extent, solidMaps, type XY } from './kudrovo/spatial.js';
import type { IndexedLandscape } from './kudrovo/tiles.js';

const historical = (id: string, label: string, wall: string, roof: string): FacadeStyle => ({
    id, label, wall, roof, family: 'historic', accent: '#e4ddce', secondary: wall,
    base: '#a59683', frame: '#f3e8d5', glass: '#405558', pattern: 'frames', surface: 'plaster', bay: 3.4
});
const winterPalace = historical('winter-palace', 'Зимний дворец', '#73a99b', '#506e61');
const exchange = historical('old-exchange', 'Биржа', '#d4b98d', '#646e69');
const kunstkamera = historical('kunst-kamera', 'Кунсткамера', '#81a6a2', '#58726c');
const generalStaff = historical('general-staff', 'Главный штаб', '#c4aa75', '#686b63');
const masonry = historical('historic-block', 'Исторический квартал', '#bdab95', '#67635e');

function styleOf(building: Building) {
    const name = building.name ?? '';
    if (/зимний дворец/i.test(name)) return winterPalace;
    if (/бирж[аи]/i.test(name)) return exchange;
    if (/кунсткамер/i.test(name)) return kunstkamera;
    if (/главн.*штаб/i.test(name)) return generalStaff;
    return masonry;
}

const columns = new Set(['r2000648', 'r3084697', 'r19710429']);
const palaceDeckWays = new Set(['w362796524', 'w362796525']);
const separation = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const midpoint = (a: XY, b: XY): XY => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

function uniteBridgeLanes(roads: Road[]) {
    const ways = roads.filter(road => palaceDeckWays.has(road.id));
    if (ways.length !== 2) return roads;
    const [west, east] = ways;
    const [a, b] = [west.lines[0]?.[0], west.lines[0]?.at(-1)];
    const [c, d] = [east.lines[0]?.[0], east.lines[0]?.at(-1)];
    if (!a || !b || !c || !d) return roads;
    const [acrossA, acrossB] = separation(a, c) < separation(a, d) ? [c, d] : [d, c];
    // OSM represents the two directions separately. The deck also covers the median.
    const width = (separation(a, acrossA) + separation(b, acrossB) + west.width + east.width) / 2;
    return [...roads.filter(road => !palaceDeckWays.has(road.id)), {
        ...west, id: 'palace-deck', width, lines: [[midpoint(a, acrossA), midpoint(b, acrossB)]], surfaceLines: undefined
    }];
}

export function petersburgFacades(plan: Plan): Plan {
    return {
        ...plan,
        buildings: plan.buildings.filter(building => !columns.has(building.id))
            .map(building => ({ ...building, style: styleOf(building).id })),
        roads: uniteBridgeLanes(plan.roads),
        facadeStyles: [masonry, winterPalace, exchange, kunstkamera, generalStaff]
    };
}

function rotatedFootprint(x: number, y: number, length: number, width: number, angle: number) {
    const c = Math.cos(angle), s = Math.sin(angle);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([u, v]): XY => [
        x + c * u * length / 2 - s * v * width / 2,
        y + s * u * length / 2 + c * v * width / 2
    ]);
}

function bridgePiers(root: IndexedLandscape, road: Road, stone: THREE.Material) {
    const grid = solidMaps.get(root);
    for (const line of road.lines) {
        const spans = line.slice(1).map((point, index) => {
            const [x, y] = line[index];
            const dx = point[0] - x, dy = point[1] - y;
            return { x, y, dx, dy, length: Math.hypot(dx, dy) };
        });
        const length = spans.reduce((sum, span) => sum + span.length, 0);
        if (length < 40) continue;
        const top = Math.max(1, road.layer ?? 1) * 4.5 - .4;
        // Five spans at the Palace Bridge. Stations are distributed along the surveyed centreline.
        for (const fraction of [.2, .4, .6, .8]) {
            let distance = length * fraction;
            for (const span of spans) {
                if (distance > span.length) {
                    distance -= span.length;
                    continue;
                }
                if (!span.length) continue;
                const x = span.x + span.dx * distance / span.length;
                const y = span.y + span.dy * distance / span.length;
                const angle = Math.atan2(span.dy, span.dx);
                const pier = new THREE.Mesh(new THREE.BoxGeometry(6, road.width * .9, top), stone);
                pier.position.set(x, y, top / 2);
                pier.rotation.z = angle;
                pier.castShadow = true;
                pier.name = 'Опора Дворцового моста';
                const rings = [rotatedFootprint(x, y, 6, road.width * .9, angle)];
                const bounds = extent(rings);
                root.addSurface(pier, bounds);
                grid?.add({ rings, bottom: 0, top }, bounds);
                break;
            }
        }
    }
}

export function addPetersburgDetails(root: IndexedLandscape, plan: Plan, sourceBuildings: Building[]) {
    const granite = new THREE.MeshLambertMaterial({ color: '#9c8c80' });
    const palaceRoad = plan.roads.filter(road => road.bridge && /дворцовый мост/i.test(plan.streets[road.street ?? -1] ?? ''));
    for (const road of palaceRoad) bridgePiers(root, road, granite);
    const red = new THREE.MeshLambertMaterial({ color: '#975137' });
    const bronze = new THREE.MeshLambertMaterial({ color: '#4c6759' });
    for (const building of sourceBuildings.filter(item => columns.has(item.id))) {
        const [left, bottom, right, top] = extent(building.rings);
        const x = (left + right) / 2, y = (bottom + top) / 2;
        const h = building.height ?? 30;
        const w = Math.max(2, Math.min(right - left, top - bottom));
        const landmark = new THREE.Group();
        landmark.name = building.name ?? 'Колонна';
        landmark.position.set(x, y, 0);
        const base = new THREE.Mesh(new THREE.BoxGeometry(w, w, h * .18), granite);
        base.position.z = h * .09;
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(w * .24, w * .32, h * .72, 12), red);
        shaft.rotation.x = Math.PI / 2;
        shaft.position.z = h * .54;
        const crown = new THREE.Mesh(new THREE.CylinderGeometry(w * .26, w * .33, h * .10, 8), bronze);
        crown.rotation.x = Math.PI / 2;
        crown.position.z = h * .95;
        landmark.add(base, shaft, crown);
        for (const part of [base, shaft, crown]) part.castShadow = true;
        const rings = [rotatedFootprint(x, y, w, w, 0)];
        const bounds = extent(rings);
        root.addSurface(landmark, bounds);
        solidMaps.get(root)?.add({ rings, bottom: 0, top: h }, bounds);
    }
}
