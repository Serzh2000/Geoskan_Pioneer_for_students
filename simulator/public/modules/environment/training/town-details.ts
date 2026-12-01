import * as THREE from 'three';
import { createFleet, type FleetCar } from '../../world/car-fleet.js';
import { CAR_COLORS } from '../../world/vehicle-kinds.js';
import { setCommonMeta } from '../obstacles/utils.js';
import { createStreetAsset } from '../obstacles/street-ru.js';
import { addYardBatches, addYardCollider, setYardCollision, type YardPlacement } from '../obstacles/yard-ru.js';
import type { GroundLayer } from '../ground/layers.js';
import type { Point2 } from './geography.js';
import type { TrainingLayout } from './layout.js';
import { quad } from './decal-geometry.js';
import type { DecalPlan } from './decal-plan.js';
import { openBoxGeometry } from './world-surfaces.js';
import { yardFrame, yardModuleBoxes, yardStructures, yardsOf } from './yards.js';
import { contourInLessonReserve } from './lesson-reserve.js';
import { stripBetween } from './town-parcels.js';

/*
 * Подробности жилых кварталов, по которым с высоты дрона читается масштаб (разбор генератора с Astra, 29.11.2026):
 *   - участки частных домов в глубину, с забором, огородом и сараем;
 *   - парковочный карман двора: места 2.5 x 5 м под настоящую машину, повёрнутые по ближайшей улице;
 *   - спортплощадка школы 15 x 28 м.
 * Коллизии дворовых моделей собраны отдельно от плоских покрытий и общих мешей материалов.
 * Ряд гаражей - настоящий объект раскладки (`garages`), его меш здесь же: createGarageRowMesh.
 */

/** Боксов в ряду гаражей и размер бокса: 3 x 6 x 2.6 м. */
export const GARAGE_BOXES = 8, GARAGE_W = 3, GARAGE_D = 6, GARAGE_H = 2.6;

const GARAGE_COLORS = [0x687e85, 0x65755d, 0x8a5044, 0x486575, 0x74684f, 0x838981, 0x586153, 0x72626e];

/** Восемь боксов, ворота обращены к улице (локальная -Y). */
export function createGarageRowMesh(seed = 0): THREE.Group {
    const halfWidth = GARAGE_BOXES * GARAGE_W / 2;
    const group = setCommonMeta(new THREE.Group(), 'Гаражи', { collidableRadius: Math.hypot(halfWidth, GARAGE_D / 2) });
    const boxes: YardPlacement[] = Array.from({ length: GARAGE_BOXES }, (_, i) => ({
        asset: 'GarageBox', x: -halfWidth + (i + .5) * GARAGE_W, y: 0, angle: 0,
        color: GARAGE_COLORS[((seed >>> 0) + i) % GARAGE_COLORS.length]
    }));
    addYardBatches(group, boxes);
    setYardCollision(group, boxes.flatMap(yardModuleBoxes));
    return group;
}

