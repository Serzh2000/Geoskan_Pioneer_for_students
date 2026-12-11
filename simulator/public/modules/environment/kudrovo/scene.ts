import * as THREE from 'three';
import { createStyledLandingPad } from '../obstacles/pads.js';
import { createArucoMarkerMesh } from '../obstacles/markers.js';
import { setCommonMeta } from '../obstacles/utils.js';
import {addHorizon} from './horizon.js';
import {addShopfronts} from './shopfronts.js';
import {parkingFences} from './parking-fences.js';
import {streetProps, type PilotStopApproach} from './street-props.js';
import { addGround } from './surfaces.js';
import { facadeMaterial } from './facade-atlas.js';
import { addEntrances } from './facades.js';
import { addLandmarks } from './landmarks.js';
import { addCourtyards } from './courtyards.js';
import { addTrees } from './trees.js';
import { Batches, vertex, shells } from './shells.js';
import { extent, SpatialGrid, solidMaps, type Rings, type XY, type Solid } from './spatial.js';
import { createStreetPedestrians } from './pedestrians.js';
import { createStreetTraffic } from './traffic.js';
import { attachDistrict, defaultPilotSeed, localPilotSite, pilotFurniture } from './behavior-district.js';
import { createBehaviorPilot } from './behavior-pilot.js';
import type { PilotSite } from './behavior-site.js';
import { pedestrianNetwork } from './footpaths.js';
import { IndexedLandscape } from './tiles.js';
import { START, MAP_TYPE, resolveHeights, type Plan } from './plan.js';

export function relativePlan(p: Plan, start = START): Plan {
    const local = ([x, y]: XY): XY => [x - start[0], y - start[1]];
    const shift = (rings: Rings) => rings.map(ring => ring.map(local));
    return {
        ...p,
        extent: shift(p.extent),
        boundary: shift(p.boundary),
        trees: p.trees.map(local),
        horizon:p.horizon && {polygons:p.horizon.polygons.map(h=>({...h,rings:shift(h.rings)})),roads:p.horizon.roads.map(r=>({...r,line:r.line.map(local)}))},
        shops:p.shops?.map(s=>({...s,point:local(s.point)})),
        places:p.places?.map(p=>({...p,point:local(p.point)})),
        treeRows:p.treeRows && shift(p.treeRows),
        streetItems:p.streetItems?.map(s=>({...s,point:local(s.point)})),
        kerbs:p.kerbs && shift(p.kerbs),
        roadMarks:p.roadMarks?.map(m=>({...m,point:local(m.point)})),
        buildings: p.buildings.map((b) => ({
            ...b,
            rings: shift(b.rings),
            base: b.base && shift(b.base),
            sections: b.sections?.map((s) => ({ ...s, rings: shift(s.rings) })),
            supports: b.supports?.map((s) => ({ ...s, rings: shift(s.rings) }))
        })),
        parts: p.parts.map((b) => ({ ...b, rings: shift(b.rings) })),
        zones: p.zones.map((z) => ({ ...z, rings: shift(z.rings) })),
        roads: p.roads.map((r) => ({
            ...r,
            lines: shift(r.surfaceLines ?? r.lines)
        })),
        water: p.water.map((w) => ({
            ...w,
            rings: w.rings && shift(w.rings),
            lines: w.lines && shift(w.lines)
        }))
    };
}

function bridgeDecks(root: IndexedLandscape, plan: Plan, grid: SpatialGrid<Solid>) {
    const deck = new Batches(),
        top = new THREE.Color('#727579'),
        side = new THREE.Color('#acac9e');
    for (const r of plan.roads.filter((r) => r.bridge || (r.layer ?? 0) > 0))
        for (const line of r.lines) {
            const h = Math.max(1, r.layer ?? 1) * 4.5;
            for (let i = 1; i < line.length; i++) {
                const [x, y] = line[i - 1],
                    [xx, yy] = line[i],
                    dx = xx - x,
                    dy = yy - y,
                    len = Math.hypot(dx, dy);
                if (len < 0.01) continue;
                const nx = ((-dy / len) * r.width) / 2,
                    ny = ((dx / len) * r.width) / 2;
                const ring: XY[] = [
                    [x - nx, y - ny],
                    [xx - nx, yy - ny],
                    [xx + nx, yy + ny],
                    [x + nx, y + ny],
                    [x - nx, y - ny]
                ];
                const b = deck.at((x + xx) / 2, (y + yy) / 2),
                    k = vertex(b, ...ring[0], h, top);
                for (const p of ring.slice(1, 4)) vertex(b, ...p, h, top);
                b.index.push(k, k + 1, k + 2, k, k + 2, k + 3);
                for (let j = 1; j < ring.length; j++) {
                    const v = vertex(b, ...ring[j - 1], h - 0.45, side);
                    vertex(b, ...ring[j], h - 0.45, side);
                    vertex(b, ...ring[j], h, side);
                    vertex(b, ...ring[j - 1], h, side);
                    b.index.push(v, v + 1, v + 2, v, v + 2, v + 3);
                }
                grid.add({ rings: [ring], bottom: h - 0.45, top: h }, extent([ring]));
            }
        }
    deck.finish(root, new THREE.MeshLambertMaterial({ vertexColors: true }), true);
}

