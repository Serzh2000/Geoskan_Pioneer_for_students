import { createPerson, poseNow } from '../world/actors.js';
import { setCommonMeta } from './obstacles/utils.js';
/**
 * Модуль генерации объектов окружения (препятствий).
 * Экспортирует функции для настройки сцены и добавления объектов.
 */
// Every raycast against the environment (rangefinder, markers, editor picks) goes through this: see the file for why.
import '../scene/core/fast-raycast.js';
import * as THREE from 'three';
import { fixedMapView, setFixedMapForView } from '../scene/core/ground-overview.js';
import { createPreparedKudrovo, createPreparedPetersburg } from './kudrovo/loader.js';
import { MAP_TYPE } from './kudrovo/plan.js';
import { PETERSBURG_MAP } from './petersburg-datum.js';
import { isFixedCityMap } from './city-maps.js';
export { isFixedCityMap } from './city-maps.js';
import { setupLights } from './lights.js';
import { createGround } from './ground.js';
import { OBJECT_TYPE } from '../shared/object-types.js';
import { createTrainingTerrain } from './training/mesh.js';
import { TRAINING_PROFILES, type TrainingProfile } from './training/layout.js';
import { landscapeFogDensity } from '../world/atmosphere-model.js';
import {
    createArenaControlStationMesh,
    createArenaHeliportMesh,
    createArenaHillClusterMesh,
    createArenaSpaceMesh,
    createApartmentBuildingMesh,
    createAprilTagMarkerMesh,
    createAprilTagMarkerMapMesh,
    createArucoMarkerMesh,
    createArucoMarkerMapMesh,
    createCargoMesh,
    createChargeStationMesh,
    createFirTreeMesh,
    createForestPatchMesh,
    createFlagMesh,
    createFpvCubeMesh,
    updateFpvCubeHeight,
    createGateMesh,
    createGeoskanArenaPreset,
    createHillMesh,
    createLightTowerMesh,
    createLocusBeaconMesh,
    createObstacles,
    createPylonMesh,
    createRaceTrackPreset,
    createRailwayMesh,
    createResidentialPreset,
    createRoadMesh,
    createSettlementMesh,
    createStartPositionMesh,
    createStyledLandingPad,
    createTransportMesh,
    updateApartmentBuildingMetadata,
    createVideoTowerMesh,
    createVehicleMesh,
    SceneObjectOptions,
    ScenePathPoint,
    snapMarkerToSurface,
    updateLinearFeaturePoints,
    updateMarkerValue
} from './obstacles.js';

export let envGroup: THREE.Group;
export const sceneReplacements = new EventTarget();
let activeTerrain: THREE.Group | null = null;

/** Полигон, к которому привязаны освещение и живой мир. */
export function activeTrainingTerrain(): THREE.Group | null {
    return activeTerrain;
}

export function activeSceneLandscape(): THREE.Object3D | null {
    return envGroup?.children.find(child => isFixedCityMap(child.userData.presetName)) ?? activeTrainingTerrain();
}

