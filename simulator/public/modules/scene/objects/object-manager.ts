import * as THREE from 'three';
import { log } from '../../shared/logging/logger.js';
import { transformControl, controls, droneMeshes, selectedObject, multiSelectedObjects, toggleMultiSelectObject } from '../core/scene-init.js';
import { drones, currentDroneId } from '../../core/state.js';
import { activeSceneLandscape, envGroup, addObjectToScene, isFixedCityMap, sceneReplacements, updateSceneObjectPoints, updateSceneObjectValue } from '../../environment/index.js';
import { randomTrainingSeed } from '../../environment/training/layout.js';
import { MarkerMapOptions, SceneObjectOptions, ScenePathPoint, updateMarkerMapSettings } from '../../environment/obstacles.js';
import { handleDeselection } from '../interaction/selection.js';
import { handleSelection, updateObjectSelectionVisuals } from '../interaction/input.js';
import { findSceneObjectById, isTransformableObject, normalizePoints, parsePointsText } from './object-catalog.js';
import { OBJECT_TYPE } from '../../shared/object-types.js';
import type { RotationAxis, TransformMode } from './object-transform.js';
import { activateTransformMode, getActiveTransformMode, resetSelectedObjectToInitialTransform, rotateSelectedObjectByDegrees } from './object-transform.js';
import { finishLinearFeatureEditing, isLinearFeatureEditingActive, startLinearFeatureEditing } from '../interaction/linear-editing.js';
import { placeNewObject } from './placement.js';
import {
    detachObjectFromGroupPreservingWorldTransform,
    disposeObjectHierarchyResources,
    getViewportCenterSelectionPoint,
    isDroneSceneObject,
    moveObjectIntoGroupPreservingWorldTransform
} from './object-manager-support.js';

export function groupObjects() {
    if (multiSelectedObjects.length < 2) {
        log('Для группировки нужно выбрать хотя бы два объекта: Ctrl+щелчок в списке или Shift+щелчок в сцене', 'warn');
        return false;
    }

    if (multiSelectedObjects.some(obj => obj.userData.worldBounds || obj.userData.trainingLayout)) {
        log('Учебный полигон должен оставаться отдельным объектом сцены', 'warn');
        return false;
    }

    const group = new THREE.Group();
    group.name = `Группа (${multiSelectedObjects.length})`;
    group.userData.type = OBJECT_TYPE.GROUP;
    group.userData.draggable = true;

    // Вычисляем центр группы
    const center = new THREE.Vector3();
    multiSelectedObjects.forEach(obj => center.add(obj.position));
    center.divideScalar(multiSelectedObjects.length);
    group.position.copy(center);

    // Добавляем объекты в группу
    multiSelectedObjects.forEach(obj => {
        updateObjectSelectionVisuals(obj, false);
        moveObjectIntoGroupPreservingWorldTransform(obj, group, center);
    });

    if (envGroup) envGroup.add(group);
    
    handleDeselection();
    const viewportCenter = getViewportCenterSelectionPoint();
    handleSelection(group, viewportCenter.x, viewportCenter.y, false);
    log(`Объекты объединены в группу`, 'success');
    return true;
}

export function ungroupObject(targetGroup?: THREE.Object3D) {
    const group = targetGroup || selectedObject;
    if (!group || group.userData.type !== OBJECT_TYPE.GROUP) {
        log('Выбранный объект не является группой', 'warn');
        return false;
    }

    const children = [...group.children];
    children.forEach(obj => {
        if (envGroup) detachObjectFromGroupPreservingWorldTransform(obj, envGroup);
    });

    group.removeFromParent();
    handleDeselection();
    log(`Группа расформирована`, 'info');
    return true;
}

window.groupObjects = groupObjects;
window.ungroupObject = ungroupObject;
export {
    findSceneObjectById,
    isTransformableObject,
    listSceneObjects,
    normalizePoints,
    parsePointsText
} from './object-catalog.js';
export {
    rotateSelectedObjectByDegrees,
    resetSelectedObjectToInitialTransform,
    setSelectedObjectTransform,
    activateTransformMode
} from './object-transform.js';