function installCityTraffic(root: IndexedLandscape, plan: Plan, grid: SpatialGrid<Solid>, district?: PilotSite) {
    // One controller owns each mapped route. Keep the full carriageway geometry
    // in the pedestrian exclusion grid, including the controlled crossing.
    const paths = new Set(district?.routes.map(route => route.id.split('/')[0]));
    const roads = district ? plan.roads.filter(road => !paths.has(road.id)) : plan.roads;
    const { households, pavements } = pedestrianNetwork({ ...plan, roads }, grid);
    root.userData.pedestrianPaths = { park: households.filter(w => w.park).length, total: households.length,
        pavements: pavements.length, metres: Math.round(pavements.reduce((sum, p) => sum + p.length, 0)) };
    const walkers = createStreetPedestrians(root, households, undefined, pavements);
    root.addStreetPavements = walkers.addPavements;
    const traffic = createStreetTraffic(root, district ? roads.filter(road =>
        !district.vehicle.ways?.includes(road.id)) : roads);
    root.stepStreetActors = (time, dt, dronePositions) => {
        walkers.advance(time);
        traffic.step(dt, dronePositions);
    };
    root.streetSolidsNear = (time, x, y, range, output) => {
        walkers.solidsNear(time, x, y, range, output);
        traffic.solidsNear(x, y, range, output);
    };
    root.updateStreetWalkers = (time, eye, tier) => {
        walkers.render(time, eye, tier);
        traffic.render(eye, tier);
    };
    if (district) attachDistrict(root, district, createBehaviorPilot(district, { seed: defaultPilotSeed }));
}

type CityOptions = {start?: XY; label?: string; type?: string; teachingMarkers?: boolean;
    district?: PilotSite;
    streetActors?: (root: IndexedLandscape, plan: Plan) => void; activeSignal?: XY; seatApproach?: XY[]; activeStop?: PilotStopApproach};

