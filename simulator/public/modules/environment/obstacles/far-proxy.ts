import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/*
 * A one-mesh stand-in for a prop far from the camera and every drone. The quality governor (scene/core/quality.ts) shows
 * it instead of the real meshes there and swaps them back on approach. What it saves is draw calls, so it must keep what
 * the eye still reads from 100-300 m: the outline and the roof (a drone looks at buildings from above).
 *  - A light prop (a house, a petrol station, a school: up to MERGE_LIMIT triangles) becomes its own geometry merged into
 *    one mesh with the material colours baked into the vertices: the same silhouette, canopy on posts included, for one
 *    draw call instead of 3-8.
 *  - A heavy one (a block of flats: 5-14 thousand triangles) becomes a body with walls of its average facade colour and
 *    a roof of its own colour: a flat top, or a pyramid when the top of the building is pitched.
 */
export const FAR_PROXY_NAME = '__far_proxy';

/** Half the diagonal (metres, scaled) of a prop that needs no extra distance before it becomes a stand-in. */
const REFERENCE_RADIUS = 10;
/** Up to this many triangles the stand-in is the prop's own geometry, merged; above it, a body with a roof. */
export const MERGE_LIMIT = 4000;
/** Triangles looked at per mesh when measuring the colours of a heavy prop. */
const COLOUR_SAMPLES = 4000;

const corner = new THREE.Box3();
/** Merged stand-ins shared by props built from the same geometry (landscape assets pass their name). */
const mergedCache = new Map<string, THREE.BufferGeometry>();

interface Part { mesh: THREE.Mesh; matrix: THREE.Matrix4; colour: THREE.Color; vertexColours: THREE.BufferAttribute | null; triangles: number }

/** The group's own visible meshes with their transform into the group's local space and their base colour. */
export function collectParts(group: THREE.Object3D): Part[] {
    group.updateWorldMatrix(true, true);
    const inverse = group.matrixWorld.clone().invert();
    const parts: Part[] = [];
    group.traverse(node => {
        const mesh = node as THREE.Mesh;
        if (!mesh.isMesh || mesh.userData.lodProxy || mesh.userData.keepSeparate || mesh.userData.isIncidentEffect) return;
        const material = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
        if (!material || material.visible === false || (material.transparent && material.opacity < .35)) return;
        const geometry = mesh.geometry;
        const colourAttribute = geometry.getAttribute('color');
        parts.push({
            mesh,
            matrix: new THREE.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld),
            colour: material.color ? material.color.clone() : new THREE.Color(0x888888),
            vertexColours: material.vertexColors && colourAttribute ? colourAttribute as THREE.BufferAttribute : null,
            triangles: (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3
        });
    });
    return parts;
}

export function boundsOf(parts: Part[]): THREE.Box3 {
    const bounds = new THREE.Box3();
    for (const part of parts) {
        if (!part.mesh.geometry.boundingBox) part.mesh.geometry.computeBoundingBox();
        corner.copy(part.mesh.geometry.boundingBox!).applyMatrix4(part.matrix);
        bounds.union(corner);
    }
    return bounds;
}

/** All parts in one non-indexed geometry with position, normal and colour: the prop's exact look in one draw call. */
function mergeParts(parts: Part[]): THREE.BufferGeometry | null {
    const pieces: THREE.BufferGeometry[] = [];
    for (const part of parts) {
        const source = part.mesh.geometry;
        const piece = new THREE.BufferGeometry();
        piece.setAttribute('position', source.getAttribute('position').clone());
        if (source.index) piece.setIndex(source.index.clone());
        const count = piece.getAttribute('position').count;
        const colours = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            const r = part.vertexColours ? part.vertexColours.getX(i) : 1, g = part.vertexColours ? part.vertexColours.getY(i) : 1, b = part.vertexColours ? part.vertexColours.getZ(i) : 1;
            colours[i * 3] = r * part.colour.r; colours[i * 3 + 1] = g * part.colour.g; colours[i * 3 + 2] = b * part.colour.b;
        }
        piece.setAttribute('color', new THREE.BufferAttribute(colours, 3));
        piece.applyMatrix4(part.matrix);
        const flat = piece.index ? piece.toNonIndexed() : piece;
        if (flat !== piece) piece.dispose();
        flat.computeVertexNormals();
        pieces.push(flat);
    }
    if (!pieces.length) return null;
    const merged = mergeGeometries(pieces, false);
    pieces.forEach(piece => piece.dispose());
    return merged;
}

const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), normal = new THREE.Vector3();

/** Side of a cell of the height map that tells the roof from the floor slabs hidden under it, metres. */
const ROOF_CELL = 1;
/** An upward face this far below the highest one over its cell is under something: a floor slab, a cornice under the eaves. */
const ROOF_TOLERANCE = .3;

