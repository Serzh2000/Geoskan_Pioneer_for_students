import * as THREE from 'three';
import { TRAIN_CARS, createTownAsset } from '../obstacles/town-ru.js';
import { openBoxGeometry } from './world-surfaces.js';
import { polygonsNear, quad } from './decal-geometry.js';
import { addPaintedPolygon, type DecalPlan, type Decal } from './decal-plan.js';
import { GROUND_LAYER_Z, type GroundLayer } from '../ground/layers.js';
import { distanceToWater, trainingHeightAt } from './world-plan.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { distanceToPath, insidePolygon, type Point2 } from './geography.js';
import { addYardBatches, addYardCollider, yardBounds, type YardPlacement } from '../obstacles/yard-ru.js';
import type { TrainingLayout } from './layout.js';
import { addOverpasses } from './overpass.js';
import { planLineBreak, powerPylons, powerWirePoint, WIRE_ARMS } from '../../world/incidents.js';
import { contourInLessonReserve } from './lesson-reserve.js';

const PLAYGROUND_LARGE: YardPlacement[] = [
    { asset: 'Swing', x: -3.25, y: -2, angle: 0 }, { asset: 'Slide', x: 0, y: 0, angle: 0 },
    { asset: 'Sandbox', x: 3.35, y: 1.9, angle: 0 }, { asset: 'Carousel', x: 3.35, y: -1.8, angle: 0 },
    { asset: 'HorizontalBar', x: -3.25, y: 2.15, angle: 0 }
];
const PLAYGROUND_SMALL: YardPlacement[] = [
    { asset: 'Swing', x: -1.68, y: -.84, angle: 0 }, { asset: 'Sandbox', x: 1.93, y: -.55, angle: 0 },
    { asset: 'Slide', x: -1.29, y: 1.4, angle: Math.PI / 2 }
];

type ActivityPoint = { kind: 'swing-seat' | 'slide-entry' | 'sandbox'; x: number; y: number; z: number };
const PLAY_POINTS: Partial<Record<YardPlacement['asset'], Array<[ActivityPoint['kind'], number, number, number]>>> = {
    Swing: [['swing-seat', -.77, 0, .565], ['swing-seat', .77, 0, .565]],
    Slide: [['slide-entry', 0, 2.03, 0]],
    Sandbox: [['sandbox', .55, 0, .16]],
    PlaygroundSet: [['slide-entry', -.155, 1.98, .068]]
};

function modelPoint(item: Point2 & { angle: number }, x: number, y: number): Point2 {
    const c = Math.cos(item.angle), s = Math.sin(item.angle);
    return { x: item.x + c * x - s * y, y: item.y + s * x + c * y };
}

function modelFootprint(item: YardPlacement): Point2[] {
    const [x0, y0, , x1, y1] = yardBounds(item.asset);
    return quad(modelPoint(item, (x0 + x1) / 2, (y0 + y1) / 2), item.angle, (x1 - x0) / 2, (y1 - y0) / 2);
}