export function createSceneObjectByType(type: string, options: SceneObjectOptions = {}) {
    let obj: THREE.Object3D | undefined;
    if (type === MAP_TYPE) obj = createPreparedKudrovo();
    else if (type === PETERSBURG_MAP) obj = createPreparedPetersburg();
    else if (type.startsWith('training-') && TRAINING_PROFILES.includes(type.slice(9) as TrainingProfile)) {
        const profile = type.slice(9) as TrainingProfile;
        if (options.trainingPlan && options.trainingPlan.profile !== profile) return null;
        obj = createTrainingTerrain(profile, options.trainingSeed, options.trainingSize, options.trainingPlan);
    }
    else if (type === 'gate') obj = createGateMesh();
    else if (type === 'fpv-cube') obj = createFpvCubeMesh(options.fpvCubeHeight);
    else if (type === 'pylon') obj = createPylonMesh();
    else if (type === 'flag') obj = createFlagMesh();
    else if (type === 'building') obj = createApartmentBuildingMesh(options);
    else if (type === 'aruco') obj = createArucoMarkerMesh(options.value || '0', options.markerDictionary);
    else if (type === 'apriltag') obj = createAprilTagMarkerMesh(options.value || '0', options.markerDictionary);
    else if (type === 'aruco-map') obj = createArucoMarkerMapMesh(options.markerDictionary, options.markerMap);
    else if (type === 'apriltag-map') obj = createAprilTagMarkerMapMesh(options.markerDictionary, options.markerMap);
    else if (type === 'road') obj = createRoadMesh(options);
    else if (type === 'rail') obj = createRailwayMesh(options);
    else if (type === 'hill') obj = createHillMesh();
    else if (type === 'arena-hills') obj = createArenaHillClusterMesh();
    else if (type === 'tree') obj = createFirTreeMesh();
    else if (type === 'forest-patch') obj = createForestPatchMesh();
    else if (type === 'settlement') obj = createSettlementMesh();
    else if (type === 'transport') obj = createTransportMesh();
    else if (type === 'car') obj = createVehicleMesh('car', options.vehicle);
    else if (type === 'train') obj = createVehicleMesh('train', options.vehicle);
    else if (type === 'example-person') {
        const handsUp = options.value === 'handsUp';
        const person = createPerson('civilian', handsUp ? 43 : 29);
        person.motion.init = false;
        poseNow(person, handsUp ? 'handsUp' : 'idle', 0);
        obj = setCommonMeta(person.root, 'Учебный пешеход', { value: handsUp ? 'handsUp' : '', collidableRadius: .22 });
    }
    else if (type === 'cargo') obj = createCargoMesh();
    else if (type === 'start-position') obj = createStartPositionMesh(options.value || '1');
    else if (type === 'heliport') obj = createArenaHeliportMesh();
    else if (type === 'charge-station') obj = createChargeStationMesh();
    else if (type === 'locus-beacon') obj = createLocusBeaconMesh();
    else if (type === 'light-tower') obj = createLightTowerMesh();
    else if (type === 'video-tower') obj = createVideoTowerMesh();
    else if (type === 'control-station') obj = createArenaControlStationMesh();
    else if (type === 'arena-space') obj = createArenaSpaceMesh();
    else if (type === 'pad-h') obj = createStyledLandingPad('H', '#2563eb');
    else if (type === 'pad-charge') obj = createStyledLandingPad('⚡', '#475569');
    else if (type === 'preset-race-track') obj = createRaceTrackPreset();
    else if (type === 'preset-residential') obj = createResidentialPreset();
    else if (type === 'preset-geoskan-arena') obj = createGeoskanArenaPreset();
    return obj || null;
}