interface Face { area: number; nz: number; zMin: number; samples: number[]; colour: THREE.Color; part: number }

/**
 * Colours of a heavy prop seen from afar: its plaster (the part with the most wall), its glass (the darkest part with a
 * real share of the walls), its roof (the upward faces nothing covers from above: buildings carry floor slabs inside),
 * and whether that roof is pitched, with the height of its eaves.
 */
export function measureHeavy(parts: Part[], bounds: THREE.Box3) {
    const height = bounds.max.z - bounds.min.z;
    const faces: Face[] = [];
    const vertexColour = new THREE.Color();
    const partWalls = parts.map(() => ({ colour: new THREE.Color(0, 0, 0), area: 0 }));
    const all = new THREE.Color(0, 0, 0);
    let allArea = 0;
    const sample = (u: number, v: number, w: number) => [a.x * u + b.x * v + c.x * w, a.y * u + b.y * v + c.y * w, a.z * u + b.z * v + c.z * w];
    for (const [p, part] of parts.entries()) {
        const geometry = part.mesh.geometry, position = geometry.getAttribute('position'), index = geometry.index;
        const stride = Math.max(1, Math.floor(part.triangles / COLOUR_SAMPLES));
        for (let t = 0; t < part.triangles; t += stride) {
            const i0 = index ? index.getX(t * 3) : t * 3, i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1, i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
            a.fromBufferAttribute(position, i0).applyMatrix4(part.matrix);
            b.fromBufferAttribute(position, i1).applyMatrix4(part.matrix);
            c.fromBufferAttribute(position, i2).applyMatrix4(part.matrix);
            normal.crossVectors(b.clone().sub(a), c.clone().sub(a));
            const area = normal.length() / 2 * stride;
            if (area < 1e-6) continue;
            normal.normalize();
            vertexColour.copy(part.colour);
            if (part.vertexColours) vertexColour.multiply(new THREE.Color(part.vertexColours.getX(i0), part.vertexColours.getY(i0), part.vertexColours.getZ(i0)));
            all.r += vertexColour.r * area; all.g += vertexColour.g * area; all.b += vertexColour.b * area; allArea += area;
            if (Math.abs(normal.z) < .5) {
                const wall = partWalls[p];
                wall.colour.r += vertexColour.r * area; wall.colour.g += vertexColour.g * area; wall.colour.b += vertexColour.b * area; wall.area += area;
            } else if (normal.z > .3) {
                // Points spread over the face, about one per square metre of its own area: a roof slope of 100 m² must
                // cover every cell of the height map it spans, or the slab under it passes for the top.
                const steps = Math.min(40, Math.max(1, Math.ceil(Math.sqrt(area / stride))));
                const samples: number[] = [];
                for (let i = 0; i <= steps; i++) {
                    for (let j = 0; j <= steps - i; j++) samples.push(...sample((i + 1 / 3) / (steps + 1), (j + 1 / 3) / (steps + 1), 1 - (i + j + 2 / 3) / (steps + 1)));
                }
                faces.push({ area, nz: normal.z, zMin: Math.min(a.z, b.z, c.z), samples, colour: vertexColour.clone(), part: p });
            }
        }
    }
    if (allArea > 0) all.multiplyScalar(1 / allArea);

    // Height map of the upward faces, then only the faces at its top count as roof.
    const cell = (x: number, y: number) => `${Math.floor(x / ROOF_CELL)},${Math.floor(y / ROOF_CELL)}`;
    const top = new Map<string, number>();
    for (const face of faces) {
        for (let s = 0; s < face.samples.length; s += 3) {
            const key = cell(face.samples[s], face.samples[s + 1]);
            top.set(key, Math.max(top.get(key) ?? -Infinity, face.samples[s + 2]));
        }
    }
    const roof = new THREE.Color(0, 0, 0);
    let roofArea = 0, slopedArea = 0, flatArea = 0, eaves = bounds.max.z;
    // Paving round the foot of a building is seen from above too, but it is not the roof.
    const roofFloor = bounds.min.z + height * .5;
    for (const face of faces) {
        let seen = 0;
        for (let s = 0; s < face.samples.length; s += 3) {
            const z = face.samples[s + 2];
            if (z >= roofFloor && z >= (top.get(cell(face.samples[s], face.samples[s + 1])) ?? z) - ROOF_TOLERANCE) seen++;
        }
        if (!seen) continue;
        const area = face.area * seen / (face.samples.length / 3);
        roof.r += face.colour.r * area; roof.g += face.colour.g * area; roof.b += face.colour.b * area; roofArea += area;
        if (face.nz < .95) { slopedArea += area; eaves = Math.min(eaves, face.zMin); } else flatArea += area;
    }
    if (roofArea > 0) roof.multiplyScalar(1 / roofArea); else roof.copy(all);

    const totalWall = partWalls.reduce((sum, wall) => sum + wall.area, 0);
    const walls = totalWall > 0
        ? partWalls.reduce((sum, wall) => sum.add(wall.colour), new THREE.Color(0, 0, 0)).multiplyScalar(1 / totalWall)
        : all.clone();
    const shades = partWalls.filter(wall => wall.area > 0).map(wall => ({ colour: wall.colour.clone().multiplyScalar(1 / wall.area), area: wall.area }));
    const main = shades.reduce<typeof shades[number] | null>((best, shade) => !best || shade.area > best.area ? shade : best, null);
    const plaster = main ? main.colour : walls.clone();
    const luminance = (colour: THREE.Color) => colour.r * .2126 + colour.g * .7152 + colour.b * .0722;
    const glassShade = shades.filter(shade => shade !== main && shade.area >= totalWall * .03 && luminance(shade.colour) < luminance(plaster) * .75)
        .reduce<typeof shades[number] | null>((best, shade) => !best || luminance(shade.colour) < luminance(best.colour) ? shade : best, null);
    // У моделей жилья есть отдельное тёмное стекло. Оно может занимать меньше 3% фасада.
    const darkGlass = partWalls.find((wall, index) => {
        const material = parts[index].mesh.material;
        return wall.area > 0 && !Array.isArray(material) && material.name === 'Стекло';
    });
    const glass = darkGlass ? darkGlass.colour.clone().multiplyScalar(1 / darkGlass.area) : glassShade?.colour ?? null;
    const pitched = slopedArea > flatArea && eaves < bounds.max.z - .5 && eaves > bounds.min.z + height * .3;
    return { walls, roof, pitched, eaves, plaster, glass };
}