export function planWorldDetails(group: THREE.Group, layout: TrainingLayout, plan: DecalPlan): void {
    if (!layout.paths.length) return;
    const detail = new THREE.Group(); detail.name = 'Дворы и инфраструктура'; detail.userData.collidable = false;
    const models = new THREE.Group(); models.name = 'Уличные модели'; models.userData.collidable = false;
    const solids = new THREE.Group(); solids.name = 'Коллизии уличных моделей';
    const props: YardPlacement[] = [], footprints: Point2[][] = [];
    const place = (item: YardPlacement, ground?: Decal) => {
        const points = modelFootprint(item), limit = layout.size / 2 - .5;
        if (!plan.clear(points) || points.some(p => Math.abs(p.x) > limit || Math.abs(p.y) > limit)
            || plan.decals.some(d => d !== ground && d.layer !== 'fill' && polygonsNear(points, d.points, .15))
            || footprints.some(other => polygonsNear(points, other, .35))) return false;
        const z = ground?.z ?? trainingHeightAt(layout, item.x, item.y) + GROUND_LAYER_Z.terrain;
        const placed = { ...item, z };
        footprints.push(points); props.push(placed); addYardCollider(solids, placed);
        return true;
    };
    const playground = (centre: Point2, angle: number, ground: Decal, items: YardPlacement[]) => {
        const marker = new THREE.Group(); marker.name = 'Playground';
        marker.position.set(centre.x, centre.y, ground.z); marker.rotation.z = angle;
        // Court-local points can be transformed with the marker's world matrix.
        const activityPoints: ActivityPoint[] = [];
        const frame = { ...centre, angle };
        for (const item of items) {
            const placed = { ...item, ...modelPoint(frame, item.x, item.y), angle: angle + item.angle, z: ground.z };
            props.push(placed); footprints.push(modelFootprint(placed)); addYardCollider(solids, placed);
            for (const [kind, x, y, z] of PLAY_POINTS[item.asset] ?? []) {
                activityPoints.push({ kind, ...modelPoint(item, x, y), z });
            }
        }
        marker.userData.activityPoints = activityPoints;
        models.add(marker);
    };
    const concrete = new THREE.MeshStandardMaterial({ color: 0xb9b5a5, roughness: .95 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x535e62, roughness: .85 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x817456, roughness: .95 });
    const clear = (x:number,y:number,w:number,d:number) => {
        const radius=Math.hypot(w,d)/2;
        return distanceToWater(layout,{x,y})>radius+1
            && !layout.objects.some(p=>p.radius>0&&Math.hypot(p.x-x,p.y-y)<p.radius+radius+.2)
            && !layout.paths.some(p=>distanceToPath({x,y},p.points)<p.width/2+radius+.3);
    };
    const findPlace = (district:TrainingLayout['districts'][number],w:number,d:number) => {
        for (let y=district.y-district.depth/2+d/2+1;y<district.y+district.depth/2-d/2;y+=2)
            for(let x=district.x-district.width/2+w/2+1;x<district.x+district.width/2-w/2;x+=2)
                if (plan.clear(quad({ x, y }, 0, w / 2, d / 2))) {
                    const ground = rect(x, y, w, d, 0x917861, 'court');
                    if (ground) return { x, y, ground };
                }
        return undefined;
    };
    const box = (x: number, y: number, z: number, w: number, d: number, h: number, material: THREE.Material) => {
        if (contourInLessonReserve(quad({ x, y }, 0, w / 2, d / 2))) return;
        plan.drawLater(() => {
            const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), material);
            mesh.position.set(x, y, z + h / 2); detail.add(mesh);
        });
    };
    const rect = (x: number, y: number, width: number, depth: number, color: number, layer: GroundLayer, owner?: Decal) =>
        plan.reserve(detail, { points: quad({ x, y }, 0, width / 2, depth / 2), color, layer, pass: 'world', owner, draped: layer === 'strip' });
    for (const district of layout.districts) {
        const { x, y, width, depth, kind } = district;
        if (kind === 'farmland') {
            for (let i = 0; i < 4; i++) {
                const px = x - width * .36 + i * width * .24, py = y - depth * .22;
                if (distanceToWater(layout, { x:px, y:py }) < width * .13 + 2) continue;
                const field = rect(px,py,width*.20,depth*.48,[0x9c9456,0x7e8c4f,0xaaa27c,0x777b46][i],'field');
                if (field) for (let row = 0; row < 8; row++) rect(px-width*.09+row*width*.025,py,.10,depth*.47,0x62633d,'yard',field);
            }
        } else if (kind === 'neighborhood' && !layout.town) {
            rect(x,y,width,depth,0x92988a,'fill');
            // Sidewalks, a shared playground and courtyard parking.
            for (const side of [-1, 1]) plan.planStrip(() => {
                const cy = y + side * 3.2, points = quad({ x, y: cy }, 0, width / 2, .55);
                if (plan.clear(points)) rect(x, cy, width, 1.1, 0xbfbcae, 'strip');
            });
            const roomy = findPlace(district, 11, 8);
            const court = roomy ?? findPlace(district, 7, 4);
            if (court) playground(court, 0, court.ground, roomy ? PLAYGROUND_LARGE : PLAYGROUND_SMALL);
        } else if (kind === 'industry') {
            rect(x,y,width,depth,0x939489,'fill');
            for (let i=0;i<4;i++) {
                const cx=x+width*.28, cy=y-depth*.35+i*2;
                if(!clear(cx,cy,5,1.5)) continue;
                box(cx,cy,.025,5,1.5,1.7,i%2?dark:wood);
            }
        } else if (kind === 'park') {
            for (let i=0;i<4;i++) {
                const bx=x-width*.32+i*width*.21, by=y-4;
                if (place({ asset: 'Bench', x: bx, y: by, angle: 0 })) place({ asset: 'Trash', x: bx + 1.55, y: by, angle: 0 });
            }
        }
    }
    for (const court of layout.town?.parcels.filter(p => p.kind === 'court') ?? []) {
        const ground = plan.reserve(detail, { points: court.points, color: 0x917861, layer: 'court', pass: 'world' });
        if (!ground) continue;
        const [a, b, c] = court.points, angle = Math.atan2(b.y - a.y, b.x - a.x);
        const centre = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 }, frame = { ...centre, angle };
        const width = Math.hypot(b.x - a.x, b.y - a.y), depth = Math.hypot(c.x - b.x, c.y - b.y);
        if (width > 10 && depth > 7.5) playground(centre, angle, ground, PLAYGROUND_LARGE);
        else if (width >= 7 && depth >= 4) playground(centre, angle, ground, PLAYGROUND_SMALL);
        else if (width > 4 && depth > 4) playground(centre, angle, ground, [{ asset: 'PlaygroundSet', x: 0, y: 0, angle: 0 }]);
        const transformer: YardPlacement = { asset: 'Transformer', ...modelPoint(frame, 0, depth / 2 - 1.05), angle };
        if (modelFootprint(transformer).every(p => insidePolygon(p, court.points))) place(transformer, ground);
    }
    const kioskDistricts = new Set<string | undefined>();
    for (const prop of layout.objects) {
        if (prop.type !== 'bus-stop' && prop.type !== 'bench') continue;
        const angle = prop.rotation ?? 0, frame = { x: prop.x, y: prop.y, angle };
        const offsets = prop.type === 'bus-stop' ? [-2.8, 3.1, -3.5] : [-1.8, 1.8, -2.4];
        offsets.some(x => place({ asset: 'Trash', ...modelPoint(frame, x * prop.scale, .25), angle }));
        if (prop.type === 'bus-stop' && !kioskDistricts.has(prop.districtId)) {
            if ([-5, 5, -6.5, 6.5].some(x => place({ asset: 'Kiosk', ...modelPoint(frame, x * prop.scale, .45), angle }))) kioskDistricts.add(prop.districtId);
        }
    }
    for (const district of layout.districts) {
        if (!['neighborhood', 'center', 'suburb', 'village', 'industry'].includes(district.kind)) continue;
        const { x, y, width, depth } = district;
        const count = width * depth >= 1400 && (layout.seed + Math.round(x + y)) % 3 === 0 ? 2 : 1;
        let placed = 0;
        // Prefer the sides of the courtyard and leave the central approach clear.
        for (const side of [-1, 1]) for (let dy = -depth / 2 + 1.4; dy <= depth / 2 - 1.4 && placed < count; dy += 2.5) {
            if (width >= 3 && place({ asset: 'Transformer', x: x + side * (width / 2 - 1.5), y: y + dy, angle: side < 0 ? Math.PI : 0 })) placed++;
        }
    }
    // Участки частных домов (забор, огород, сарай) рисует town-details.ts по yards.ts.
    plan.drawLater(() => addOverpasses(detail, layout));
    plan.drawLater(() => {
    for (const bridge of layout.bridges.filter(b => b.kind !== 'overpass')) {
        const deck = new THREE.Group(); deck.name = 'Речной мост'; deck.position.set(bridge.x,bridge.y,0); deck.rotation.z=bridge.rotation;
        const place = (y:number,z:number,w:number,d:number,h:number) => {
            const mesh = new THREE.Mesh(new THREE.BoxGeometry(w,d,h),concrete);
            mesh.position.set(0,y,z+h/2); deck.add(mesh);
        };
        place(0,.42,bridge.length,bridge.width,.20);
        for (const side of [-1,1]) place(side*bridge.width/2,.62,bridge.length,.12,.64);
        for (const x of [-bridge.length/2+.6,bridge.length/2-.6]) {
            const pier = new THREE.Mesh(new THREE.BoxGeometry(.6,bridge.width,.45),dark);
            pier.position.set(x,0,.23); deck.add(pier);
        }
        detail.add(deck);
    }
    });
    const station = layout.objects.find(p=>p.type==='station');
    if (station) {
        // Платформа между вокзалом и путями, состав на станционном пути; при отражённой карте (layout.flip) дорога на юге.
        const sy=layout.flip ?? 1, railY=layout.paths.find(p=>p.id==='rail-main')?.points[0].y ?? sy*layout.size*.39;
        const sidingY=layout.paths.find(p=>p.id==='rail-siding')?.points[1].y ?? railY+sy*layout.size*.04;
        const y=railY-sy*layout.size*.025, x=station.x;
        plan.drawLater(() => {
            // The top is the painted surface below, so the concrete box contributes only sides and bottom.
            const platform = new THREE.Mesh(openBoxGeometry(28, 2.6, .09, ['+z']), concrete);
            platform.position.set(x, y, .045); detail.add(platform);
            addPaintedPolygon(detail, quad({ x, y }, 0, 14, 1.3), 0xb9b5a5, 'court', .09, [quad({ x, y: y - 1.1 }, 0, 13.5, .035)]);
        });
        for (const dx of [-7,-2,3,8]) box(x+dx,y,.09,.12,.12,2.3,dark);
        box(x+.5,y,2.35,18,2.9,.13,dark);
        // A stationary consist makes the siding's role readable; no invisible route AI.
        // A real-scale electric train on the straight of the siding (.17–.37 of the map): cab, motor car, cab; two cars on a small map.
        const cars = layout.size*.2 >= 66 ? ['head','car','tail'] as const : ['head','tail'] as const, m=layout.mirror ?? 1;
        plan.drawLater(() => {
        let along=layout.size*.17+1.5;
        for (const kind of cars) {
            const { length } = kind==='car' ? TRAIN_CARS.EmuCar : TRAIN_CARS.EmuHead;
            const train = kind==='car' ? createTownAsset('EmuCar') : createTownAsset('EmuHead');
            // The cabs look out at both ends of the consist, whichever way the map is mirrored.
            if ((kind==='head') === (m>0)) train.rotation.z=Math.PI;
            train.position.set(m*(along+length/2),sidingY,.19);
            detail.add(train); along+=length+.45;
        }
        });
    }
    plan.drawLater(() => {
        addStreetLamps(props, solids, layout, (x, y, w, d) => clear(x, y, w, d)
            && !footprints.some(other => polygonsNear(quad({ x, y }, 0, w / 2, d / 2), other, .1)));
        addYardBatches(models, props);
        addPowerWires(detail, layout);
    });
    group.add(detail, models, solids);
}

