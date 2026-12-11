import * as THREE from 'three';
import type { PedestrianAnimation } from './animated-pedestrian.js';

export type CityMotion = Extract<PedestrianAnimation, 'idle' | 'walk' | 'run' | 'sit'> | 'turn';
export const TURN_STRIDE = .45;
const FRAMES_PER_CLIP = 6;
const ATLAS_WIDTH = 2048;
const ATLAS_MAX_ROWS = 2048; // WebGL 2 guarantees these dimensions.
const STATE_WIDTH = 256;
const baked = new WeakMap<THREE.BufferGeometry, { geometry: THREE.BufferGeometry; stride: number }>();

function makeAtlas(rows: number) {
    const pixels = new Uint16Array(rows * ATLAS_WIDTH * 4);
    const texture = new THREE.DataTexture(pixels, ATLAS_WIDTH, rows, THREE.RGBAFormat, THREE.HalfFloatType);
    return { pixels, texture, rows };
}

let atlas: ReturnType<typeof makeAtlas> | undefined;
const atlasSampler = { value: null as THREE.DataTexture | null };
let occupied = 0, atlasDirty = false;

function bake(geometry: THREE.BufferGeometry) {
    const cached = baked.get(geometry);
    if (cached) return cached;
    const positions = geometry.getAttribute('position'), color = geometry.getAttribute('color'), normal = geometry.getAttribute('normal');
    const { position: motion, normal: normals } = geometry.morphAttributes;
    if (!geometry.index || !positions || !normal || color?.itemSize !== 4 || !color.normalized ||
        !(color.array instanceof Uint8Array) || !motion || (motion.length !== FRAMES_PER_CLIP * 2 &&
            motion.length !== FRAMES_PER_CLIP * 2 + 1) || normals?.length !== motion.length) return;

    // Store both relative deltas, placing neighbouring vertices of a pose next to one another.
    const stride = positions.count * 2, start = occupied, end = start + stride * motion.length;
    const rows = Math.ceil(end / ATLAS_WIDTH);
    if (rows > ATLAS_MAX_ROWS) return;
    if (!atlas || rows > atlas.rows) {
        const next = makeAtlas(Math.max(16, 2 ** Math.ceil(Math.log2(rows))));
        if (atlas) { next.pixels.set(atlas.pixels); atlas.texture.dispose(); }
        atlas = next;
        atlasSampler.value = atlas.texture;
    }
    const half = THREE.DataUtils.toHalfFloat;
    for (let frame = 0; frame < motion.length; frame++) {
        const p = motion[frame], n = normals[frame];
        for (let i = 0; i < positions.count; i++) {
            const offset = (start + frame * stride + 2 * i) * 4;
            atlas.pixels[offset] = half(p.getX(i));
            atlas.pixels[offset + 1] = half(p.getY(i));
            atlas.pixels[offset + 2] = half(p.getZ(i));
            atlas.pixels[offset + 4] = half(n.getX(i));
            atlas.pixels[offset + 5] = half(n.getY(i));
            atlas.pixels[offset + 6] = half(n.getZ(i));
        }
    }
    occupied = end;
    atlasDirty = true;
    const compact = new THREE.BufferGeometry();
    compact.setIndex(geometry.index);
    compact.setAttribute('position', positions);
    compact.setAttribute('normal', normal);
    compact.setAttribute('color', color);
    compact.setAttribute('vatVertex', new THREE.Float32BufferAttribute(
        Float32Array.from({ length: positions.count }, (_, i) => start + i * 2), 1));
    const entry = { geometry: compact, stride };
    baked.set(geometry, entry);
    return entry;
}

/** Select adjacent frames of the baked loop. The original model is the idle pose. */
export function crowdPoseSample(mode: CityMotion, phase: number) {
    if (mode === 'idle') return { first: -1, next: -1, blend: 0 };
    if (mode === 'sit') return { first: FRAMES_PER_CLIP * 2, next: FRAMES_PER_CLIP * 2, blend: 0 };
    const t = THREE.MathUtils.euclideanModulo(phase / (2 * Math.PI), 1) * FRAMES_PER_CLIP;
    const frame = Math.floor(t), clipStart = mode === 'run' ? FRAMES_PER_CLIP : 0;
    return { first: clipStart + frame, next: clipStart + (frame + 1) % FRAMES_PER_CLIP, blend: t - frame };
}