function paint(geometry: THREE.BufferGeometry, wall: THREE.Color, roof: THREE.Color): THREE.BufferGeometry {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    if (flat !== geometry) geometry.dispose();
    flat.computeVertexNormals();
    const normals = flat.getAttribute('normal'), count = normals.count, colours = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
        const colour = normals.getZ(i) > .3 ? roof : wall;
        colours[i * 3] = colour.r; colours[i * 3 + 1] = colour.g; colours[i * 3 + 2] = colour.b;
    }
    flat.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    flat.deleteAttribute('uv');
    return flat;
}

/** Storey height of the buildings (metres): the window rows of a stand-in follow it. */
const FLOOR = 3;
/** Share of a storey, from its floor, that is wall below the windows and where the wall above them starts. */
const SILL = .3, LINTEL = .78;
/** Distance between window centres along a facade, metres, and the share of it that is glass. */
const WINDOW_PITCH = 3, WINDOW_SHARE = .55;

/**
 * A box whose sides carry a row of windows per storey (a darker band between sill and lintel) and whose top is the roof:
 * from 150 m that reads as a block of flats, where a plain box of the average colour reads as a crate.
 */
function storeyBox(bounds: THREE.Box3, top: number, wall: THREE.Color, glass: THREE.Color, roof: THREE.Color): THREE.BufferGeometry {
    const { min, max } = bounds;
    const height = top - min.z, storeys = height > FLOOR * 1.5 ? Math.max(1, Math.round(height / FLOOR)) : 0;
    const floor = storeys ? height / storeys : height;
    // Heights of the band edges with the colour of the band above each edge.
    const edges: Array<[number, THREE.Color]> = [];
    if (!storeys) edges.push([min.z, wall]);
    for (let s = 0; s < storeys; s++) {
        const z = min.z + s * floor;
        edges.push([z, wall], [z + floor * SILL, glass], [z + floor * LINTEL, wall]);
    }
    edges.push([top, wall]);
    const position: number[] = [], normal: number[] = [], colour: number[] = [];
    const quad = (p: number[][], n: number[], c: THREE.Color) => {
        for (const i of [0, 1, 2, 0, 2, 3]) { position.push(...p[i]); normal.push(...n); colour.push(c.r, c.g, c.b); }
    };
    const sides: Array<{ a: number[]; b: number[]; n: number[] }> = [
        { a: [min.x, min.y], b: [max.x, min.y], n: [0, -1, 0] }, { a: [max.x, min.y], b: [max.x, max.y], n: [1, 0, 0] },
        { a: [max.x, max.y], b: [min.x, max.y], n: [0, 1, 0] }, { a: [min.x, max.y], b: [min.x, min.y], n: [-1, 0, 0] }
    ];
    const at = (a: number[], b: number[], t: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    for (const { a, b, n } of sides) {
        // A window row is split into windows and the piers between them, about one window per WINDOW_PITCH.
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]), windows = Math.max(1, Math.round(length / WINDOW_PITCH));
        for (let e = 0; e < edges.length - 1; e++) {
            const [z0, c] = edges[e], z1 = edges[e + 1][0];
            if (z1 - z0 < 1e-3) continue;
            if (c !== glass) { quad([[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]], n, c); continue; }
            const cuts = [0];
            for (let w = 0; w < windows; w++) cuts.push((w + (1 - WINDOW_SHARE) / 2) / windows, (w + (1 + WINDOW_SHARE) / 2) / windows);
            cuts.push(1);
            for (let k = 0; k < cuts.length - 1; k++) {
                const p = at(a, b, cuts[k]), q = at(a, b, cuts[k + 1]);
                quad([[p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], [p[0], p[1], z1]], n, k % 2 ? glass : wall);
            }
        }
    }
    quad([[min.x, min.y, top], [max.x, min.y, top], [max.x, max.y, top], [min.x, max.y, top]], [0, 0, 1], roof);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colour, 3));
    return geometry;
}

