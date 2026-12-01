import { buildVolumes, groundScale, paintVolumes } from './volumes.js';
import type { Plan } from './plan.js';
import { atlasPlaces, findPlaces, type AtlasPlace } from './atlas-places.js';

type Point = [number, number];
type Paths = Point[][];
type Bounds = [number, number, number, number];
type Feature = { path: Path2D; bounds: Bounds; fill?: string; stroke?: string; width: number };
const canvas = document.querySelector<HTMLCanvasElement>('#map')!;
const ctx = canvas.getContext('2d')!;
const button = (id: string) => document.querySelector<HTMLButtonElement>('#' + id)!;
const status = document.querySelector<HTMLElement>('#message')!,
    scaleBar = document.querySelector<HTMLElement>('#scale')!;
const zoomIn = button('in'),
    zoomOut = button('out'),
    home = button('home'),
    retry = button('retry');
const volumeButton = button('volumes');
const search = document.querySelector<HTMLInputElement>('#place-search')!;
const results = document.querySelector<HTMLElement>('#place-results')!;
let places: AtlasPlace[] = [], selected: AtlasPlace | undefined;
let oblique = false,
    volumes: ReturnType<typeof buildVolumes> | undefined;
const verticalScale = () => (oblique ? groundScale : 1);
const colours: Record<string, string> = {
    residential: '#e2e3d9',
    industrial: '#dfdcd6',
    commercial: '#e9e3da',
    retail: '#e8dbd2',
    construction: '#e6decf',
    school: '#eae0c9',
    kindergarten: '#eae0c9',
    parking: '#d9dcda',
    wood: '#a0bfab',
    forest: '#a0bfab',
    park: '#b5d0b2',
    grass: '#c9d9bb',
    grassland: '#c9d9bb',
    meadow: '#c9d9bb',
    scrub: '#b6cfb1',
    playground: '#e9d4bc',
    pitch: '#a5c9aa',
    recreation_ground: '#c6d6b7'
};
let plan: Plan | undefined,
    features: Feature[] = [],
    extent: Bounds,
    zoom = 1,
    x = 0,
    y = 0,
    frame = 0;
let labels: { name: string; point: Point; length: number }[] = [];

function feature(lines: Paths, fill?: string, stroke?: string, width = 1): Feature {
    const path = new Path2D(),
        bounds: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (const line of lines) {
        line.forEach(([px, py], i) => {
            if (i === 0) path.moveTo(px, py);
            else path.lineTo(px, py);
            bounds[0] = Math.min(bounds[0], px);
            bounds[1] = Math.min(bounds[1], py);
            bounds[2] = Math.max(bounds[2], px);
            bounds[3] = Math.max(bounds[3], py);
        });
        if (fill) path.closePath();
    }
    return { path, bounds, fill, stroke, width };
}

function prepare(p: Plan) {
    places = atlasPlaces(p);
    const ground = feature(p.extent, '#eeeede');
    extent = ground.bounds;
    features = [ground];
    // Broad land-use polygons first, smaller parks and courtyards above them.
    const zones = p.zones.map((z) => feature(z.rings, colours[z.kind] ?? '#e1e5d6'));
    const area = (f: Feature) => (f.bounds[2] - f.bounds[0]) * (f.bounds[3] - f.bounds[1]);
    features.push(...zones.sort((a, b) => area(b) - area(a)));
    for (const water of p.water) {
        if (water.rings) features.push(feature(water.rings, '#8bbbc9'));
        if (water.lines) features.push(feature(water.lines, undefined, '#8bbbc9', water.width));
    }
    labels = [];
    for (const road of [...p.roads].sort(
        (a, b) => (a.layer ?? 0) - (b.layer ?? 0) || Number(b.path) - Number(a.path)
    )) {
        const colour = road.path ? '#c5bead' : /^(motorway|trunk|primary)/.test(road.kind) ? '#dec08c' : '#fbfaf4';
        features.push(feature(road.lines, undefined, colour, road.width));
        if (road.street !== undefined)
            for (const line of road.lines) {
                const point = line[Math.floor(line.length / 2)];
                const length = line
                    .slice(1)
                    .reduce((s, b, i) => s + Math.hypot(b[0] - line[i][0], b[1] - line[i][1]), 0);
                labels.push({ name: p.streets[road.street], point, length });
            }
    }
    labels.sort((a, b) => b.length - a.length);
    for (const b of p.buildings) features.push(feature(b.rings, '#b6a89b', '#93877e', 0.8));
    for (const [px, py] of p.trees) {
        const path = new Path2D();
        path.arc(px, py, 2, 0, Math.PI * 2);
        features.push({ path, bounds: [px - 2, py - 2, px + 2, py + 2], fill: '#8ba987', width: 0 });
    }
    features.push(feature(p.boundary, undefined, '#637e70', 1.7));
}

