import * as THREE from 'three';
import { createFirTreeMesh, createHillMesh } from '../obstacles/nature.js';
import { createCityBlockMesh, createCityHouseMesh } from '../obstacles/buildings/city-blocks.js';
import { ROOF_COLORS } from '../obstacles/buildings/city-specs.js';
import { createPylonMesh } from '../obstacles/competition.js';
import { createArucoMarkerMesh } from '../obstacles/markers.js';
import { createStyledLandingPad } from '../obstacles/pads.js';
import { collisionBoxBounds, setCommonMeta } from '../obstacles/utils.js';
import { generateTrainingLayout, trainingPropId, TRAINING_PROFILE_LABELS, type TrainingLayout, type TrainingProfile } from './layout.js';
import { createLandscapeAsset, type LandscapeAsset } from './landscape-assets.js';
import { addWorldSurfaces, batchStaticMeshes } from './world-surfaces.js';
import { addWorldVegetation } from './world-vegetation.js';
import { planWorldDetails } from './world-details.js';
import { planTownDetails, createGarageRowMesh } from './town-details.js';
import { createDecalPlan } from './decal-plan.js';
import { buildTerrain, terrainSurface } from './terrain-mesh.js';
import { trainingHeightAt } from './world-plan.js';

const KIT_V2: Record<string, LandscapeAsset> = {
    barn: 'Barn', silo: 'Silo', 'radio-mast': 'RadioMast', containers: 'ContainerStack',
    solar: 'SolarArray', greenhouse: 'Greenhouse', 'bus-stop': 'BusStop', hay: 'HayBales', rocks: 'Rocks',
    church: 'Church', 'gas-station': 'GasStation', 'gantry-crane': 'GantryCrane', hangar: 'Hangar', windsock: 'Windsock', 'power-pylon': 'PowerPylon', 'fire-station': 'FireStation',
    'police-station': 'PoliceStation', school: 'School', hospital: 'Hospital', restaurant: 'Restaurant', mall: 'Mall', office: 'Office', bench: 'Bench', 'cafe-table': 'CafeTable'
};

/** Fixed tower plus a rotor the world runtime spins (userData.spin: rad/s around the hub axis). */
function createTurbine(): THREE.Group {
    const tower = createLandscapeAsset('WindTurbineTower');
    const rotor = createLandscapeAsset('TurbineRotor');
    rotor.position.set(0, -1.65, 19.4);
    rotor.userData = { ...rotor.userData, collidable: false, spin: 1.4 };
    tower.add(rotor);
    tower.userData.type = 'Ветрогенератор';
    return tower;
}

/** Generated rigid props can reject a physics query before visiting their individual meshes. */
function cacheCollisionBounds(prop: THREE.Object3D) {
    if (prop.userData.collisionBounds) return;
    if (prop.userData.collisionBoxes) {
        prop.userData.collisionBounds = collisionBoxBounds(prop.userData.collisionBoxes);
        return;
    }
    let rigid = true;
    prop.traverse(node => {
        if (node !== prop && (node.userData.draggable || node.userData.collisionBoxes)) rigid = false;
    });
    if (!rigid) return;
    const box = new THREE.Box3().setFromObject(prop);
    if (box.isEmpty()) return;
    box.applyMatrix4(prop.matrixWorld.clone().invert());
    prop.userData.collisionBounds = [...box.min.toArray(), ...box.max.toArray()];
}

export function createTrainingTerrain(profile: TrainingProfile = 'field', seed?: number, size?: number, savedPlan?: TrainingLayout): THREE.Group {
    const layout = savedPlan ?? generateTrainingLayout({ profile, seed, size });
    const group = setCommonMeta(new THREE.Group(), `Учебный полигон: ${TRAINING_PROFILE_LABELS[profile]}`, {
        presetName: `training-${profile}`, trainingLayout: layout, collidableRadius: layout.size / 2
    });
    const terrain = buildTerrain(layout);
    const details = new THREE.Group(), plan = createDecalPlan(layout, terrainSurface(terrain));
    planTownDetails(details, layout, plan);
    planWorldDetails(details, layout, plan);
    plan.finish();
    addWorldSurfaces(group, layout, terrain);
    for (const [slot, prop] of layout.objects.entries()) {
        if (prop.type === 'tree' && layout.version === 2) continue;
        const mesh = prop.type === 'wind-turbine' ? createTurbine()
            : prop.type in KIT_V2 ? createLandscapeAsset(KIT_V2[prop.type])
            : prop.type === 'garages' ? createGarageRowMesh(layout.seed + slot)
            : prop.type === 'tree' ? createFirTreeMesh()
            : prop.type === 'hill' ? createHillMesh()
                : prop.type === 'building' ? createCityBlockMesh({ variant: prop.variant, floors: prop.floors, color: prop.color, sections: prop.sections, seed: (layout.seed + slot) % 3 })
                    : prop.type === 'house' ? createCityHouseMesh({ variant: prop.variant, color: prop.color, roofColor: ROOF_COLORS[(slot * 31 + (prop.variant ?? 0)) % ROOF_COLORS.length], seed: (layout.seed + slot) % 6 })
                        : prop.type === 'station' ? createLandscapeAsset('Station')
                            : prop.type === 'warehouse' ? createLandscapeAsset('Warehouse')
                                : prop.type === 'water-tower' ? createLandscapeAsset('WaterTower')
                    : prop.type === 'aruco' ? createArucoMarkerMesh(String(prop.value), 'DICT_6X6_250')
                        : prop.type === 'pad' ? createStyledLandingPad('S', '#2563eb') : createPylonMesh();
        // Плоские предметы (площадка, лист маркера) лежат на 2.5 см выше рельефа:
        // поверхность карты сама приподнята на 6 мм над trainingHeightAt
        // (world-surfaces.ts), и на высоте рельефа площадка уходила под него.
        const ground = trainingHeightAt(layout, prop.x, prop.y);
        const flat = prop.type === 'aruco' || prop.type === 'pad';
        cacheCollisionBounds(mesh);
        mesh.position.set(prop.x, prop.y, flat ? ground + .025 : ground);
        mesh.scale.setScalar(prop.scale);
        mesh.rotation.z = prop.rotation ?? 0;
        mesh.userData.presetSlot = slot;
        // The source position belongs to the saved plan. Editing the mesh or
        // inserting other props cannot change this component's identity.
        mesh.userData.presetObjectId = trainingPropId(prop);
        mesh.userData.label = prop.type === 'aruco' ? `ArUco ${prop.value}` : prop.type === 'pad' ? 'Старт S' : `${mesh.userData.type} ${slot}`;
        group.add(mesh);
    }
    addWorldVegetation(group, layout);
    plan.render();
    for (const detail of [...details.children].reverse()) {
        if (detail instanceof THREE.Group) batchStaticMeshes(detail);
        group.add(detail);
    }
    return group;
}
