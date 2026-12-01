import * as THREE from 'three';
import infraKit from '../public/assets/models/props/infra-ru-v1.mesh.json';
import { createCityBlockMesh, createCityHouseMesh } from '../public/modules/environment/obstacles/buildings/city-blocks.js';
import { boundsOverlap, polygonBounds, polygonsNear } from '../public/modules/environment/training/decal-geometry.js';
import { insidePolygon, type Point2 } from '../public/modules/environment/training/geography.js';
import { createLandscapeAsset, type LandscapeAsset } from '../public/modules/environment/training/landscape-assets.js';
import { generateTrainingLayout, type TrainingLayout, type TrainingProfile, type TrainingProp } from '../public/modules/environment/training/layout.js';
import { createCar } from '../public/modules/world/car-model.js';
import { roadCells, roadGeometry } from '../public/modules/world/junctions.js';
import { droneHull, resetMailbox, sendMessage } from '../public/modules/world/mailbox.js';
import { analyzeRoads, buildRoadGraph } from '../public/modules/world/roads.js';
import { placeRoadVehicle } from '../public/modules/world/road-vehicle.js';
import { createServiceParking, serviceParkingRoute } from '../public/modules/world/service-parking.js';
import { createWorldServices } from '../public/modules/world/services.js';
import { buildWalkNet } from '../public/modules/world/walknet.js';

const civic: Partial<Record<TrainingProp['type'], LandscapeAsset>> = {
    'fire-station': 'FireStation', 'police-station': 'PoliceStation', mall: 'Mall', school: 'School', hospital: 'Hospital',
    warehouse: 'Warehouse', station: 'Station', barn: 'Barn', office: 'Office', restaurant: 'Restaurant', 'gas-station': 'GasStation',
    church: 'Church', hangar: 'Hangar'
};
const cachedBounds = new Map<string, THREE.Box3>();
function bounds(key: string, mesh: () => THREE.Object3D): THREE.Box3 {
    let box = cachedBounds.get(key);
    if (!box) {
        box = new THREE.Box3().setFromObject(mesh(), true);
        cachedBounds.set(key, box);
    }
    return box;
}
function footprint(box: THREE.Box3, origin: Point2, angle: number, scale = 1): Point2[] {
    const c = Math.cos(angle) * scale, s = Math.sin(angle) * scale;
    return [[box.min.x, box.min.y], [box.max.x, box.min.y], [box.max.x, box.max.y], [box.min.x, box.max.y]]
        .map(([x, y]) => ({ x: origin.x + c * x - s * y, y: origin.y + s * x + c * y }));
}
function buildingsOf(layout: TrainingLayout) {
    return layout.objects.flatMap((prop, slot) => {
        const asset = civic[prop.type];
        const block = prop.type === 'building', house = prop.type === 'house';
        if (!asset && !block && !house) return [];
        const seed = (layout.seed + slot) % (block ? 3 : 6);
        const box = asset ? bounds(asset, () => createLandscapeAsset(asset))
            : bounds([prop.type, prop.variant, prop.floors, prop.sections, seed].join(':'), () =>
                block ? createCityBlockMesh({ ...prop, seed }) : createCityHouseMesh({ ...prop, seed }));
        const contour = footprint(box, prop, prop.rotation ?? 0, prop.scale);
        return [{ prop, contour, box: polygonBounds(contour) }];
    });
}

const maps: ReadonlyArray<[TrainingProfile, number]> = [
    ['city', 20261009], ['city', 42], ['urban', 1], ['hills', 777], ['forest', 20261009], ['industrial', 17]
];