export function getSelectedSceneObjectId() {
    return selectedObject ? selectedObject.uuid : null;
}

export function clearSceneSelection() {
    handleDeselection();
}

export function selectSceneObjectById(id: string) {
    const obj = findSceneObjectById(id);
    if (!obj) return false;
    if (isLinearFeatureEditingActive() && !isLinearFeatureEditingActive(id)) {
        finishLinearFeatureEditing(true);
    }
    handleSelection(obj, window.innerWidth / 2, window.innerHeight / 2, false);
    return true;
}

// Same Ctrl+click multi-select interaction.ts's onPointerUp gives the 3D
// viewport, exposed by id for the scene-manager list rows.
export function toggleMultiSelectObjectById(id: string) {
    const obj = findSceneObjectById(id);
    if (!obj || (!isDroneSceneObject(obj, droneMeshes) && !isTransformableObject(obj))) return false;
    toggleMultiSelectObject(obj);
    multiSelectedObjects.forEach((selected) => updateObjectSelectionVisuals(selected, true));
    return true;
}

export function focusSceneObjectById(id: string) {
    const obj = findSceneObjectById(id);
    if (!obj) return false;
    if (isLinearFeatureEditingActive() && !isLinearFeatureEditingActive(id)) {
        finishLinearFeatureEditing(true);
    }
    handleSelection(obj, window.innerWidth / 2, window.innerHeight / 2, false, true);
    return true;
}

export function setSceneObjectTransformMode(mode: TransformMode, id?: string) {
    const target = id ? findSceneObjectById(id) : selectedObject;
    if (!target) return false;
    if (!selectedObject || selectedObject.uuid !== target.uuid) {
        handleSelection(target, window.innerWidth / 2, window.innerHeight / 2, false);
    }
    return activateTransformMode(mode, target);
}

export function getSceneObjectTransformMode() {
    return getActiveTransformMode();
}

export function rotateSelectedSceneObjectByDegrees(axis: RotationAxis, angle: number) {
    return rotateSelectedObjectByDegrees(axis, angle);
}

export function resetSelectedSceneObjectTransform() {
    return resetSelectedObjectToInitialTransform();
}

export function deleteSceneObjectById(id: string) {
    const obj = findSceneObjectById(id);
    const isDrone = isDroneSceneObject(obj, droneMeshes);
    if (!obj || isDrone) return false;
    const viewportCenter = getViewportCenterSelectionPoint();
    handleSelection(obj, viewportCenter.x, viewportCenter.y, false);
    deleteSelectedObject();
    return true;
}

export function resetDroneToOrigin() {
    const currentDrone = droneMeshes[currentDroneId];
    if (!currentDrone) return false;
    const droneState = drones[currentDroneId];
    
    if (drones[currentDroneId].running) {
        log('Нельзя вернуть дрон в начало во время выполнения скрипта', 'warn');
        return false;
    }
    
    droneState.pos = { x: 0, y: 0, z: 0 };
    droneState.orientation = { roll: 0, pitch: 0, yaw: 0 };
    droneState.vel = { x: 0, y: 0, z: 0 };
    droneState.target_alt = 0;
    droneState.target_pos = { x: 0, y: 0, z: 0 };
    droneState.target_yaw = 0;
    droneState.pendingLocalPoint = false;
    droneState.pendingLocalPointSource = null;
    droneState.pendingLocalPointTarget = null;
    currentDrone.position.set(0, 0, 0);
    currentDrone.rotation.set(0, 0, 0, 'ZYX');
    log(`Дрон ${currentDroneId} возвращен в начало системы координат`, 'success');
    
    if (selectedObject === currentDrone && transformControl) {
        transformControl.detach();
        transformControl.attach(currentDrone);
    }
    return true;
}

