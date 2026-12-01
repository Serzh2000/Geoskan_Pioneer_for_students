import * as THREE from 'three';
import { createLandscapeAsset } from '../environment/training/landscape-assets.js';
import type { TrainingLayout } from '../environment/training/layout.js';
import { createPoliceCar } from './car-model.js';
import { findPoliceSite, findStationSite, roadInFront, type StationSite } from './incidents.js';
import { civicFront, propLocalPoint } from './prop-footprints.js';
import { detachTruckWheels } from './road-vehicle.js';
import { findRoute, type RoadGraph, type RoutePoint } from './roads.js';
import type { ResponderKind } from './services.js';

type ParkingBay = {
    kind: ResponderKind;
    home: RoutePoint & { heading: number };
    access: RoutePoint;
    mesh: THREE.Group;
};

// Centres of the metal gates in civic-ru-v1, in model metres (build_civic_ru.py).
const FIRE_BAYS = { fire: 2.52, repair: -3.35, police: 8.42 };
const POLICE_GARAGE = -9.17;
const POLICE_ENTRANCE = 4.68; // centre of entry() and the steps under the canopy
const REAR_GAP = 1;

function parkingBay(kind: ResponderKind, site: StationSite, bayX: number, facadeY: number): ParkingBay {
    const mesh = kind === 'police' ? createPoliceCar() : createLandscapeAsset(kind === 'fire' ? 'FireTruck' : 'RepairTruck');
    const heading = site.rotation - Math.PI / 2;
    if (kind === 'fire') mesh.scale.setScalar(.85);
    // The trucks' origins are slightly ahead of the geometry centre. Use their actual rear
    // bumper so the centre of the bbox is half its length plus the gap from the facade.
    const bounds = new THREE.Box3().setFromObject(mesh, true);
    const home = { ...propLocalPoint(site, bayX, facadeY + (bounds.min.x - REAR_GAP) / site.scale), heading };
    if (kind !== 'police') {
        const wheels = detachTruckWheels(mesh, kind);
        mesh.userData.wheels = wheels;
        mesh.userData.wheelRadius = wheels[0].position.z;
    }

    // Meet the road directly in front of the bay. Starting at the closest graph node may
    // turn the vehicle across the facade or across its neighbour before it clears the bay.
    const fx = Math.cos(heading), fy = Math.sin(heading);
    const distance = roadInFront(home, site.rotation, site.road);
    const access = Number.isFinite(distance) ? { x: home.x + fx * distance, y: home.y + fy * distance } : site.gate;
    return { kind, home, access: { ...access, roadId: site.road.id }, mesh };
}

export function createServiceParking(layout: TrainingLayout) {
    const fireSite = findStationSite(layout), policeSite = findPoliceSite(layout);
    const bays: ParkingBay[] = [];
    if (fireSite) {
        const front = civicFront('fire-station');
        bays.push(parkingBay('fire', fireSite, FIRE_BAYS.fire, front), parkingBay('repair', fireSite, FIRE_BAYS.repair, front));
        if (!policeSite) bays.push(parkingBay('police', fireSite, FIRE_BAYS.police, front));
    }
    const front = civicFront('police-station');
    if (policeSite) bays.push(parkingBay('police', policeSite, POLICE_GARAGE, front));
    const stationDoor = policeSite && propLocalPoint(policeSite, POLICE_ENTRANCE, front - .5 / policeSite.scale);
    return { bays, stationDoor: stationDoor ?? undefined };
}

export function serviceParkingRoute(graph: RoadGraph, bays: readonly ParkingBay[], from: RoutePoint, to: RoutePoint): RoutePoint[] | null {
    const at = (p: RoutePoint) => bays.find(({ home }) => p.x === home.x && p.y === home.y);
    const start = at(from), end = at(to);
    const route = findRoute(graph, start?.access ?? from, end?.access ?? to);
    if (!route) return null;
    if (start) {
        route[0] = { x: start.access.x, y: start.access.y };
        route.unshift(from);
    }
    if (end) route.push(to);
    return route;
}