it.each(maps)('%s seed %i keeps parked vehicle bboxes clear and allows service departure', (profile, seed) => {
    const layout = generateTrainingLayout({ profile, seed });
    const buildings = buildingsOf(layout);
    const roadPlan = analyzeRoads(layout.paths);
    const geometry = roadGeometry(roadPlan);
    const asphalt = [
        ...geometry.strips.flatMap((strips, i) => strips.flatMap(strip =>
            roadCells(geometry.profiles[i], ...strip.range).map(points => ({ points, id: roadPlan.roads[i].id })))),
        ...geometry.junctions.flatMap((junction, i) => junction.patches.map(points => ({ points, id: `junction ${i}` })))
    ].map(piece => ({ ...piece, box: polygonBounds(piece.points) }));
    const graph = buildRoadGraph(layout.paths);
    const { bays, stationDoor } = createServiceParking(layout);
    expect(bays.map(bay => bay.kind).sort()).toEqual(['fire', 'police', 'repair']);
    const collision = (contour: Point2[]) => {
        const box = polygonBounds(contour);
        return buildings.find(building => boundsOverlap(box, building.box) && polygonsNear(contour, building.contour, .001))?.prop.type;
    };
    // Ignore the outer 20 cm of the bbox at the asphalt edge, including at junctions.
    const carriageway = (box: THREE.Box3, origin: Point2, heading: number) => {
        const contour = footprint(box.clone().expandByScalar(-.2), origin, heading);
        const extent = polygonBounds(contour);
        return asphalt.find(piece => boundsOverlap(extent, piece.box) && polygonsNear(contour, piece.points, .001))?.id;
    };

    for (const { kind, home, mesh } of bays) {
        const box = new THREE.Box3().setFromObject(mesh, true);
        const contour = footprint(box, home, home.heading);
        expect({ kind, building: collision(contour), road: carriageway(box, home, home.heading) })
            .toEqual({ kind, building: undefined, road: undefined });
    }
    if (profile === 'city') expect(layout.town?.parking.some(lot => lot.cars.length > 0)).toBe(true);
    for (const lot of layout.town?.parking ?? []) for (const car of lot.cars) {
        const box = bounds(car.kind, () => createCar(0, car.kind));
        expect({ car: car.id, building: collision(footprint(box, car, car.heading)), road: carriageway(box, car, car.heading) })
            .toEqual({ car: car.id, building: undefined, road: undefined });
    }
    if (stationDoor) expect(buildings.some(building => insidePolygon(stationDoor, building.contour))).toBe(false);

    for (const { kind, home, access, mesh } of bays) {
        resetMailbox();
        const services = createWorldServices({ incidents: [], homes: { [kind]: home }, route: (from, to) => serviceParkingRoute(graph, bays, from, to) });
        try {
            const road = layout.paths.find(path => path.id === access.roadId)!;
            const target = [...road.points].sort((a, b) => Math.hypot(b.x - home.x, b.y - home.y) - Math.hypot(a.x - home.x, a.y - home.y))[0];
            const responder = services.responders[0];
            sendMessage(droneHull('parking-test'), responder.hull, `${kind} ${target.x} ${target.y}`);
            expect(responder.state).toBe('driving');
            const box = new THREE.Box3().setFromObject(mesh, true);
            for (let step = 0; step < 240 && responder.leg < 3; step++) {
                services.update(1 / 60);
                const building = collision(footprint(box, responder, responder.heading));
                if (building) throw new Error(JSON.stringify({ kind, building, step, home, access, leg: responder.leg, route: responder.route.slice(0, 4) }));
            }
            expect(responder.leg).toBeGreaterThanOrEqual(3);
        } finally {
            services.dispose();
        }
    }
}, 30000);

