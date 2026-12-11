import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { nearestStation, prepareTrack, segmentAt, trackPoint } from './behavior-geometry.js';
import type { BehaviorSignal } from './behavior-pilot.js';
import type { PilotSite } from './behavior-site.js';

const ROAD_COLORS = { red: 0xff362d, amber: 0xffbe24, green: 0x31ee83 };
const WALK_COLORS = { wait: 0xff3c32, walk: 0x38f394 };

export function createPilotSignals(parent: THREE.Group, site: PilotSite) {
    const group = new THREE.Group();
    group.name = 'Регулируемый переход';
    group.userData.collidable = false;
    parent.add(group);
    const buffers = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const steel = new THREE.MeshStandardMaterial({ color: 0x5d666c, metalness: .36, roughness: .64 });
    const housing = new THREE.MeshStandardMaterial({ color: 0x292d2e, roughness: .8 });
    const lensBase = new THREE.MeshBasicMaterial({ color: 0x161a1c });
    function lightsFor<T extends string>(colors: Record<T, number>) {
        return (Object.keys(colors) as T[]).map(state => ({ state, bright: colors[state],
            dark: new THREE.Color(colors[state]).multiplyScalar(.085).getHex(),
            lens: new THREE.MeshBasicMaterial({ toneMapped: false }) }));
    }
    const roadLights = lightsFor(ROAD_COLORS), walkLights = lightsFor(WALK_COLORS);
    const track = prepareTrack(site.vehicle), at = nearestStation(track, site.center).s;
    const heading = track.bearings[segmentAt(track, at)];
    const c = Math.cos(heading), s = Math.sin(heading);
    const basis = trackPoint(track, at);

    function mesh(origin: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) {
        origin.updateWorldMatrix(true, false);
        geometry.translate(x, y, z).applyMatrix4(origin.matrixWorld);
        const parts = buffers.get(material) ?? [];
        parts.push(geometry);
        buffers.set(material, parts);
    }

    for (const side of [-1, 1]) {
        const edge = side * (track.width / 2 + .59), approach = side * (site.crossing.width / 2 + 1.12);
        const pole = new THREE.Group();
        pole.position.set(basis.x - s * edge + c * approach, basis.y + c * edge + s * approach, 0);
        mesh(pole, new THREE.CylinderGeometry(.062, .073, 3.47, 10).rotateX(Math.PI / 2), steel, 0, 0, 1.735);
        mesh(pole, new THREE.CylinderGeometry(.114, .128, .21, 10).rotateX(Math.PI / 2), steel, 0, 0, .105);

        const driver = new THREE.Group();
        driver.rotation.z = heading + (side < 0 ? Math.PI : 0);
        pole.add(driver);
        mesh(driver, new THREE.BoxGeometry(.21, .34, .91), housing, .12, 0, 2.93);
        mesh(driver, new THREE.BoxGeometry(.03, .43, 1.01), housing, .235, 0, 2.93);
        roadLights.forEach(({ lens }, index) => {
            const z = 3.20 - index * .265;
            mesh(driver, new THREE.CylinderGeometry(.104, .104, .06, 16).rotateZ(Math.PI / 2), lensBase, .275, 0, z);
            mesh(driver, new THREE.CylinderGeometry(.090, .090, .024, 16).rotateZ(Math.PI / 2), lens, .305, 0, z);
        });

        const walk = new THREE.Group();
        walk.rotation.z = Math.atan2(site.center[1] - pole.position.y, site.center[0] - pole.position.x);
        pole.add(walk);
        mesh(walk, new THREE.BoxGeometry(.23, .37, .71), housing, .12, 0, 1.93);
        walkLights.forEach(({ state, lens }, index) => {
            const z = 2.09 - index * .32, walking = state === 'walk';
            mesh(walk, new THREE.BoxGeometry(.02, .275, .275), lensBase, .242, 0, z);
            mesh(walk, new THREE.CircleGeometry(.030, 10).rotateY(Math.PI / 2), lens, .255, 0, z + .079);
            mesh(walk, new THREE.BoxGeometry(.013, .045, .097).rotateX(walking ? -.23 : 0), lens, .257, 0, z + .016);
            for (const sign of [-1, 1]) {
                mesh(walk, new THREE.BoxGeometry(.013, .021, .080).rotateX(sign * (walking ? -.69 : -.20)), lens,
                    .259, sign * (walking ? .035 : .026), z + .010);
                mesh(walk, new THREE.BoxGeometry(.013, .024, .094).rotateX(sign * (walking ? .57 : .09)), lens,
                    .259, sign * (walking ? .024 : .016), z - .061);
            }
        });
    }

    const models = [...buffers].map(([material, parts]) => {
        const model = new THREE.Mesh(mergeGeometries(parts)!, material);
        model.castShadow = material === housing || material === steel;
        const vehicle = roadLights.find(item => item.lens === material);
        const pedestrian = walkLights.find(item => item.lens === material);
        if (vehicle) model.userData.vehicleSignal = vehicle.state;
        if (pedestrian) model.userData.pedestrianSignal = pedestrian.state;
        for (const part of parts) part.dispose();
        group.add(model);
        return model;
    });

    let vehicle: BehaviorSignal['vehicle'] | undefined, pedestrian: BehaviorSignal['pedestrian'] | undefined;
    return {
        update(signal: BehaviorSignal) {
            if (vehicle !== signal.vehicle) {
                vehicle = signal.vehicle;
                for (const item of roadLights) item.lens.color.setHex(item.state === vehicle ? item.bright : item.dark);
            }
            if (pedestrian !== signal.pedestrian) {
                pedestrian = signal.pedestrian;
                for (const item of walkLights) item.lens.color.setHex(item.state === pedestrian ? item.bright : item.dark);
            }
            group.userData.signal = signal;
        },
        dispose() {
            group.removeFromParent();
            for (const model of models) model.geometry.dispose();
            steel.dispose(); housing.dispose(); lensBase.dispose();
            for (const item of [...roadLights, ...walkLights]) item.lens.dispose();
        },
    };
}