function pixelsPerMetre() {
    return (
        0.94 *
        zoom *
        Math.min(
            canvas.clientWidth / (extent[2] - extent[0]),
            canvas.clientHeight / ((extent[3] - extent[1]) * verticalScale())
        )
    );
}
function draw() {
    frame = 0;
    if (!plan) return;
    const w = canvas.clientWidth,
        h = canvas.clientHeight,
        d = Math.min(devicePixelRatio, 2),
        s = pixelsPerMetre();
    if (!(w && h && s)) return;
    if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) {
        canvas.width = Math.round(w * d);
        canvas.height = Math.round(h * d);
    }
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const sy = s * verticalScale();
    ctx.translate(w / 2 - x * s, h / 2 + y * sy);
    ctx.scale(s, -sy);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const left = x - w / (2 * s),
        right = x + w / (2 * s),
        low = y - h / (2 * sy),
        high = y + h / (2 * sy);
    for (const f of features) {
        const [x0, y0, x1, y1] = f.bounds;
        if (x1 < left - f.width || x0 > right + f.width || y1 < low - f.width || y0 > high + f.width) continue;
        if (f.fill) {
            ctx.fillStyle = f.fill;
            ctx.fill(f.path, 'evenodd');
        }
        if (f.stroke) {
            ctx.strokeStyle = f.stroke;
            ctx.lineWidth = f.width;
            ctx.stroke(f.path);
        }
    }
    if (oblique && volumes) paintVolumes(ctx, volumes, left, low, right, high);
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.font = '12px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#f5f4e9';
    ctx.fillStyle = '#39483e';
    const used = new Set<string>(),
        taken: Bounds[] = [];
    const mapBox = canvas.getBoundingClientRect();
    for (const id of ['map-tools', 'place-finder']) {
        const box = document.getElementById(id)!.getBoundingClientRect();
        taken.push([box.left - mapBox.left - 4, box.top - mapBox.top - 4, box.right - mapBox.left + 4, box.bottom - mapBox.top + 4]);
    }
    for (const place of selected ? [selected, ...places] : places) {
        if (place !== selected && zoom < place.zoom) continue;
        const lx = w / 2 + (place.point[0] - x) * s, ly = h / 2 - (place.point[1] - y) * sy;
        if (lx < 4 || lx > w - 4 || ly < 16 || ly > h - 15) continue;
        ctx.font = (place === selected ? 'bold ' : '') + '12px "Segoe UI", sans-serif';
        const width = Math.min(w - 18, ctx.measureText(place.label).width);
        const tx = Math.min(w - width - 5, Math.max(5, lx + 7));
        const box: Bounds = [Math.min(lx - 4, tx) - 2, ly - 11, Math.max(lx + 4, tx + width) + 4, ly + 8];
        if (taken.some(([a,b,c,d]) => box[2] >= a && box[0] <= c && box[3] >= b && box[1] <= d)) continue;
        taken.push(box);
        ctx.fillStyle = place.colour;
        ctx.beginPath(); ctx.arc(lx, ly, place === selected ? 4.7 : 3.2, 0, Math.PI * 2);
        ctx.strokeStyle = '#fffdf5'; ctx.lineWidth = 2.5; ctx.stroke(); ctx.fill();
        ctx.textAlign = 'left'; ctx.lineWidth = 4;
        ctx.strokeText(place.label, tx, ly + 4, width);
        ctx.fillText(place.label, tx, ly + 4, width);
    }
    ctx.font = '12px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = '#39483e'; ctx.strokeStyle = '#f5f4e9'; ctx.lineWidth = 3;
    for (const label of labels) {
        if (used.has(label.name) || label.length * s < 60) continue;
        const lx = w / 2 + (label.point[0] - x) * s,
            ly = h / 2 - (label.point[1] - y) * sy;
        const hw = ctx.measureText(label.name).width / 2 + 6;
        if (lx < hw || ly < 22 || lx > w - hw || ly > h - 16 || (ly < 65 && lx > w - 250)) continue;
        if (taken.some(([a, b, c, d]) => lx + hw >= a && lx - hw <= c && ly + 5 >= b && ly - 14 <= d)) continue;
        ctx.strokeText(label.name, lx, ly);
        ctx.fillText(label.name, lx, ly);
        used.add(label.name);
        taken.push([lx - hw, ly - 14, lx + hw, ly + 5]);
    }
    const metres = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000].filter((n) => n * s <= 110).pop() ?? 1;
    scaleBar.textContent = metres >= 1000 ? metres / 1000 + ' км' : metres + ' м';
    scaleBar.style.width = metres * s + 'px';
    scaleBar.hidden = false;
    zoomIn.disabled = zoom >= 32;
    zoomOut.disabled = zoom <= 1;
}
const redraw = () => {
    if (!frame) frame = requestAnimationFrame(draw);
};
function reset() {
    if (!plan) return;
    selected = undefined;
    search.value = ''; results.hidden = true;
    zoom = 1;
    x = (extent[0] + extent[2]) / 2;
    y = (extent[1] + extent[3]) / 2;
    redraw();
}
function clampCentre() {
    x = Math.max(extent[0], Math.min(extent[2], x));
    y = Math.max(extent[1], Math.min(extent[3], y));
}
function magnify(factor: number, dx = 0, dy = 0) {
    if (!plan) return;
    const old = pixelsPerMetre();
    zoom = Math.min(32, Math.max(1, zoom * factor));
    if (zoom === 1) {
        reset();
        return;
    }
    const delta = 1 / old - 1 / pixelsPerMetre();
    x += dx * delta;
    y -= (dy * delta) / verticalScale();
    clampCentre();
    redraw();
}
zoomIn.onclick = () => magnify(2);
zoomOut.onclick = () => magnify(0.5);
home.onclick = reset;
function showMatches() {
    const query = search.value.trim();
    results.replaceChildren();
    results.hidden = !query;
    if (!query) { selected = undefined; redraw(); return; }
    for (const place of findPlaces(places, query).slice(0, 10)) {
        const option = document.createElement('button');
        option.type = 'button';
        option.textContent = place.name + (place.detail ? ' · ' + place.detail : '');
        option.onclick = () => {
            selected = place; x = place.point[0]; y = place.point[1]; zoom = Math.max(8, zoom);
            search.value = place.name; results.hidden = true; canvas.focus(); redraw();
        };
        results.append(option);
    }
    if (!results.childElementCount) results.textContent = 'Совпадений в снимке карты нет';
    redraw();
}
search.addEventListener('input', showMatches);
search.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !results.hidden) results.querySelector('button')?.click();
    if (e.key === 'ArrowDown') { e.preventDefault(); results.querySelector('button')?.focus(); }
});
document.querySelector('#place-finder')!.addEventListener('keydown', e => {
    if ((e as KeyboardEvent).key === 'Escape') { results.hidden = true; search.focus(); redraw(); }
});
volumeButton.onclick = () => {
    if (!plan) return;
    oblique = !oblique;
    if (oblique) volumes ??= buildVolumes(plan.buildings);
    volumeButton.setAttribute('aria-pressed', String(oblique));
    redraw();
};
canvas.addEventListener(
    'wheel',
    (e) => {
        e.preventDefault();
        magnify(
            e.deltaY < 0 ? 1.25 : 0.8,
            e.offsetX - canvas.clientWidth / 2,
            e.offsetY - canvas.clientHeight / 2
        );
    },
    { passive: false }
);
let drag: { id: number; x: number; y: number } | undefined;
canvas.onpointerdown = (e) => {
    if (!plan || drag || e.button !== 0) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
};
canvas.onpointermove = (e) => {
    if (drag?.id !== e.pointerId || !drag) return;
    const s = pixelsPerMetre();
    x -= (e.clientX - drag.x) / s;
    y += (e.clientY - drag.y) / (s * verticalScale());
    drag.x = e.clientX;
    drag.y = e.clientY;
    clampCentre();
    redraw();
};
canvas.onlostpointercapture = () => {
    drag = undefined;
};
canvas.onkeydown = (e) => {
    if (!plan) return;
    const step = 80 / pixelsPerMetre();
    switch (e.key) {
        case 'Home':
            reset();
            break;
        case '+':
        case '=':
            magnify(2);
            break;
        case '-':
            magnify(0.5);
            break;
        case 'ArrowLeft':
            x -= step;
            break;
        case 'ArrowRight':
            x += step;
            break;
        case 'ArrowUp':
            y += step / verticalScale();
            break;
        case 'ArrowDown':
            y -= step / verticalScale();
            break;
        default:
            return;
    }
    e.preventDefault();
    clampCentre();
    redraw();
};
new ResizeObserver(redraw).observe(canvas);
async function load() {
    home.disabled = zoomIn.disabled = zoomOut.disabled = volumeButton.disabled = true;
    retry.hidden = true;
    status.hidden = false;
    status.textContent = 'Загружаем карту…';
    try {
        const response = await fetch(new URL('../../../assets/maps/kudrovo/kudrovo-plan.json', import.meta.url));
        if (!response.ok) throw new Error(String(response.status));
        const next: Plan = await response.json();
        if (next.version !== 1 || !next.extent.length) throw new Error('Unsupported map');
        prepare(next);
        plan = next;
        reset();
        draw();
        document.querySelector('#date')!.textContent =
            'Снимок ' + new Intl.DateTimeFormat('ru', { timeZone: 'UTC' }).format(new Date(next.snapshot));
        home.disabled = volumeButton.disabled = search.disabled = false;
        status.hidden = true;
    } catch {
        plan = undefined;
        status.textContent = 'Не удалось открыть карту Кудрова.';
        retry.hidden = false;
    }
}
retry.onclick = load;
void load();
