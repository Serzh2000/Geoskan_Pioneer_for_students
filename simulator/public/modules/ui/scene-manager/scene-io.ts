import { isKudrovoPrepared } from '../../environment/kudrovo/loader.js';
import { restoreFpvCubeSize } from '../../shared/drone-scale.js';
import { OBJECT_TYPE } from '../../shared/object-types.js';
import type { UICallbacks } from '../index.js';
import type { VehicleConfig } from '../../environment/obstacles.js';
import { updateMarkerMapSettings } from '../../environment/obstacles.js';
import { sceneReplacements, updateSceneObjectPoints, updateSceneObjectValue } from '../../environment/index.js';
import { findSceneObjectById, formatPoints, normalizePoints, parsePointsText } from '../../scene/objects/object-catalog.js';
import type { Object3D } from 'three';
import { HISTORICAL_TRAINING_SEED } from '../../environment/training/layout.js';

import { parseSceneImport, SCENE_TYPE_TO_CATALOG_SLUG, type SceneExportComponent, type SceneExportEntry, type SceneExportFile } from './scene-file-format.js';
export { parseSceneImport, type SceneExportComponent, type SceneExportEntry, type SceneExportFile } from './scene-file-format.js';

// Preset children are stored with their parent. Routes must be recreated before the vehicles that use them.
export function buildSceneExport(callbacks: UICallbacks): SceneExportFile {
    const list = callbacks.sceneManager?.list() || [];
    const all = list.filter((entry) => !entry.vehicle);
    const vehicles = list.filter((entry) => !!entry.vehicle);
    const entries = [...all, ...vehicles];
    const objects: SceneExportEntry[] = [];
    type RouteRef = Pick<NonNullable<SceneExportEntry['vehicle']>, 'routeIndex' | 'routePath'>;
    const routes = new Map<string, RouteRef>();
    type SceneEntry = typeof entries[number];
    const childrenByParent = new Map<string, SceneEntry[]>();
    for (const child of entries) {
        if (!child.parentId || !child.draggable || !child.presetObjectId) continue;
        const siblings = childrenByParent.get(child.parentId);
        if (siblings) siblings.push(child); else childrenByParent.set(child.parentId, [child]);
    }
    const exportComponents = (parent: SceneEntry, routeIndex: number, path: string[] = []): Pick<SceneExportEntry, 'components' | 'removedComponents'> => {
        if (!parent.presetObjectIds) return {};
        const present = new Set<string>();
        const components = (childrenByParent.get(parent.id) ?? []).map(child => {
            const id = child.presetObjectId!;
            present.add(id);
            const routePath = [...path, id];
            if (child.supportsPoints) routes.set(child.id, { routeIndex, routePath });
            const nested = exportComponents(child, routeIndex, routePath);
            return {
                id,
                position: child.position,
                rotation: child.rotation,
                scale: child.scale,
                value: child.value,
                markerDictionary: child.markerDictionary,
                floors: child.floors,
                fpvCubeHeight: child.fpvCubeHeight,
                points: child.points,
                closed: child.closed,
                markerMap: child.markerMap,
                building: child.building,
                children: nested.components,
                removedComponents: nested.removedComponents
            };
        });
        return { components, removedComponents: parent.presetObjectIds.filter(id => !present.has(id)) };
    };
    for (const entry of entries) {
        if (!entry.draggable || entry.isDrone || (entry.depth ?? 0) !== 0) continue;
        const slug = SCENE_TYPE_TO_CATALOG_SLUG[entry.sceneType];
        if (!slug) {
            console.warn(`[scene-io] Skipping "${entry.sceneType}" - no catalog slug to recreate it from on import.`);
            continue;
        }
        if (entry.supportsPoints) routes.set(entry.id, { routeIndex: objects.length });
        objects.push({
            mapVersion: slug === 'map-kudrovo' ? findSceneObjectById(entry.id)?.userData.mapVersion : undefined,
            trainingPlan: slug.startsWith('training-') ? findSceneObjectById(entry.id)?.userData.trainingLayout : undefined,
            sceneType: slug,
            position: entry.position,
            rotation: entry.rotation,
            scale: entry.scale,
            value: entry.value || undefined,
            markerDictionary: entry.markerDictionary || undefined,
            floors: entry.floors,
            fpvCubeHeight: entry.fpvCubeHeight,
            points: entry.points,
            closed: entry.closed || undefined,
            markerMap: entry.markerMap,
            building: entry.building,
            ...exportComponents(entry, objects.length),
            vehicle: entry.vehicle ? (({ routeId, ...rest }) => ({
                ...rest,
                ...(routeId && routes.get(routeId) || { routeIndex: null })
            }))(entry.vehicle) : undefined
        });
    }
    return { format: 'pioneer-scene', version: 3, objects };
}