it('uses the transformed gate centres and a one-metre bumper gap on scaled stations', () => {
    const layout = generateTrainingLayout({ profile: 'field', seed: 9 });
    const rotation = .68, scale = .72;
    const world = (x: number, y: number) => new THREE.Vector2(x, y).rotateAround(new THREE.Vector2(), rotation).addScalar(30);
    const fire: TrainingProp = { type: 'fire-station', ...world(0, 0), rotation, scale, radius: 14 * scale };
    const police: TrainingProp = { type: 'police-station', ...world(38, 0), rotation, scale, radius: 15 * scale };
    layout.objects = [fire, police];
    layout.paths = [
        { id: 'front', label: '', kind: 'road', width: 7, points: [world(-50, -23), world(70, -23)] },
        { id: 'behind', label: '', kind: 'road', width: 7, points: [world(-50, 13), world(70, 13)] }
    ];
    const check = (plan: ReturnType<typeof createServiceParking>, gateX: number, kind: 'fire' | 'repair' | 'police', station: TrainingProp, asset: LandscapeAsset) => {
        const { mesh, home, access } = plan.bays.find(bay => bay.kind === kind)!;
        const local = new THREE.Vector2(home.x - station.x, home.y - station.y).rotateAround(new THREE.Vector2(), -rotation);
        const front = bounds(asset, () => createLandscapeAsset(asset)).min.y * scale;
        const truck = new THREE.Box3().setFromObject(mesh, true);
        expect(local.x).toBeCloseTo(gateX * scale, 5);
        expect(front - (local.y - truck.min.x)).toBeCloseTo(1, 5);
        expect(home.heading).toBeCloseTo(rotation - Math.PI / 2, 5);
        expect(access.roadId).toBe('front');
    };
    const plan = createServiceParking(layout);
    check(plan, 2.52, 'fire', fire, 'FireStation');
    check(plan, -3.35, 'repair', fire, 'FireStation');
    check(plan, -9.17, 'police', police, 'PoliceStation');
    const engine = plan.bays.find(bay => bay.kind === 'fire')!.mesh;
    const engineBounds = bounds('FireTruck', () => createLandscapeAsset('FireTruck'));
    const assembled = new THREE.Box3().setFromObject(engine, true);
    const scaled = engineBounds.clone().applyMatrix4(engine.matrix);
    expect(assembled.min.distanceTo(scaled.min)).toBeLessThan(1e-6);
    expect(assembled.max.distanceTo(scaled.max)).toBeLessThan(1e-6);
    const pivots = Object.entries(infraKit.meta.pivots).filter(([, pivot]) => pivot.asset === 'FireTruck');
    const wheels = engine.userData.wheels as THREE.Group[];
    expect(wheels.map(wheel => wheel.name).sort()).toEqual(pivots.map(([name]) => name).sort());
    for (const [name, pivot] of pivots) {
        const wheel = wheels.find(item => item.name === name)!;
        expect(wheel.position.toArray()).toEqual(pivot.position);
        expect(wheel.children).toHaveLength(infraKit.assets.FireTruck.filter(part => part.name === name).length);
    }
    placeRoadVehicle(engine, () => 0, 1, 0, 0);
    expect(wheels.every(wheel => wheel.rotation.y > 0)).toBe(true);
    layout.objects = [fire];
    check(createServiceParking(layout), 8.42, 'police', fire, 'FireStation');
});

it('puts housing entrances and bus stop destinations outside the rendered models', () => {
    const layout = generateTrainingLayout({ profile: 'city', seed: 20261009 });
    const buildings = buildingsOf(layout);
    const net = buildWalkNet(layout);
    const entries = layout.town?.parcels.filter(parcel => parcel.kind === 'approach' && parcel.owner?.type === 'building' && parcel.pathId) ?? [];
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
        const door = layout.paths.find(path => path.id === entry.pathId)!.points[0];
        expect(buildings.some(building => insidePolygon(door, building.contour))).toBe(false);
    }
    const shelter = bounds('BusStop', () => createLandscapeAsset('BusStop'));
    const stops = layout.objects.filter(prop => prop.type === 'bus-stop')
        .map(prop => footprint(shelter, prop, prop.rotation ?? 0, prop.scale));
    const destinations = net.pois.filter(poi => poi.kind === 'stop');
    expect(destinations.length).toBeGreaterThan(0);
    const { carriagewayAt } = roadGeometry(analyzeRoads(layout.paths));
    for (const poi of destinations) {
        expect(stops.some(contour => insidePolygon(poi, contour))).toBe(false);
        expect(carriagewayAt(poi)).toBeUndefined();
    }
}, 30000);
