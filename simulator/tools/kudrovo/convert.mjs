import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { trimRoadSurfaces } from './roads.mjs';
import { assignSections } from './sections.mjs';
import { residentialEntranceCounts } from './entrances.mjs';
import { assignFacades } from './facades/assign.mjs';
import {horizon} from './horizon.mjs';
import { applyPublicPlaces } from './shopfronts.mjs';
import {streetItems} from './street-items.mjs';
import { pavement } from './pavement.mjs';
import { preview } from './preview.mjs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { bufferedBoundary, clip, inside, metres, origin, project, surface } from './geometry.mjs';

const footways = new Set(['footway', 'path', 'steps', 'pedestrian', 'bridleway', 'cycleway']);
const publicStreets = new Set(['secondary','tertiary','unclassified','residential','living_street']);
const motorAccess = new Set([undefined,'yes','permissive','designated']);
const twoWay = new Set([undefined,'no','0','false']);
const restrictedFoot = new Set(['private','no','permit','customers','destination']);
const vehicleBarriers = new Set(['bollard','block','gate','lift_gate','swing_gate','chain','cycle_barrier','jersey_barrier','bus_trap']);
export function permitsTwoWayCars(tags) {
    const access = tags.motorcar ?? tags.motor_vehicle ?? tags.vehicle ?? tags.access;
    return publicStreets.has(tags.highway) && motorAccess.has(access) && twoWay.has(tags.oneway) &&
        tags.junction !== 'roundabout' && tags.junction !== 'circular' && !tags.service && tags.indoor !== 'yes' &&
        !Object.keys(tags).some(k => k.startsWith('oneway:') || k.endsWith(':conditional') || /^(motorcar|motor_vehicle|vehicle|access):(lanes|forward|backward)/.test(k));
}
export const noFootTraffic = (tags) => tags.indoor === 'yes' || restrictedFoot.has(tags.foot ?? tags.access);
const widths = {
    motorway: 15,
    trunk: 15,
    primary: 10,
    secondary: 8,
    tertiary: 7,
    residential: 7,
    service: 4.5,
    track: 3,
    living_street: 4.5,
    cycleway: 2.5,
    steps: 1.5
};
function quantity(value) {
    const match = /^(\d+(?:[.,]\d+)?)\s*(?:m|м)?$/u.exec(value ?? '');
    const number = match && Number(match[1].replace(',', '.'));
    return number > 0 ? number : null;
}
const kindOfZone = (t) =>
    t.leisure ||
    t.landuse ||
    (['wood', 'grassland', 'scrub', 'heath', 'wetland'].includes(t.natural) ? t.natural : null) ||
    (['parking', 'school', 'kindergarten'].includes(t.amenity) ? t.amenity : null);
const isWater = (t) => t.natural === 'water' || t.waterway === 'riverbank' || t.landuse === 'reservoir';
const idOf = (e) => e.type[0] + e.id;