function restorePresetComponents(parent: Object3D, components: SceneExportComponent[], removed?: string[]) {
    const byId = new Map(components.filter(component => component.id !== undefined).map(component => [component.id, component]));
    const bySlot = new Map(components.filter(component => component.slot !== undefined).map(component => [component.slot, component]));
    const legacy = removed === undefined && byId.size === 0;
    const deleted = new Set(removed);
    for (const child of [...parent.children]) {
        // Mesh details and fixed map cells are generated by their parent and
        // do not correspond to independently editable scene objects.
        if (!child.userData.type || !child.userData.draggable) continue;
        const key = child.userData.presetObjectId;
        const slot = child.userData.legacyPresetSlot;
        const component = legacy ? bySlot.get(slot) : byId.get(key);
        if ((legacy && Number.isInteger(slot) && !component) || deleted.has(key)) {
            child.removeFromParent();
            continue;
        }
        if (!component) continue;
        child.position.set(component.position.x, component.position.y, component.position.z);
        child.rotation.set(component.rotation.x, component.rotation.y, component.rotation.z);
        const data = child.userData;
        const cube = data.type === OBJECT_TYPE.FPV_CUBE ? restoreFpvCubeSize(component.fpvCubeHeight, component.scale) : undefined;
        const scale = cube?.scale ?? component.scale;
        child.scale.set(scale.x, scale.y, scale.z);
        const dictionaryChanged = !!component.markerDictionary && component.markerDictionary !== data.markerDictionary;
        if (data.isMarkerMap && component.markerMap) {
            if (dictionaryChanged || JSON.stringify(component.markerMap) !== JSON.stringify(data.markerMapConfig)) {
                updateMarkerMapSettings(child, {
                    dictionaryId: component.markerDictionary,
                    options: component.markerMap
                });
            }
        } else if (cube && cube.height !== data.fpvCubeHeight) {
            updateSceneObjectValue(child, { fpvCubeHeight: cube.height });
        } else if ((data.supportsValue || component.floors !== undefined) &&
            (dictionaryChanged || (component.value ?? '') !== String(data.value ?? '') || component.floors !== data.floors ||
                JSON.stringify(component.building) !== JSON.stringify(data.building))) {
            updateSceneObjectValue(child, {
                value: component.value,
                markerDictionary: component.markerDictionary,
                floors: component.floors,
                building: component.building
            });
        }
        if (data.supportsPoints && (component.points || component.pointsText)) {
            const current = normalizePoints(data.points);
            const changed = component.points ? JSON.stringify(component.points) !== JSON.stringify(current)
                : component.pointsText !== formatPoints(current);
            const wasClosed = !!data.closed;
            data.closed = component.closed ?? data.closed;
            if (changed || !!data.closed !== wasClosed) updateSceneObjectPoints(child, component.points ?? parsePointsText(component.pointsText!));
        }
        if (Array.isArray(component.children)) restorePresetComponents(child, component.children, component.removedComponents);
        child.updateMatrixWorld(true);
    }
}