/** Lamps line the avenue and the town streets; they are decor, so they never block the lesson corridor. */
/** Lamps in the whole map: merged by material with the rest of the detail layer, so they cost vertices, not draw calls. */
const LAMP_LIMIT = 140;
function addStreetLamps(props: YardPlacement[], solids: THREE.Group, layout: TrainingLayout, clear: (x: number, y: number, w: number, d: number) => boolean): void {
    let count = 0;
    for (const route of layout.paths.filter(p => p.kind === 'road' && p.id !== 'station-road')) {
        for (let i = 1; i < route.points.length && count < LAMP_LIMIT; i++) {
            const a = route.points[i - 1], b = route.points[i], length = Math.hypot(b.x - a.x, b.y - a.y);
            if (length < 20) continue;
            const angle = Math.atan2(b.y - a.y, b.x - a.x), spacing = route.id === 'avenue' ? 24 : 18;
            for (let along = spacing / 2; along < length - 4 && count < LAMP_LIMIT; along += spacing) {
                const side = (Math.floor(along / spacing) % 2 ? 1 : -1);
                const x = a.x + Math.cos(angle) * along - Math.sin(angle) * side * (route.width / 2 + 1.1);
                const y = a.y + Math.sin(angle) * along + Math.cos(angle) * side * (route.width / 2 + 1.1);
                if (Math.abs(x) < 9 || !clear(x, y, .5, .5) || Math.abs(x) > layout.size / 2 - 5 || Math.abs(y) > layout.size / 2 - 5) continue;
                // The lamp head points to -Y in the model; turn it over the carriageway.
                const lamp: YardPlacement = { asset: 'StreetLamp', x, y, angle: side > 0 ? angle : angle + Math.PI, z: trainingHeightAt(layout, x, y) };
                if (contourInLessonReserve(modelFootprint(lamp))) continue;
                props.push(lamp); addYardCollider(solids, lamp);
                count++;
            }
        }
    }
}

