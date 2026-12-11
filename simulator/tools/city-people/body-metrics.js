import * as THREE from 'three';

function bodyTriangles(model) {
    const point = new THREE.Vector3();
    const vertices = new Map();
    const parents = [];
    const triangles = [];
    function representative(vertex) {
        while (parents[vertex] !== vertex) {
            parents[vertex] = parents[parents[vertex]];
            vertex = parents[vertex];
        }
        return vertex;
    }
    function register(position) {
        const key = position.toArray().map(value => Math.round(value * 100_000)).join(',');
        if (!vertices.has(key)) {
            vertices.set(key, parents.length);
            parents.push(parents.length);
        }
        return vertices.get(key);
    }
    model.updateWorldMatrix(true, true);
    model.traverse(mesh => {
        if (!mesh.isSkinnedMesh || !mesh.geometry.index) return;
        mesh.skeleton.update();
        const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
        const arms = mesh.skeleton.bones.map(bone =>
            /^(upperarm|lowerarm|forearm|hand|thumb|index|middle|ring|pinky)[_ ]/i.test(bone.name));
        const samples = [];
        for (let i = 0; i < position.count; i++) {
            mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
            let armWeight = 0;
            for (let component = 0; component < skinIndex.itemSize; component++) {
                if (arms[skinIndex.getComponent(i, component)]) armWeight += skinWeight.getComponent(i, component);
            }
            samples.push({ point: point.clone(), id: register(point), armWeight });
        }
        const index = mesh.geometry.index;
        for (let i = 0; i < index.count; i += 3) {
            const a = samples[index.getX(i)], b = samples[index.getX(i + 1)], c = samples[index.getX(i + 2)];
            parents[representative(b.id)] = representative(a.id);
            parents[representative(c.id)] = representative(a.id);
            triangles.push([a, b, c]);
        }
    });
    // Blender joins the props to the skinned body object. Their disconnected
    // triangle components remain distinguishable across UV and material splits.
    const components = new Map();
    for (const triangle of triangles) {
        const id = representative(triangle[0].id);
        if (!components.has(id)) components.set(id, []);
        components.get(id).push(triangle);
    }
    return [...components.values()].sort((a, b) => b.length - a.length)[0] ?? [];
}

function section(triangles, level) {
    const points = [];
    for (const face of triangles) {
        for (let i = 0; i < 3; i++) {
            const { point: a, armWeight: left } = face[i];
            const { point: b, armWeight: right } = face[(i + 1) % 3];
            if ((a.y > level) === (b.y > level)) continue;
            const fraction = (level - a.y) / (b.y - a.y);
            if (THREE.MathUtils.lerp(left, right, fraction) > .48) continue;
            points.push(a.clone().lerp(b, fraction));
        }
    }
    return points;
}

function dimensions(points, name) {
    if (points.length < 4) throw new Error(`The body surface does not intersect ${name}`);
    const box = new THREE.Box3().setFromPoints(points);
    const { x, z } = box.getSize(new THREE.Vector3());
    return { width: x, depth: z };
}

export function measureBody(model, height) {
    const triangles = bodyTriangles(model);
    const jointY = name => {
        const joint = model.getObjectByName(name);
        if (!joint) throw new Error(`Missing measurement joint ${name}`);
        return joint.getWorldPosition(new THREE.Vector3()).y;
    };
    const hips = jointY('pelvis'), upperLeg = jointY('thigh_r'), calf = jointY('calf_r');
    const spine = jointY('spine_01'), ribs = jointY('spine_02'), shoulder = jointY('upperarm_r');
    const levels = {
        thigh: THREE.MathUtils.lerp(upperLeg, calf, .25),
        pelvis: hips - .035 * (height / 1.70),
        waist: THREE.MathUtils.lerp(spine, ribs, .38),
        shoulders: shoulder - .055 * (height / 1.70)
    };
    const upperThighs = section(triangles, levels.thigh);
    const dimensionsAt = Object.fromEntries(Object.entries(levels).map(([name, y]) =>
        [name, dimensions(name === 'thigh' ? upperThighs : section(triangles, y), name)]));
    const thigh = [-1, 1].map(side => dimensions(upperThighs.filter(point => side * point.x > 0), 'upper thigh'));
    const rounded = value => Number(value.toFixed(5));
    const perLeg = { width: (thigh[0].width + thigh[1].width) / 2, depth: (thigh[0].depth + thigh[1].depth) / 2 };
    return Object.fromEntries(Object.entries({ ...dimensionsAt, perLeg }).map(([name, size]) => [name,
        { width: rounded(size.width), depth: rounded(size.depth),
            relativeWidth: rounded(size.width / height), relativeDepth: rounded(size.depth / height) }]));
}