export function convert(raw) {
    if (raw.remark) throw new Error(raw.remark);
    const boundary = raw.elements.find((e) => e.type === 'relation' && e.id === 2571986);
    if (!boundary || boundary.tags.name !== 'Кудрово') throw new Error('Missing Kudrovo boundary');
    const city = surface(boundary);
    if (city.length !== 1) throw new Error('Review changed town boundary');
    const mask = bufferedBoundary(city, 250);
    const plan = {
        version: 1,
        snapshot: raw.osm3s.timestamp_osm_base,
        relation: boundary.id,
        origin,
        buffer: 250,
        boundary: city.map((p) => metres(p, true)),
        extent: mask.map((p) => metres(p, true)),
        buildings: [],
        parts: [],
        roads: [],
        water: [],
        zones: [],
        trees: [],
        treeRows: [],
        streets: []
    };
    const names = new Map();
    function streetIndex(name) {
        if (!name) return undefined;
        if (!names.has(name)) {
            names.set(name, names.size);
            plan.streets.push(name);
        }
        return names.get(name);
    }
    const entrances = new Map(
        raw.elements
            .filter((e) => e.type === 'node' && e.tags?.entrance && e.tags.entrance !== 'no')
            .map((e) => [e.id, e.tags.entrance])
    );
    const entrancesByBuilding = new Map();
    const vehicleBlocks = new Set(raw.elements.filter(e => e.type === 'node' && vehicleBarriers.has(e.tags?.barrier)).map(e => e.id));
    const outlines = new Map(raw.elements.filter((e) => e.type === 'way').map((e) => [e.id, e]));
    // Suppress duplicate outlines only for members of a relation carrying the same feature.
    const parents = new Set();
    for (const e of raw.elements.filter((e) => e.type === 'relation' && e.tags?.type === 'multipolygon')) {
        for (const m of e.members.filter((m) => m.type === 'way' && m.role !== 'inner')) {
            for (const key of ['building', 'building:part', 'landuse', 'natural', 'leisure', 'amenity']) {
                if (e.tags[key]) parents.add(m.ref + '/' + key);
            }
        }
    }
    for (const e of raw.elements) {
        const t = { ...e.tags },
            id = idOf(e);
        if (e.type === 'node') {
            if (t.natural === 'tree' && inside(project(e), mask)) plan.trees.push(metres([project(e)])[0]);
            continue;
        }
        if (e.type === 'relation' && t.type !== 'multipolygon') continue;
        if (e.type === 'way') {
            for (const key of Object.keys(t)) if (parents.has(e.id + '/' + key)) delete t[key];
        }
        const isLine = e.type === 'way' && (t.highway || (t.waterway && !isWater(t)) || t.natural === 'tree_row');
        if (isLine && t.area !== 'yes' && e.geometry?.length >= 2) {
            const source = e.geometry.map(project);
            const sections = clip([source], mask, false)
                .map((p) => metres(p))
                .filter((p) => p.length > 1);
            if (sections.length && t.highway && !['proposed', 'construction', 'platform'].includes(t.highway)) {
                const lanes = quantity(t.lanes);
                const width =
                    quantity(t.width) ??
                    (lanes ? lanes * 3.25 : (widths[t.highway] ?? (footways.has(t.highway) ? 2 : 6)));
                plan.roads.push({
                    id,
                    kind: t.highway,
                    path: footways.has(t.highway),
                    carTraffic: permitsTwoWayCars(t) && !e.nodes?.some(n => vehicleBlocks.has(n)) || undefined,
                    noFootTraffic: noFootTraffic(t) || undefined,
                    width,
                    surface: t.surface,
                    crossing: t.footway==='crossing' || undefined,
                    lines: sections,
                    lanes: lanes ?? undefined,
                    street: streetIndex(t.name),
                    covered:
                        (t.covered && t.covered !== 'no') || (t.tunnel && t.tunnel !== 'no') ? true : undefined,
                    bridge: t.bridge && t.bridge !== 'no' ? true : undefined,
                    layer: Number(t.layer) || undefined
                });
            } else if (sections.length && t.natural==='tree_row'){
                plan.treeRows.push(...sections);
            } else if (sections.length && t.waterway) {
                plan.water.push({
                    id,
                    kind: t.waterway,
                    name: t.name,
                    width: quantity(t.width) ?? (t.waterway === 'river' ? 12 : 2),
                    lines: sections
                });
            }
        }
        const zone = kindOfZone(t);
        if (!(t.building || t['building:part'] || zone || isWater(t))) continue;
        const rings = clip(surface(e), mask, true).map((p) => metres(p, true));
        if (!rings.length) continue;
        if (t.building || t['building:part']) {
            const memberNodes = e.nodes ?? e.members?.flatMap((m) => outlines.get(m.ref)?.nodes ?? []) ?? [];
            const marked = new Set(memberNodes.filter((n) => entrances.has(n)));
            if (t.building && marked.size) entrancesByBuilding.set(id, marked);
            const record = {
                id,
                rings,
                kind: t.building || t['building:part'],
                name: t.name,
                levels: quantity(t['building:levels']),
                height: quantity(t.height),
                entrances: marked.size || undefined,
                minHeight:
                    quantity(t.min_height) ??
                    (quantity(t['building:min_level']) ? 3 * quantity(t['building:min_level']) : undefined),
                roofShape: t['roof:shape'],
                roofHeight: quantity(t['roof:height'])
            };
            (t.building ? plan.buildings : plan.parts).push(record);
        }
        if (isWater(t)) plan.water.push({ id, kind: t.water || 'water', name: t.name, rings });
        else if (zone) plan.zones.push({ id, kind: zone, name: t.name, surface:t.surface, fence:t.barrier==='fence' && ['parking','commercial'].includes(zone) || undefined, rings });
    }
    assignSections(plan);
    trimRoadSurfaces(plan);
    assignFacades(plan, raw);
    plan.residentialEntranceSummary = residentialEntranceCounts(plan, entrancesByBuilding, entrances);
    pavement(plan,raw,mask);
    plan.streetItems=streetItems(raw,mask);
    applyPublicPlaces(plan,raw,mask);
    plan.horizon=horizon(raw,city,mask);
    return plan;
}

// A dev server may serve the existing map while a new one is being generated.
async function writeAsset(dir, name, data) {
    const staged = new URL('.' + name + '.' + randomUUID() + '.tmp', dir);
    try {
        await writeFile(staged, data);
        await rename(staged, new URL(name, dir));
    } finally {
        await rm(staged, { force: true });
    }
}

export async function build() {
    const rawDir = new URL('./raw/', import.meta.url);
    const latest = (await readdir(rawDir))
        .filter((n) => /^kudrovo-osm-\d{4}-\d\d-\d\d\.json$/.test(n))
        .sort()
        .at(-1);
    if (!latest) throw new Error('No dated OSM snapshot in tools/kudrovo/raw');
    const plan = convert(JSON.parse(await readFile(new URL(latest, rawDir), 'utf8')));
    const dir = new URL('../../public/assets/maps/kudrovo/', import.meta.url);
    const json = JSON.stringify(plan);
    await mkdir(dir, { recursive: true });
    const gz = gzipSync(json, { level: 9 });
    await writeAsset(dir, 'kudrovo-plan.json', json);
    await writeAsset(dir, 'preview.svg', preview(plan));
    await writeAsset(dir, 'kudrovo-plan.json.gz', gz);
    console.log(
        plan.snapshot,
        'buildings',
        plan.buildings.length,
        'roads',
        plan.roads.length,
        'zones',
        plan.zones.length,
        'water',
        plan.water.length,
        'bytes',
        Buffer.byteLength(json),
        'gzip',
        gz.length
    );
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await build();