export function planTownDetails(group: THREE.Group, layout: TrainingLayout, plan: DecalPlan): void {
    if (!layout.paths.length) return;
    const detail = new THREE.Group(); detail.name = 'Участки, дорожки и площадки'; detail.userData.collidable = false;
    const models = new THREE.Group(); models.name = 'Дворовые модели'; models.userData.collidable = false;
    const solids = new THREE.Group(); solids.name = 'Коллизии дворовых моделей';
    const placements: YardPlacement[] = [];
    const dark = new THREE.MeshStandardMaterial({ color: 0x535e62, roughness: .85 });
    const flat = (points: Point2[], color: number, layer: GroundLayer, paint?: Point2[][]) =>
        plan.reserve(detail, { points, color, layer, pass: 'town', draped: layer === 'strip' }, paint);
    const box = (c: Point2, angle: number, w: number, d: number, z: number, h: number, material: THREE.Material,
        hidden?: Parameters<typeof openBoxGeometry>[3]) => {
        if (contourInLessonReserve(quad(c, angle, w / 2, d / 2))) return;
        plan.drawLater(() => {
            const geometry = hidden ? openBoxGeometry(w, d, h, hidden) : new THREE.BoxGeometry(w, d, h);
            const mesh = new THREE.Mesh(geometry, material);
            mesh.position.set(c.x, c.y, z + h / 2); mesh.rotation.z = angle; detail.add(mesh);
        });
    };

    for (const { parcel, centre, angle } of layout.town?.fields ?? []) {
        const cu = Math.cos(angle), su = Math.sin(angle);
        const paint = [
            ...[-7.3, 7.3].map(v => quad({ x: centre.x - v * su, y: centre.y + v * cu }, angle, 13.85, .05)),
            ...[-13.8, 0, 13.8].map(u => quad({ x: centre.x + u * cu, y: centre.y + u * su }, angle, .05, 7.25))
        ];
        const court = flat(parcel.points, 0x5f8f4e, 'court', paint);
        if (!court) continue;
        for (const u of [-13.4, 13.4]) {
            const goal = { x: centre.x + u * cu, y: centre.y + u * su };
            const rotation = angle - Math.sign(u) * Math.PI / 2;
            const net = { x: goal.x + Math.sign(u) * .53 * cu, y: goal.y + Math.sign(u) * .53 * su };
            if (contourInLessonReserve(quad(net, rotation, 1.58, .57))) continue;
            plan.drawLater(() => {
                const mesh = createStreetAsset('FootballGoal');
                mesh.name = 'FootballGoal';
                mesh.position.set(goal.x, goal.y, court.z);
                mesh.rotation.z = rotation;
                detail.add(mesh);
            });
        }
    }
    // ---------------------------------------------------------------- участки частных домов
    for (const yard of yardsOf(layout)) {
        const prop = yard.prop, r = prop.rotation ?? 0, at = yardFrame(prop);
        if (!layout.town && !plan.clear(yard.poly, prop)) continue;
        const ground = flat(yard.poly, 0x8b966c, 'yard');
        if (!ground) continue;
        const { fences, props, beds, walk } = yardStructures(yard, layout);
        const items = [...fences, ...props];
        for (const item of items) placements.push({ ...item, ...at(item.x, item.y), angle: r + item.angle, z: ground.z });
        const shape = new THREE.Group(); shape.name = yard.owner;
        shape.position.set(prop.x, prop.y, ground.z); shape.rotation.z = r;
        setYardCollision(shape, items.flatMap(yardModuleBoxes));
        solids.add(shape);
        for (const { x, y, hw, hd } of beds) {
            const points = quad(at(x, y), r, hw, hd);
            plan.reserve(detail, { points, color: 0x6f6a45, layer: 'garden', pass: 'town', owner: ground });
        }
        if (walk) {
            const points = stripBetween(at(walk.from.x, walk.from.y), at(walk.to.x, walk.to.y), .7);
            plan.reserve(detail, { points, color: 0xa9a18b, layer: 'garden', pass: 'town', owner: ground });
        }
    }

    const parked: FleetCar[] = [];
    for (const { centre, angle, parcel, cars, curbs } of layout.town?.parking ?? []) {
        const at = (u: number) => ({ x: centre.x + Math.cos(angle) * u, y: centre.y + Math.sin(angle) * u });
        const paint = Array.from({ length: 7 }, (_, k) => quad(at(-7.5 + k * 2.5), angle, .05, 2.5));
        const parking = flat(parcel.points, 0x737b7c, 'parking', paint);
        if (!parking) continue;
        for (const curb of curbs) box(curb, angle, curb.width, curb.depth, parking.z, .10, dark);
        for (const car of cars) parked.push({ ...car, z: parking.z, scale: 1, speed: 0 });
    }
    if (parked.length) plan.drawLater(() => {
        const fleet = createFleet(parked, CAR_COLORS);
        fleet.update(parked, 0);
        fleet.group.name = 'Припаркованные машины';
        detail.add(fleet.group);
    });

    // ---------------------------------------------------------------- привокзальная площадь
    const station = layout.objects.find(p => p.type === 'station');
    if (station) {
        const r = station.rotation ?? 0, front = { x: Math.sin(r), y: -Math.cos(r) };
        // Мощёная площадь перед фасадом, к которой подходит подъезд и переход к платформе; скамейки по краям.
        const c = Math.cos(r), s = Math.sin(r);
        // Между двумя участками мощения остаётся место для перехода к платформе.
        let kioskPlaced = false;
        for (const side of [-1, 1]) for (const depth of [12, 9, 6]) {
            const reach = station.radius + depth / 2 + .5, offset = side * 7.75;
            const c0 = { x: station.x + front.x * reach, y: station.y + front.y * reach };
            const square = quad({ x: c0.x + c * offset, y: c0.y + s * offset }, r, 6.25, depth / 2);
            if (!plan.clear(square, station)) continue;
            const plaza = flat(square, 0xb9b3a2, 'court');
            if (!plaza) continue;
            const bench = { x: c0.x + c * side * 11, y: c0.y + s * side * 11 };
            const furniture: YardPlacement[] = [
                { asset: 'Bench', ...bench, angle: r, z: plaza.z },
                { asset: 'Trash', x: bench.x + c * side * 1.3, y: bench.y + s * side * 1.3, angle: r, z: plaza.z }
            ];
            if (!kioskPlaced && depth >= 9) {
                furniture.push({ asset: 'Kiosk', x: c0.x + c * offset, y: c0.y + s * offset, angle: r, z: plaza.z });
                kioskPlaced = true;
            }
            placements.push(...furniture);
            for (const item of furniture) addYardCollider(solids, item);
            break;
        }
    }
    plan.drawLater(() => addYardBatches(models, placements));
    group.add(detail);
    if (placements.length) group.add(models, solids);
}