/** Body with its rows of windows plus the roof of a heavy prop, a few hundred triangles. */
function silhouette(parts: Part[], bounds: THREE.Box3, tint?: { color: number; amount: number }): THREE.BufferGeometry {
    const measured = measureHeavy(parts, bounds);
    const { roof, pitched, eaves, plaster } = measured;
    // The windows: the building's own glass, else the caller's tint, else the walls darkened. Softened towards the plaster:
    // from afar a window also shows its frame and the sky.
    const glass = (measured.glass ?? (tint ? new THREE.Color(tint.color) : measured.walls.clone().multiplyScalar(.45))).clone().lerp(plaster, .25);
    const size = bounds.getSize(new THREE.Vector3()), centre = bounds.getCenter(new THREE.Vector3());
    const bodyTop = pitched ? eaves : bounds.max.z;
    const body = storeyBox(bounds, bodyTop, plaster, glass, roof);
    if (!pitched) return body;
    const roofHeight = bounds.max.z - eaves;
    // A four-sided cone turned by 45 degrees is a pyramid over a unit-diagonal square: scaled to the footprint it is a hip roof.
    const cap = new THREE.ConeGeometry(Math.SQRT1_2, roofHeight, 4, 1).rotateX(Math.PI / 2).rotateZ(Math.PI / 4)
        .scale(size.x, size.y, 1).translate(centre.x, centre.y, eaves + roofHeight / 2);
    const merged = mergeGeometries([body, paint(cap, roof, roof)], false)!;
    return merged;
}

/**
 * Adds (or replaces) the far stand-in of `group`. `tint` is mixed into the walls of a heavy prop (windows make a block
 * darker than its plaster). `cacheKey` shares a merged stand-in between props built from the same geometry.
 */
export function attachFarProxy(group: THREE.Object3D, tint?: { color: number; amount: number }, cacheKey?: string): THREE.Mesh | null {
    const previous = group.getObjectByName(FAR_PROXY_NAME);
    if (previous) {
        previous.removeFromParent();
        const old = previous as THREE.Mesh;
        if (!old.userData.sharedGeometry) old.geometry.dispose();
        (old.material as THREE.Material).dispose();
    }
    const parts = collectParts(group);
    const bounds = boundsOf(parts);
    if (bounds.isEmpty()) return null;
    const triangles = parts.reduce((sum, part) => sum + part.triangles, 0);
    let geometry: THREE.BufferGeometry | null;
    let shared = false;
    if (triangles <= MERGE_LIMIT) {
        geometry = cacheKey ? mergedCache.get(cacheKey) ?? null : null;
        if (geometry) shared = true;
        else {
            geometry = mergeParts(parts);
            if (geometry && cacheKey) { mergedCache.set(cacheKey, geometry); shared = true; }
        }
    } else geometry = silhouette(parts, bounds, tint);
    if (!geometry) return null;
    geometry.computeBoundingBox(); geometry.computeBoundingSphere();
    const proxy = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .95, metalness: 0 }));
    proxy.name = FAR_PROXY_NAME;
    proxy.visible = false;
    proxy.castShadow = false;
    proxy.receiveShadow = false;
    // keepSeparate: the shell merge must not swallow it; noShadowLod: the governor must not give it a shadow.
    proxy.userData = { lodProxy: true, keepSeparate: true, noShadowLod: true, collidable: false, sharedGeometry: shared };
    group.add(proxy);
    group.userData.lodProxy = proxy;
    // A big building shows its simplification from farther away than a small one: the threshold grows with its size.
    const size = bounds.getSize(new THREE.Vector3());
    group.userData.lodScale = THREE.MathUtils.clamp(size.length() / 2 / REFERENCE_RADIUS, 1, 3);
    group.userData.lodFar = false;
    group.userData.lodChildCount = undefined;
    return proxy;
}