export function deleteSelectedObject() {
    const isDrone = isDroneSceneObject(selectedObject, droneMeshes);
    
    if (selectedObject && !isDrone) {
        const obj = selectedObject;
        if (isLinearFeatureEditingActive(obj.uuid)) finishLinearFeatureEditing(true);
        handleDeselection();

        disposeObjectHierarchyResources(obj);
        obj.removeFromParent();
        log('Объект удален', 'info');
    }
}

export function startSelectedLinearObjectEditing() {
    return startLinearFeatureEditing(selectedObject);
}

export function finishSelectedLinearObjectEditing(commit = true) {
    if (!isLinearFeatureEditingActive()) return false;
    return finishLinearFeatureEditing(commit);
}

export function isSelectedLinearObjectEditingActive(id?: string) {
    return isLinearFeatureEditingActive(id);
}

export function duplicateObject() {
    const isDrone = isDroneSceneObject(selectedObject, droneMeshes);

    if (selectedObject && !isDrone) {
        if (selectedObject.userData.trainingLayout || selectedObject.userData.worldBounds) {
            log('Учебный полигон можно заменить через панель расстановки', 'warn');
            return;
        }
        const clone = selectedObject.clone();
        clone.position.x += 1;
        clone.position.y += 1;
        if (envGroup) envGroup.add(clone);
        
        handleDeselection();
        const viewportCenter = getViewportCenterSelectionPoint();
        handleSelection(clone, viewportCenter.x, viewportCenter.y, false, false);
        log('Объект дублирован', 'success');
    }
}

export type AddObjectOptions = {
    trainingSeed?: number;
    trainingPlan?: SceneObjectOptions['trainingPlan'];
    replaceTraining?: boolean;
    /** A scene-file replacement keeps the old landscape until every new object is ready. */
    stagingSceneFile?: boolean;
    value?: string;
    markerDictionary?: string;
    pointsText?: string;
    /** Road/railway points in the object's own space (takes precedence over pointsText). */
    points?: ScenePathPoint[];
    closed?: boolean;
    floors?: number;
    fpvCubeHeight?: number;
    markerMap?: MarkerMapOptions;
    vehicle?: SceneObjectOptions['vehicle'];
    building?: SceneObjectOptions['building'];
};

export function addObject(type: string, options: AddObjectOptions = {}): string | null {
    const isMap = isFixedCityMap(type) || type.startsWith('training-');
    const previous = isMap && !options.stagingSceneFile ? activeSceneLandscape() : null;
    if (previous && !options.replaceTraining) {
        log('На сцене уже есть учебный полигон. Используйте «Заменить карту».', 'warn');
        return null;
    }
    const parsedPoints = options.pointsText ? parsePointsText(options.pointsText) : [];
    const objectOptions: SceneObjectOptions = {
        trainingSeed: options.trainingSeed ?? (type.startsWith('training-') && !options.trainingPlan ? randomTrainingSeed() : undefined),
        trainingPlan: options.trainingPlan,
        value: options.value,
        markerDictionary: options.markerDictionary,
        floors: options.floors,
        fpvCubeHeight: options.fpvCubeHeight,
        points: options.points && options.points.length >= 2 ? options.points : parsedPoints.length >= 2 ? parsedPoints : undefined,
        markerMap: options.markerMap,
        vehicle: options.vehicle,
        building: options.building,
        closed: options.closed
    };
    const obj = addObjectToScene(type, controls?.camera || null, objectOptions, previous ? replacement => {
        if (!isFixedCityMap(type) && !isFixedCityMap(previous.userData.presetName)) {
            replacement.position.copy(previous.position);
            replacement.quaternion.copy(previous.quaternion);
            replacement.scale.copy(previous.scale);
        }
        deleteSceneObjectById(previous.uuid);
    } : undefined);
    if (obj) {
        // addObjectToScene puts the pivot at z = 0, which buries centred
        // models and lays decals flush with the ground: stand the bottom on
        // the surface instead. A scene import overwrites this right after
        // with the saved transform, so saved scenes load as before.
        if (!previous && !isFixedCityMap(type)) placeNewObject(obj, null);
        handleDeselection();
        const viewportCenter = getViewportCenterSelectionPoint();
        handleSelection(obj, viewportCenter.x, viewportCenter.y, false, false);
        if (isMap && !options.stagingSceneFile) sceneReplacements.dispatchEvent(new Event('change'));
        log(`Добавлен объект: ${obj.userData?.type || obj.name}`, 'success');
        return obj.uuid;
    }

    log(`Не удалось добавить объект типа "${type}"`, 'warn');
    return null;
}