export function setupEnvironment(scene: THREE.Scene) {
    const sunlight = setupLights(scene);

    const environment = new THREE.Group();
    envGroup = environment;
    activeTerrain = null;
    scene.add(environment);
    environment.addEventListener('childadded', ({ child }) => {
        if (environment === envGroup && child instanceof THREE.Group && child.userData.trainingLayout) activeTerrain = child;
    });
    environment.addEventListener('childremoved', ({ child }) => {
        if (environment !== envGroup || child !== activeTerrain) return;
        activeTerrain = null;
        for (let i = environment.children.length - 1; i >= 0; i--) {
            const candidate = environment.children[i];
            if (candidate instanceof THREE.Group && candidate.userData.trainingLayout) {
                activeTerrain = candidate;
                break;
            }
        }
    });

    createGround(scene, envGroup);
    createObstacles(envGroup);
    // Presets supply their own layout; the empty-scene dressing must not cut through it.
    const syncDefaultDressing = () => {
        const city = envGroup.children.find(child => child.visible && isFixedCityMap(child.userData.presetName));
        setFixedMapForView(scene, city);
        const view = fixedMapView(scene);
        if (typeof document !== 'undefined') {
            const credit = document.getElementById?.('kudrovo-attribution');
            if (credit) credit.hidden = city?.userData.presetName !== MAP_TYPE;
            const petersburg = document.getElementById?.('petersburg-attribution');
            if (petersburg) petersburg.hidden = city?.userData.presetName !== PETERSBURG_MAP;
            const chooser = document.getElementById?.('petersburg-district-controls');
            const select = document.getElementById?.('petersburg-district-view') as HTMLSelectElement | null;
            if (chooser && select) {
                chooser.hidden = city?.userData.presetName !== PETERSBURG_MAP;
                if (!chooser.hidden && city) {
                    const places = city.userData.districtViews as {name:string;point:[number,number]}[];
                    select.replaceChildren(new Option('Выберите район', ''), ...places.map((p,i)=>new Option(p.name,String(i))));
                    select.onchange = async () => {
                        if (!select.value) return;
                        const place=places[Number(select.value)];
                        const { focusCityLocation }=await import('../scene/core/scene-init.js');
                        if(city.parent===envGroup && place) focusCityLocation(city,place.point);
                    };
                } else select.onchange = null;
            }
        }
        const hasPreset = envGroup.children.some(child => Boolean(child.userData.presetName));
        // Arena haze must scale with the landscape, or a full-map overview becomes opaque.
        const landscapeSize = Math.max(30, view?.reach ?? 0, ...envGroup.children.filter(child => child.visible)
            .map(child => Number(child.userData.trainingLayout?.size) || 0));
        if (scene.fog instanceof THREE.FogExp2) scene.fog.density = landscapeFogDensity(landscapeSize);
        const lightScale = landscapeSize / 30;
        sunlight.position.set(-6 * lightScale, -4 * lightScale, 12 * lightScale);
        const shadowExtent = landscapeSize > 30 ? landscapeSize * .75 : 14;
        Object.assign(sunlight.shadow.camera, { left: -shadowExtent, right: shadowExtent,
            top: shadowExtent, bottom: -shadowExtent, far: Math.max(100, landscapeSize * 3) });
        sunlight.shadow.camera.updateProjectionMatrix();
        for (const child of envGroup.children) {
            if (child.userData.defaultArenaFrame) child.visible = !hasPreset;
            if (child.userData.type === OBJECT_TYPE.GROUND) {
                child.visible = !city;
                child.children.forEach(decoration => { decoration.visible = !hasPreset; });
            }
        }
    };
    envGroup.addEventListener('childadded', syncDefaultDressing);
    envGroup.addEventListener('childremoved', syncDefaultDressing);
}

export function addObjectToScene(type: string, camera?: THREE.Camera | null, options: SceneObjectOptions = {},
    beforeAttach?: (object: THREE.Object3D) => void) {
    if (!envGroup) return null;
    const obj = createSceneObjectByType(type, options);
    
    if (obj) {
        if (obj.userData.presetName) {
            const stampComponents = (parent: THREE.Object3D) => {
                const ids: string[] = [];
                parent.children.forEach((child, index) => {
                    // Old scene files address children by their original mesh index.
                    child.userData.legacyPresetSlot = index;
                    if (!child.userData.type || !child.userData.draggable) return;
                    child.userData.presetObjectId ??= JSON.stringify([child.userData.type, child.userData.label ?? '', ...child.position.toArray()]);
                    ids.push(child.userData.presetObjectId);
                    stampComponents(child);
                });
                if (ids.length) parent.userData.presetObjectIds = ids;
            };
            stampComponents(obj);
        }
        let pos = new THREE.Vector3(0, 0, 0);
        if (camera && !obj.userData.presetName) {
            const dir = new THREE.Vector3();
            camera.getWorldDirection(dir);
            dir.multiplyScalar(5);
            pos = camera.position.clone().add(dir);
        }
        obj.position.set(pos.x, pos.y, 0);
        beforeAttach?.(obj);
        envGroup.add(obj);
        snapMarkerToSurface(obj, envGroup.children);
        return obj;
    }
    return null;
}

export function updateSceneObjectValue(
    object: THREE.Object3D,
    params: { value?: string; markerDictionary?: string; floors?: number; fpvCubeHeight?: number; building?: SceneObjectOptions['building'] }
) {
    if (object.userData?.type === OBJECT_TYPE.FPV_CUBE) {
        return params.fpvCubeHeight !== undefined && updateFpvCubeHeight(object, params.fpvCubeHeight);
    }
    if (object.userData?.type === OBJECT_TYPE.BUILDING) {
        return updateApartmentBuildingMetadata(object, {
            value: params.value,
            floors: params.floors,
            building: params.building
        });
    }
    return updateMarkerValue(object, { value: params.value, dictionaryId: params.markerDictionary });
}

export function updateSceneObjectPoints(object: THREE.Object3D, points: ScenePathPoint[]) {
    return updateLinearFeaturePoints(object, points);
}