/** One shared surface and pooled geometry for the authored city catalogue, with each actor's matrix and clip state. */
export function createCityCrowdBatch(root: THREE.Group, capacity: number) {
    const stateWidth = Math.min(capacity, STATE_WIDTH);
    const stateRows = Math.ceil(capacity / stateWidth);
    const states = new Float32Array(stateWidth * stateRows * 4);
    const stateTexture = new THREE.DataTexture(states, stateWidth, stateRows, THREE.RGBAFormat, THREE.FloatType);
    const surface = new THREE.MeshLambertMaterial({ vertexColors: true });
    surface.onBeforeCompile = shader => {
        shader.uniforms.cityPoseAtlas = atlasSampler;
        shader.uniforms.cityPoseStates = { value: stateTexture };
        shader.vertexShader = shader.vertexShader.replace('#include <common>', /* glsl */`
            #include <common>
            attribute float vatVertex;
            uniform highp sampler2D cityPoseAtlas;
            uniform highp sampler2D cityPoseStates;
            vec3 cityPoseDelta( const in int texel ) {
                return texelFetch( cityPoseAtlas, ivec2( texel % ${ATLAS_WIDTH}, texel / ${ATLAS_WIDTH} ), 0 ).xyz;
            }
        `).replace('#include <batching_vertex>', /* glsl */`
            float cityInstance = getIndirectIndex( gl_DrawID );
            mat4 batchingMatrix = getBatchingMatrix( cityInstance );
            int cityStateWidth = textureSize( cityPoseStates, 0 ).x;
            int citySlot = int( cityInstance );
            vec4 cityState = texelFetch( cityPoseStates, ivec2( citySlot % cityStateWidth, citySlot / cityStateWidth ), 0 );
            float stepScale = cityState.w < 0.0 ? ${TURN_STRIDE} : 1.0;
            int cityPose = int( vatVertex + cityState.x * abs( cityState.w ) );
            int cityNextPose = int( vatVertex + cityState.y * abs( cityState.w ) );
        `).replace('#include <beginnormal_vertex>', /* glsl */`
            #include <beginnormal_vertex>
            if ( cityState.x >= 0.0 ) objectNormal += stepScale * mix( cityPoseDelta( cityPose + 1 ), cityPoseDelta( cityNextPose + 1 ), cityState.z );
        `).replace('#include <begin_vertex>', /* glsl */`
            #include <begin_vertex>
            if ( cityState.x >= 0.0 ) transformed += stepScale * mix( cityPoseDelta( cityPose ), cityPoseDelta( cityNextPose ), cityState.z );
        `);
    };
    let maxVertices = 8192, maxIndices = 16384, vertices = 0, indices = 0, count = 0, lastCount = 0;
    const pool = new THREE.BatchedMesh(capacity, maxVertices, maxIndices, surface);
    const shapes = new Map<THREE.BufferGeometry, number>();
    const slots: number[] = [];
    pool.sortObjects = false;
    pool.perObjectFrustumCulled = false;
    pool.frustumCulled = false;
    pool.visible = false;
    pool.userData.collidable = false;
    pool.name = 'Городские жители · массовка';
    root.add(pool);

    return {
        mesh: pool,
        get lastSlot() { return count - 1; },
        begin() { count = 0; },
        add(source: THREE.BufferGeometry, transform: THREE.Matrix4, mode: CityMotion, phase: number) {
            if (count >= capacity) return false;
            const model = bake(source);
            if (!model) return false;
            let geometry = shapes.get(source);
            if (geometry === undefined) {
                vertices += model.geometry.getAttribute('position').count;
                indices += model.geometry.index!.count;
                if (vertices > maxVertices || indices > maxIndices) {
                    maxVertices = Math.max(maxVertices, 2 ** Math.ceil(Math.log2(vertices)));
                    maxIndices = Math.max(maxIndices, 2 ** Math.ceil(Math.log2(indices)));
                    pool.setGeometrySize(maxVertices, maxIndices);
                }
                geometry = pool.addGeometry(model.geometry);
                shapes.set(source, geometry);
            }
            const slot = count++;
            const previous = slots[slot];
            if (previous === undefined) pool.addInstance(geometry);
            else if (previous !== geometry) {
                // Mark the multi-draw list dirty even when the visible actor count stays the same.
                pool.setVisibleAt(slot, false);
                pool.setGeometryIdAt(slot, geometry);
            }
            slots[slot] = geometry;
            pool.setVisibleAt(slot, true);
            pool.setMatrixAt(slot, transform);
            const { first, next, blend } = crowdPoseSample(mode, phase);
            states[slot * 4] = first;
            states[slot * 4 + 1] = next;
            states[slot * 4 + 2] = blend;
            // A negative stride marks a short turning step without another texture fetch.
            states[slot * 4 + 3] = mode === 'turn' ? -model.stride : model.stride;
            return true;
        },
        end() {
            for (let slot = count; slot < lastCount; slot++) pool.setVisibleAt(slot, false);
            lastCount = count;
            pool.userData.cityCount = count;
            pool.visible = count > 0;
            if (count) {
                if (atlasDirty && atlas) {
                    atlas.texture.needsUpdate = true;
                    atlasDirty = false;
                }
                stateTexture.needsUpdate = true;
            }
        },
        dispose() {
            pool.removeFromParent();
            pool.dispose();
            surface.dispose();
            stateTexture.dispose();
        },
    };
}