export function applySceneImport(callbacks: UICallbacks, data: SceneExportFile, stagingSceneFile = false): { added: number; failed: number } {
    const sceneManager = callbacks.sceneManager;
    if (!sceneManager) return { added: 0, failed: 0 };

    let added = 0;
    let failed = 0;
    // Index in the file -> id of the object re-created from it, so vehicles
    // can find their route again.
    const newIds: Array<string | null> = [];
    for (const entry of data.objects) {
        if (!entry || typeof entry.sceneType !== 'string') {
            failed++;
            newIds.push(null);
            continue;
        }

        let vehicle: VehicleConfig | undefined;
        if (entry.vehicle) {
            const { routeIndex, routePath, ...settings } = entry.vehicle;
            let routeId = routeIndex != null ? newIds[routeIndex] ?? null : null;
            if (routeId && routePath) {
                let route = findSceneObjectById(routeId);
                for (const id of routePath) route = route?.children.find(child => child.userData.presetObjectId === id) ?? null;
                routeId = route?.userData.featureKind === (entry.sceneType === 'train' ? 'rail' : 'road') ? route.uuid : null;
            }
            vehicle = { ...settings, routeId };
        }
        const scale = entry.scale ?? { x: 1, y: 1, z: 1 };
        const cube = entry.sceneType === 'fpv-cube' ? restoreFpvCubeSize(entry.fpvCubeHeight, scale) : undefined;
        const id = sceneManager.add(entry.sceneType, {
            stagingSceneFile,
            trainingSeed: entry.sceneType.startsWith('training-') ? entry.trainingSeed ?? HISTORICAL_TRAINING_SEED : undefined,
            trainingPlan: entry.trainingPlan,
            value: entry.value,
            markerDictionary: entry.markerDictionary,
            pointsText: entry.pointsText,
            points: entry.points,
            closed: entry.closed,
            floors: entry.floors,
            fpvCubeHeight: cube?.height,
            markerMap: entry.markerMap,
            building: entry.building,
            vehicle
        });
        newIds.push(id);
        if (!id) {
            failed++;
            continue;
        }
        if (vehicle) {
            // Placed by the vehicle engine on its route, not by a transform.
            added++;
            continue;
        }

        const placed = sceneManager.select(id) && sceneManager.setTransform(
            entry.position || { x: 0, y: 0, z: 0 },
            entry.rotation || { x: 0, y: 0, z: 0 },
            cube?.scale ?? scale
        );
        if (placed && Array.isArray(entry.components)) {
            const preset = findSceneObjectById(id);
            if (preset?.userData.presetName) {
                restorePresetComponents(preset, entry.components, entry.removedComponents);
            }
        }
        if (placed) added++;
        else {
            sceneManager.remove(id);
            failed++;
            newIds[newIds.length - 1] = null;
        }
    }
    return { added, failed };
}

/** Build every new object before removing the existing scene. The editor may still cancel a staged library example. */
export function stageSceneReplacement(callbacks: UICallbacks, data: SceneExportFile) {
    const map = data.objects.find(entry => entry.sceneType === 'map-kudrovo');
    if (map && !isKudrovoPrepared(map.mapVersion)) {
        throw new Error('Сначала загрузите данные карты Кудрова');
    }
    const sceneManager = callbacks.sceneManager;
    if (!sceneManager) throw new Error('Редактор сцены недоступен');
    const objectIds = () => sceneManager.list()
        .filter(entry => entry.draggable && !entry.isDrone && (entry.depth ?? 0) === 0)
        .map(entry => entry.id);
    const previous = new Set(objectIds());
    const selection = sceneManager.getSelectedId?.();
    const restoreSelection = () => {
        if (selection) sceneManager.select(selection);
        else sceneManager.clearSelection();
    };
    let result: ReturnType<typeof applySceneImport>;
    try {
        result = applySceneImport(callbacks, data, true);
        if (result.failed) throw new Error('Не удалось восстановить все объекты файла');
    } catch (error) {
        for (const id of objectIds()) if (!previous.has(id)) sceneManager.remove(id);
        restoreSelection();
        throw error;
    }
    const staged = objectIds().filter(id => !previous.has(id));
    return {
        commit() {
            for (const id of previous) sceneManager.remove(id);
            sceneManager.clearSelection();
            sceneReplacements.dispatchEvent(new Event('change'));
            return result;
        },
        rollback() {
            for (const id of staged) sceneManager.remove(id);
            restoreSelection();
        }
    };
}

export function replaceSceneObjects(callbacks: UICallbacks, data: SceneExportFile): ReturnType<typeof applySceneImport> {
    return stageSceneReplacement(callbacks, data).commit();
}

export function openSceneFile(callbacks: UICallbacks, raw: string) {
    return replaceSceneObjects(callbacks, parseSceneImport(raw));
}