/**
 * Wire cylinders of one span, six wires with a gentle sag. A broken span keeps both halves attached to their
 * pylons and lets the loose ends fall toward the ground.
 */
function wireSpanGeometries(layout: TrainingLayout, from: TrainingLayout['objects'][number], to: TrainingLayout['objects'][number], broken: boolean): THREE.BufferGeometry[] {
    const geometries: THREE.BufferGeometry[] = [];
    const up = new THREE.Vector3(0, 1, 0), quaternion = new THREE.Quaternion(), matrix = new THREE.Matrix4();
    const addPolyline = (points: THREE.Vector3[]) => {
        for (let i = 1; i < points.length; i++) {
            const direction = points[i].clone().sub(points[i - 1]), length = direction.length();
            if (length < 1e-4) continue;
            quaternion.setFromUnitVectors(up, direction.clone().normalize());
            matrix.compose(points[i - 1].clone().add(points[i]).multiplyScalar(.5), quaternion, new THREE.Vector3(1, length, 1));
            geometries.push(new THREE.CylinderGeometry(.035, .035, 1, 4).applyMatrix4(matrix));
        }
    };
    for (const [z, span] of WIRE_ARMS) for (const side of [-1, 1]) {
        const at = (t: number) => { const p = powerWirePoint(layout, from, to, z, span, side, t, broken); return new THREE.Vector3(p.x, p.y, p.z); };
        if (!broken) { addPolyline(Array.from({ length: 11 }, (_, k) => at(k / 10))); continue; }
        // Left half hangs from `from` to a point at 0.46, right half from `to` back to 0.54; both free ends droop.
        addPolyline(Array.from({ length: 6 }, (_, k) => at(k / 5 * .46)));
        addPolyline(Array.from({ length: 6 }, (_, k) => at(1 - k / 5 * .46)));
    }
    return geometries;
}

