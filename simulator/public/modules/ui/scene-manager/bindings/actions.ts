import { isFixedCityMap } from '../../../environment/city-maps.js';
import { appendIncidentEntry, clampFloors, clearIncidentEntries } from '../support.js';
import type { TransformMode } from '../types.js';
import type { BindingOptions } from './shared.js';
import { bindGridSnapToggle } from '../../../scene/objects/placement.js';
import { activeSceneLandscape } from '../../../environment/index.js';
import type { TrainingLayout } from '../../../environment/training/layout.js';
import { selectCityMap, beginMapSelection } from '../../../environment/kudrovo/loader.js';
import { openTrainingMapPicker } from '../training-map-picker.js';

export function registerIncidentBindings({ elements }: BindingOptions) {
    elements.addBuildingAppendBtn?.addEventListener('click', () => {
        appendIncidentEntry(
            elements.addBuildingIncidentsEl,
            elements.addFloorsEl,
            elements.addBuildingFloorEl,
            elements.addBuildingFaceEl,
            elements.addBuildingWindowEl,
            elements.addBuildingKindEl,
            elements.addValueEl
        );
    });
    elements.addBuildingClearBtn?.addEventListener('click', () => {
        clearIncidentEntries(elements.addBuildingIncidentsEl, elements.addValueEl);
    });
    elements.selectedBuildingAppendBtn?.addEventListener('click', () => {
        appendIncidentEntry(
            elements.selectedBuildingIncidentsEl,
            elements.selectedFloorsEl,
            elements.selectedBuildingFloorEl,
            elements.selectedBuildingFaceEl,
            elements.selectedBuildingWindowEl,
            elements.selectedBuildingKindEl,
            elements.selectedValueEl
        );
    });
    elements.selectedBuildingClearBtn?.addEventListener('click', () => {
        clearIncidentEntries(elements.selectedBuildingIncidentsEl, elements.selectedValueEl);
    });
}

export function registerCreationBindings({ callbacks, elements, tree, render }: BindingOptions) {
    if (elements.presetBtn && elements.presetTypeEl) {
        elements.presetTypeEl.addEventListener('change', beginMapSelection);
        elements.presetBtn.addEventListener('click', () => {
            const type = elements.presetTypeEl?.value || '';
            const add = (trainingPlan?: TrainingLayout) => {
                // Loading a preset is a hierarchy action: keep the freshly added group in view.
                tree.suppressInspectorJump = true;
                const id = callbacks.sceneManager?.add(type, trainingPlan ? { trainingPlan, replaceTraining: true } :
                    isFixedCityMap(type) ? { replaceTraining: true } : undefined);
                if (id) {
                    tree.expandedIds.add(id);
                    callbacks.sceneManager?.focus(id);
                }
                render();
                return !!id;
            };
            if (isFixedCityMap(type)) { void selectCityMap(type, elements.presetBtn as HTMLButtonElement, () => { if (!add()) throw new Error('Карта недоступна'); }); return; }
            beginMapSelection();
            if (type.startsWith('training-')) openTrainingMapPicker(type, add, !!activeSceneLandscape());
            else add();
        });
    }
}

export function registerSelectionBindings({ callbacks, elements, render }: BindingOptions) {
    elements.applyMetaBtn?.addEventListener('click', () => {
        const selectedId = callbacks.sceneManager?.getSelectedId();
        const selectedObject = callbacks.sceneManager?.list().find((item) => item.id === selectedId);
        const isBuildingSelected = selectedObject?.sceneType === 'Многоэтажка';
        callbacks.sceneManager?.updateSelected({
            markerDictionary: elements.selectedDictionaryEl?.value || undefined,
            value: isBuildingSelected ? elements.selectedBuildingIncidentsEl?.value.trim() : elements.selectedValueEl?.value.trim(),
            pointsText: elements.selectedPointsEl?.value.trim(),
            floors: isBuildingSelected ? clampFloors(elements.selectedFloorsEl?.value, selectedObject?.floors ?? 9) : undefined,
            fpvCubeHeight: selectedObject?.fpvCubeHeight !== undefined && elements.selectedFpvHeightEl?.value
                ? Number(elements.selectedFpvHeightEl.value) / 100
                : undefined
        });
        render();
    });

    elements.appendPointBtn?.addEventListener('click', () => {
        callbacks.sceneManager?.appendPoint();
        render();
    });

    elements.visualEditBtn?.addEventListener('click', () => {
        const selectedId = callbacks.sceneManager?.getSelectedId();
        if (!callbacks.sceneManager || !selectedId) return;
        if (callbacks.sceneManager.isLinearEditingActive(selectedId)) {
            callbacks.sceneManager.finishLinearEditing(true);
        } else {
            callbacks.sceneManager.startLinearEditing();
        }
        render();
    });

    elements.deleteBtn?.addEventListener('click', () => {
        const selectedId = callbacks.sceneManager?.getSelectedId();
        if (selectedId) callbacks.sceneManager?.remove(selectedId);
        render();
    });

    elements.resetDroneBtn?.addEventListener('click', () => {
        callbacks.sceneManager?.resetDroneOrigin();
        render();
    });

    elements.clearSelectionBtn?.addEventListener('click', () => {
        callbacks.sceneManager?.clearSelection();
        elements.hierarchyTabBtn?.focus();
        render();
    });
}

export function registerGlobalActionBindings({ render, elements }: BindingOptions) {
    elements.groupBtn?.addEventListener('click', () => {
        if (window.groupObjects) {
            window.groupObjects();
            render();
        }
    });
    elements.ungroupBtn?.addEventListener('click', () => {
        if (window.ungroupObject) {
            window.ungroupObject();
            render();
        }
    });
    window.updateSceneObjectClickCoords = (point: { x: number; y: number; z: number }) => {
        const coordsEl = document.getElementById('scene-click-coords');
        if (!coordsEl) return;
        coordsEl.textContent = `Клик: ${point.x.toFixed(2)}, ${point.y.toFixed(2)}, ${point.z.toFixed(2)}`;
        coordsEl.style.display = 'block';
    };
}

export function registerTransformBindings({ callbacks, elements, render, setActiveTransformMode }: BindingOptions) {
    const bindTransformMode = (button: HTMLElement | null, mode: TransformMode) => {
        button?.addEventListener('click', () => {
            const selectedId = callbacks.sceneManager?.getSelectedId();
            setActiveTransformMode(mode);
            callbacks.sceneManager?.setMode(mode, selectedId || undefined);
            render();
        });
    };

    bindTransformMode(elements.modeTranslateBtn, 'translate');
    bindTransformMode(elements.modeRotateBtn, 'rotate');
    bindTransformMode(elements.modeScaleBtn, 'scale');

    elements.rotateControlsEl?.addEventListener('click', (event) => {
        const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('.scene-rotate-preset-btn');
        if (!button || !callbacks.sceneManager) return;
        const axis = button.dataset.axis;
        const angle = Number(button.dataset.angle);
        if ((axis !== 'x' && axis !== 'y' && axis !== 'z') || !Number.isFinite(angle)) return;
        callbacks.sceneManager.rotateByDegrees(axis, angle);
        render();
    });

    elements.rotateResetBtn?.addEventListener('click', () => {
        callbacks.sceneManager?.resetRotation();
        render();
    });

    // A scene-wide editor preference, not a property of the selection: never disabled by render().
    bindGridSnapToggle(document.getElementById('scene-grid-snap') as HTMLInputElement | null);
}