export function createIndexedCity(source: Plan, { start = START, label = 'Кудрово', type = MAP_TYPE, teachingMarkers = true, streetActors, activeSignal, seatApproach, activeStop, district }: CityOptions = {}) {
    const plan = relativePlan(source, start),
        bounds = extent(plan.extent);
    const root = setCommonMeta(new IndexedLandscape(), label, {
        presetName: type,
        mapVersion: plan.snapshot,
        worldBounds: bounds,
        collidableRadius: Math.max(...bounds.map(Math.abs)) * 1.5
    });
    const grid = new SpatialGrid<Solid>(64),
        houses = resolveHeights(plan.buildings);
    const parts = new Map(plan.parts.map((b) => [b.id, b]));
    const sections = houses.flatMap((house) => {
        const base = house.base ?? house.rings;
        const bottom =
            house.minHeight ?? (['roof', 'shelter'].includes(house.kind) ? Math.max(0, house.top - 0.4) : 0);
        const result = base.length ? [{ ...house, rings: base, bottom }] : [];
        for (const section of house.sections ?? []) {
            const part = parts.get(section.part);
            if (!part) continue;
            const top = part.height ?? (part.levels ?? 1) * 3;
            result.push({
                ...house,
                id: part.id,
                parentId: house.id,
                levels: part.levels,
                rings: section.rings,
                bounds: extent(section.rings),
                top,
                bottom: Math.min(part.minHeight ?? 0, top - 0.1),
                roofShape: part.roofShape,
                roofHeight: part.roofHeight
            });
        }
        for (const support of house.supports ?? []) {
            result.push({
                ...house,
                ...support,
                parentId: house.id,
                levels: null,
                bounds: extent(support.rings),
                roofShape: undefined,
                roofHeight: undefined
            });
        }
        return result;
    });
    for (const house of sections) {
        grid.add(house, house.bounds);
        if (house.roofShape === 'onion') {
            for (const ring of house.rings) {
                const [a, b, c, d] = extent([ring]),
                    rx = (c - a) / 2,
                    ry = (d - b) / 2;
                const rise = house.roofHeight ?? Math.min(rx, ry) * 1.4;
                const profile = [
                    [0.78, 0],
                    [1, 0.22],
                    [0.93, 0.46],
                    [0.56, 0.7],
                    [0.18, 0.9],
                    [0.02, 1]
                ];
                for (let i = 1; i < profile.length; i++) {
                    const radius = Math.max(profile[i][0], profile[i - 1][0]);
                    const outline: XY[] = Array.from({ length: 16 }, (_, j) => [
                        (a + c) / 2 + rx * radius * Math.cos((j * Math.PI) / 8),
                        (b + d) / 2 + ry * radius * Math.sin((j * Math.PI) / 8)
                    ]);
                    outline.push(outline[0]);
                    grid.add(
                        {
                            rings: [outline],
                            bottom: house.top + profile[i - 1][1] * rise,
                            top: house.top + profile[i][1] * rise
                        },
                        extent([outline])
                    );
                }
            }
        }
    }
    solidMaps.set(root, grid);
    addGround(root, plan, bounds, type === MAP_TYPE);
    root.userData.horizonCalls=addHorizon(root,plan.horizon,bounds);
    const partTops = houses.map((house) => {
        const known = (house.sections ?? [])
            .map((s) => parts.get(s.part))
            .map((part) => part?.height ?? (part?.levels ?? 0) * 3);
        return {
            ...house,
            top: Math.max(house.base?.length === 0 ? 0 : house.top, ...known)
        };
    });
    const styles = plan.facadeStyles ?? [];
    shells(root, sections, facadeMaterial(styles, true), partTops, styles, grid);
    root.userData.sectionCount = sections.length;
    root.userData.housingEntrances = addEntrances(root, houses, plan.shops ?? [], sections, grid,
        new Set(styles.filter(style => style.family === 'home').map(style => style.id)));
    root.userData.vegetation=addTrees(root,plan,grid);
    root.userData.courtyards = addCourtyards(root, plan, grid);
    const palette = new Map(styles.map((s) => [s.id, s]));
    const landmarkStyles = new Map(
        houses.flatMap((b) => {
            const style = palette.get(b.style ?? '');
            return style ? [[b.id, style] as const] : [];
        })
    );
    root.userData.streetFurniture=streetProps(root,plan,grid,activeSignal,seatApproach,activeStop);
    root.userData.fences=parkingFences(root,plan,grid);
    addShopfronts(root,plan.shops??[]);
    if (type === MAP_TYPE) addLandmarks(root, landmarkStyles, plan.snapshot);
    bridgeDecks(root, plan, grid);
    if (streetActors) streetActors(root, plan);
    else installCityTraffic(root, plan, grid, district);
    const pad = createStyledLandingPad('S', '#2563eb');
    pad.position.z = 0.025;
    pad.userData.draggable = false;
    root.addSurface(pad, [-2, -2, 2, 2]);
    const checkpoints = (teachingMarkers ? [0, 1, 2, 3] : []).map((i) => ({
        x: 0,
        y: 8 + (i * 34) / 3,
        z: 3,
        markerId: 10 + i
    }));
    for (const p of checkpoints) {
        const marker = createArucoMarkerMesh(String(p.markerId), 'DICT_6X6_250');
        marker.scale.setScalar(1.6);
        marker.position.set(p.x, p.y, 0.025);
        marker.userData.draggable = false;
        root.addSurface(marker, [p.x - 2, p.y - 2, p.x + 2, p.y + 2]);
    }
    root.userData.checkpoints = checkpoints;
    root.userData.heightSources = houses.reduce<Record<string, number>>((s, h) => {
        s[h.source] = (s[h.source] ?? 0) + 1;
        return s;
    }, {});
    return root;
}

export function createKudrovo(source: Plan) {
    if (!source.roads.some(road => road.id === 'w353253321')) return createIndexedCity(source);
    const district = localPilotSite(source);
    return createIndexedCity(source, { ...pilotFurniture(district), district });
}