/** Mesh for one span of wire; the world runtime swaps the intact and torn-down variants. */
export function createWireSpan(layout: TrainingLayout, from: TrainingLayout['objects'][number], to: TrainingLayout['objects'][number], broken: boolean): THREE.Mesh | null {
    const geometries = wireSpanGeometries(layout, from, to, broken);
    const merged = mergeGeometries(geometries);
    geometries.forEach(geometry => geometry.dispose());
    if (!merged) return null;
    const wires = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ color: 0x2b2f33, roughness: .6, metalness: .4 }));
    wires.name = broken ? 'Оборванные провода ЛЭП' : 'Провода ЛЭП'; wires.castShadow = true;
    wires.userData.collidable = false; wires.userData.label = wires.name;
    return wires;
}

/** Six wires per span with a gentle sag; one merged, non-colliding mesh for the whole line except the span that may tear. */
function addPowerWires(detail: THREE.Group, layout: TrainingLayout): void {
    const pylons = powerPylons(layout);
    if (pylons.length < 2) return;
    const torn = planLineBreak(layout)?.span ?? -1;
    const geometries: THREE.BufferGeometry[] = [];
    for (let i = 1; i < pylons.length; i++) if (i - 1 !== torn) geometries.push(...wireSpanGeometries(layout, pylons[i - 1], pylons[i], false));
    const merged = mergeGeometries(geometries);
    geometries.forEach(geometry => geometry.dispose());
    if (!merged) return;
    const wires = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ color: 0x2b2f33, roughness: .6, metalness: .4 }));
    wires.name = 'Провода ЛЭП'; wires.castShadow = true;
    wires.userData.collidable = false; wires.userData.label = 'Провода ЛЭП';
    detail.add(wires);
}
