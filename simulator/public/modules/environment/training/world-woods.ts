import { distanceToPath, insidePolygon, pointAtLength, polylineLength } from './geography.js';
import type { Ctx } from './world-context.js';
import { plotDepth } from './yards.js';
import type { Settlement } from './world-env.js';
import { terrainDesignHeight, type Landform } from './world-plan.js';
import { BLOCK_SPECS, HOUSE_SPECS } from '../obstacles/buildings/city-specs.js';
import { TRAINING_TREE_BOUNDS, trainingTreeStretch } from '../obstacles/trees-ru.js';
import { distanceToRect, footprintRect } from './settlement-policy.js';
import { inLessonReserve } from './lesson-reserve.js';
import type { TrainingProp } from './layout.js';

/*
 * Trees and small things between the buildings: park and street trees, gardens, woods of the seed's own shapes, rocks on the
 * hills, a water tower and greenhouses in a village. Planted last, within a budget, into whatever room the roads and houses left.
 */
const TREE_HEIGHT_BOOST = 1.9;
const hash = (x: number, y: number) => { const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return n - Math.floor(n); };

export function plantWorld(ctx: Ctx, settlements: Settlement[], hills: Landform[]): void {
    const { layout, size, half, random } = ctx, profile = layout.profile, f = size / 600;
    const forest = profile === 'forest', budget = forest ? 1900 : profile === 'city' ? 950 : profile === 'hills' ? 800 : 850;
    const cut = Math.round(budget * (.6 + .8 * ctx.density) / 1.04 * Math.min(1.1, (size / 600) ** 2 + .05));
    let planted = 0;
    // Просека под линией электропередачи: ни дерева ближе 9 м к линии опор (там ходит ремонтная бригада и висят провода).
    const pylons = layout.objects.filter(o => o.type === 'power-pylon');
    const lx0 = Math.min(...pylons.map(p => p.x)) - 9, lx1 = Math.max(...pylons.map(p => p.x)) + 9, ly0 = Math.min(...pylons.map(p => p.y)) - 9, ly1 = Math.max(...pylons.map(p => p.y)) + 9;
    const underLine = (x: number, y: number) => pylons.length > 1 && x > lx0 && x < lx1 && y > ly0 && y < ly1 && distanceToPath({ x, y }, pylons) < 9;
    const facades = layout.objects.flatMap(o => {
        const block = footprintRect(o), house = o.type === 'house' ? HOUSE_SPECS[o.variant ?? 0] : undefined;
        if (!block && !house) return [];
        const angle = o.rotation ?? 0;
        const rect = block ?? { x: o.x, y: o.y, hw: house!.width / 2 + .4, hd: house!.depth / 2 + .7, c: Math.cos(angle), s: Math.sin(angle) };
        const spec = BLOCK_SPECS[o.variant ?? 0], base = terrainDesignHeight(layout, o.x, o.y);
        const height = house ? house.floors * 3 + 1.5 : (o.floors ?? spec.minFloors) * spec.floorHeight + 2;
        return [{ rect, base, top: base + height, radius: Math.hypot(rect.hw, rect.hd) }];
    });
    const accept = (plant: TrainingProp, gap: number) => {
        const bounds = TRAINING_TREE_BOUNDS[plant.variant!], reach = Math.max(bounds.crown, bounds.trunk) * plant.scale;
        if (inLessonReserve(plant.x - reach, plant.x + reach)) return false;
        const stretch = plant.scale * trainingTreeStretch(plant.x, plant.y);
        let base: number | undefined;
        for (const facade of facades) {
            const limit = facade.radius + reach;
            if (plant.x < facade.rect.x - limit || plant.x > facade.rect.x + limit
                || plant.y < facade.rect.y - limit || plant.y > facade.rect.y + limit) continue;
            if (distanceToRect(facade.rect, plant) >= reach) continue;
            base ??= terrainDesignHeight(layout, plant.x, plant.y);
            if (base + bounds.low * stretch < facade.top && base + bounds.high * stretch > facade.base) return false;
        }
        return ctx.add(plant, gap);
    };
    const tree = (x: number, y: number, deciduous: boolean, gap = .6): boolean => {
        if (underLine(x, y)) return false;
        const base = 1.5 + random() * 1.8, scale = base * TREE_HEIGHT_BOOST;   // model is ~2 m at scale 1: real town trees are 8-15 m
        // Species from the position, not from the random stream: the rest of the layout stays the same for a seed.
        const h = hash(x, y), variant = deciduous ? (h < .6 ? 1 : h < .8 ? 2 : 5) : (h < .72 ? 0 : 3);
        // The crown spacing stays what it was (a little looser): crowns may overlap a bit, trunks must not.
        if (!accept({ type: 'tree', x, y, scale: variant === 2 ? scale * .85 : scale, radius: (variant === 2 ? .45 : .65) * base * 1.25, variant }, gap)) return false;
        planted++; return true;
    };
    // Shrubs are not counted in the tree budget and never push a tree out: they take what is left beside the houses and the verges.
    const shrub = (x: number, y: number, h: number): void => {
        const scale = 1.3 + h * 1.1;
        accept({ type: 'tree', x, y, scale, radius: .4 * scale, variant: 4 }, .3);
    };
    // Parks and squares: trees between the paths.
    for (const d of layout.districts.filter(q => q.kind === 'park')) {
        const n = Math.round(d.width * d.depth / 150);
        for (let i = 0; i < n; i++) tree(d.x + (random() - .5) * d.width, d.y + (random() - .5) * d.depth, random() < .75, 1.2);
    }
    // Street trees in towns, on the verge beside the pavement.
    for (const s of settlements) {
        for (const id of s.roads) {
            const road = layout.paths.find(p => p.id === id);
            if (!road || road.hierarchy === 'lane') continue;
            const walks = s.sidewalks.has(id), total = polylineLength(road.points), [s0, s1] = id === s.main && s.range ? s.range : [0, total];
            for (let pos = s0 + 6; pos < s1 - 4; pos += ctx.range(13, 20)) for (const side of [1, -1]) {
                if (random() < .5) continue;
                const { p, tangent } = pointAtLength(road.points, pos), off = road.width / 2 + (walks ? 2.4 : 0) + .6 + 1.1;
                tree(p.x - tangent.y * side * off, p.y + tangent.x * side * off, true, .5);
            }
        }
    }
    // Gardens: a tree for about every other house, at the back fence of its plot (yards.ts: the plot runs 16-26 m behind the house).
    for (const house of layout.objects.filter(p => p.type === 'house' && random() < .35)) {
        const back = { x: -Math.sin(house.rotation ?? 0), y: Math.cos(house.rotation ?? 0) }, side = random() < .5 ? 1 : -1, d = (house.plotDepth ?? plotDepth(house)) + 2.4;
        tree(house.x + back.x * d + back.y * side * 3 * 1.2, house.y + back.y * d - back.x * side * 3 * 1.2, random() < .6, .4);
    }
    // Hedges and shrubs: by the front of most houses, and along the verge of a town street.
    for (const house of layout.objects.filter(p => p.type === 'house')) {
        const h = hash(house.x, house.y), front = { x: Math.sin(house.rotation ?? 0), y: -Math.cos(house.rotation ?? 0) }, side = { x: -front.y, y: front.x };
        if (h < .7) for (const k of [-1, 1]) shrub(house.x + front.x * 5.6 + side.x * k * 2.6, house.y + front.y * 5.6 + side.y * k * 2.6, hash(house.y, house.x + k));
    }
    // Woods: dense clumps (spruce and mixed) of the seed's own shapes, then a thin scatter; nothing on farm land or in town.
    const woods = Array.from({ length: forest ? 7 + Math.floor(random() * 3) : 3 + Math.floor(random() * 4) }, () => ({ x: ctx.range(-half + 20, half - 20), y: ctx.range(-half + 20, half - 20), rx: ctx.range(forest ? 45 : 26, forest ? 115 : 62), ry: ctx.range(forest ? 35 : 20, forest ? 85 : 48), a: random() * Math.PI }));
    const farmland = layout.districts.filter(d => d.kind === 'farmland' || d.kind === 'airfield' || d.kind === 'industry');
    // Лес не заходит в кварталы и на улицы посёлка, но огибает его по настоящей застройке, а не по рамке: прямых просек нет.
    const inTown = (x: number, y: number) => settlements.some(s => x > s.box.x0 - 4 && x < s.box.x1 + 4 && y > s.box.y0 - 4 && y < s.box.y1 + 4
        && (s.cells.some(c => insidePolygon({ x, y }, c.pts)) || ctx.paths.clearance({ x, y }) < 18 + random() * 10));
    const blocked = (x: number, y: number) => farmland.some(d => Math.abs(x - d.x) < d.width / 2 + 4 && Math.abs(y - d.y) < d.depth / 2 + 4) || inTown(x, y) || underLine(x, y);
    const reserve = Math.round(cut * .18);
    for (const w of woods) {
        const want = Math.round(Math.PI * w.rx * w.ry * (forest ? .0125 : .0095));
        const spruce = random() < (forest ? .65 : .5);
        for (let attempt = 0, got = 0; attempt < want * 4 && got < want && planted < cut - reserve; attempt++) {
            // Denser toward the middle of the clump.
            const r = Math.sqrt(random()) * (random() < .5 ? 1 : Math.sqrt(random())), t = random() * Math.PI * 2;
            const u = Math.cos(t) * r * w.rx, v = Math.sin(t) * r * w.ry;
            const x = w.x + u * Math.cos(w.a) - v * Math.sin(w.a), y = w.y + u * Math.sin(w.a) + v * Math.cos(w.a);
            if (Math.abs(x) > half - 8 || Math.abs(y) > half - 8 || blocked(x, y)) continue;
            if (tree(x, y, random() < (spruce ? .1 : .4))) got++;
        }
    }
    // Остаток бюджета - не равномерная россыпь по всей карте, а перелески: опушка у леса, деревья по берегам и отдельные
    // рощицы в поле. Между ними остаются открытые луга.
    const water = layout.water;
    for (let attempt = 0; attempt < cut * 3 && planted < cut; attempt++) {
        const roll = random();
        let cx: number, cy: number;
        if (roll < .45 && woods.length) {
            const w = woods[Math.floor(random() * woods.length)], t = random() * Math.PI * 2, k = 1 + random() * .45;
            const u = Math.cos(t) * w.rx * k, v = Math.sin(t) * w.ry * k;
            cx = w.x + u * Math.cos(w.a) - v * Math.sin(w.a); cy = w.y + u * Math.sin(w.a) + v * Math.cos(w.a);
        } else if (roll < .7 && water.length) {
            const body = water[Math.floor(random() * water.length)], p = body.points[Math.floor(random() * body.points.length)];
            if (body.kind === 'river') { const off = body.width / 2 + ctx.range(5, 18); cx = p.x + (random() < .5 ? -off : off); cy = p.y + ctx.range(-8, 8); }
            else { const mx = body.points.reduce((a, q) => a + q.x, 0) / body.points.length, my = body.points.reduce((a, q) => a + q.y, 0) / body.points.length, d = Math.hypot(p.x - mx, p.y - my) || 1, off = ctx.range(5, 16); cx = p.x + (p.x - mx) / d * off; cy = p.y + (p.y - my) / d * off; }
        } else { cx = (random() - .5) * (size - 24); cy = (random() - .5) * (size - 24); }
        if (Math.abs(cx) > half - 10 || Math.abs(cy) > half - 10 || blocked(cx, cy)) continue;
        const n = 3 + Math.floor(random() * 9), spread = 5 + random() * 10, deciduous = random() < .6;
        for (let k = 0; k < n && planted < cut; k++) {
            const r = Math.sqrt(random()) * spread, t = random() * Math.PI * 2, x = cx + Math.cos(t) * r, y = cy + Math.sin(t) * r;
            if (!blocked(x, y)) tree(x, y, random() < (deciduous ? .8 : .2));
        }
    }
    // Rocks on hills and in the woods; a water tower beside the biggest village.
    const rocks = profile === 'hills' ? 24 : profile === 'forest' ? 18 : profile === 'city' ? 8 : 10;
    for (let i = 0, put = 0; i < rocks * 12 && put < Math.round(rocks * Math.max(.6, f)); i++) {
        const h = hills.length && random() < .6 ? hills[Math.floor(random() * hills.length)] : null;
        const x = h ? h.x + (random() - .5) * h.radius * 1.4 : (random() - .5) * (size - 16), y = h ? h.y + (random() - .5) * h.radius * 1.4 : (random() - .5) * (size - 16);
        if (settlements.some(s => x > s.box.x0 && x < s.box.x1 && y > s.box.y0 && y < s.box.y1)) continue;
        if (ctx.add({ type: 'rocks', x, y, scale: .9 + random() * .3, radius: 4.2, rotation: random() * Math.PI * 2 }, .6)) put++;
    }
    const village = settlements.find(s => s.kind === 'village') ?? settlements[0];
    if (village) {
        for (let i = 0; i < 80; i++) {
            const x = village.box.x0 + random() * (village.box.x1 - village.box.x0) + (random() - .5) * 30, y = village.box.y0 + random() * (village.box.y1 - village.box.y0) + (random() - .5) * 30;
            if (ctx.add({ type: 'water-tower', x, y, scale: .75, radius: 2.2 }, .8)) break;
        }
    }
    // Greenhouses at the edge of a village: vegetable gardens.
    if (village && village.kind === 'village') for (let i = 0; i < 60; i++) {
        const x = village.box.x0 + random() * (village.box.x1 - village.box.x0), y = village.box.y0 + random() * (village.box.y1 - village.box.y0);
        if (ctx.add({ type: 'greenhouse', x, y, scale: 1, radius: 6.8, rotation: Math.floor(random() * 4) * Math.PI / 2 }, .8, districtOfVillage(village))) break;
    }
    function districtOfVillage(s: Settlement): string | undefined { return layout.districts.find(d => d.id === `district-${s.id}`)?.id; }

}