export function updateSelectedSceneObject(params: { value?: string; markerDictionary?: string; pointsText?: string; floors?: number; fpvCubeHeight?: number }) {
    if (!selectedObject || selectedObject.userData?.draggable === false) return false;

    let updated = false;
    if ((params.value !== undefined || params.markerDictionary !== undefined) && selectedObject.userData?.supportsValue) {
        updated = updateSceneObjectValue(selectedObject, {
            value: params.value,
            markerDictionary: params.markerDictionary,
            floors: params.floors
        }) || updated;
    } else if (params.floors !== undefined && selectedObject.userData?.type === OBJECT_TYPE.BUILDING) {
        updated = updateSceneObjectValue(selectedObject, {
            floors: params.floors
        }) || updated;
    } else if (params.fpvCubeHeight !== undefined && selectedObject.userData?.type === OBJECT_TYPE.FPV_CUBE) {
        updated = updateSceneObjectValue(selectedObject, {
            fpvCubeHeight: params.fpvCubeHeight
        }) || updated;
    }

    if (params.pointsText !== undefined && selectedObject.userData?.supportsPoints) {
        const points = parsePointsText(params.pointsText);
        if (points.length < 2) {
            log('Для дороги или рельс нужно минимум 2 точки', 'warn');
            return false;
        }
        updated = updateSceneObjectPoints(selectedObject, points) || updated;
    }

    if (updated) {
        const viewportCenter = getViewportCenterSelectionPoint();
        handleSelection(selectedObject, viewportCenter.x, viewportCenter.y, false);
        log('Параметры объекта обновлены', 'success');
    }

    return updated;
}

/*
 * Applies marker settings from the right-click settings popover
 * (ui/marker-settings) to one specific marker or marker map - not
 * necessarily the selected one. Maps are rebuilt in place.
 */
export function updateMarkerObjectSettings(
    object: THREE.Object3D,
    params: { value?: string; markerDictionary?: string; markerMap?: MarkerMapOptions }
): boolean {
    const updated = object.userData?.isMarkerMap
        ? updateMarkerMapSettings(object, { dictionaryId: params.markerDictionary, options: params.markerMap })
        : updateSceneObjectValue(object, { value: params.value, markerDictionary: params.markerDictionary });
    if (!updated) return false;
    // Fresh child meshes don't carry the selection tint or fit the old box.
    if (selectedObject === object) updateObjectSelectionVisuals(object, true);
    window.updateSceneManager?.();
    return true;
}

export function appendPointToSelectedLinearObject() {
    if (!selectedObject || !selectedObject.userData?.supportsPoints) return false;

    const points = normalizePoints(selectedObject.userData?.points);
    if (points.length < 2) return false;

    const last = points[points.length - 1];
    const prev = points[points.length - 2];
    const dir = new THREE.Vector3(last.x - prev.x, last.y - prev.y, last.z - prev.z);
    if (dir.lengthSq() < 0.0001) dir.set(4, 0, 0);
    dir.normalize().multiplyScalar(5);

    points.push({
        x: last.x + dir.x,
        y: last.y + dir.y,
        z: Math.max(0, last.z + dir.z)
    });

    const ok = updateSceneObjectPoints(selectedObject, points);
    if (ok) {
        const viewportCenter = getViewportCenterSelectionPoint();
        handleSelection(selectedObject, viewportCenter.x, viewportCenter.y, false);
        log('В маршрут добавлена новая точка', 'success');
    }
    return ok;
}
