/**
 * Главный модуль пользовательского интерфейса (UI).
 * Отвечает за инициализацию всех компонентов интерфейса, привязку обработчиков
 * событий к кнопкам (запуск, остановка, перезапуск), управление переключением
 * вкладок (редактор, справочник API, настройки и др.), а также настройку
 * загрузки файлов с сервера и локально.
 */
import { initContextMenu } from './context-menu/index.js';
import { initSceneManager } from './scene-manager/index.js';
import { initDroneManager } from './managers/drone-manager.js';
import { renderApiDocs } from './api-docs/index.js';
import { initChannelMonitor } from './panels/channel-monitor.js';
import { initLEDMatrixUI } from './panels/led-matrix.js';
import { initSettingsUI } from './settings/index.js';
import { initSimulationNotice } from './panels/simulation-notice.js';
import { initInfoModal } from './info/modal.js';
import { initSidebar } from './panels/sidebar.js';
import { initRailVisibility } from './panels/rail-visibility.js';
import { initSceneOnboarding } from './scene-onboarding.js';
import { initCameraModeUI } from './controls/camera-mode.js';
import { initSceneHotbar } from './scene-hotbar/index.js';
import { initEditorTerminal } from './panels/editor-terminal.js';
import { initEditorDocs } from './panels/editor-docs.js';
import { initEditorModelSwitch } from './panels/editor-model-switch.js';
import { initEditorDroneUpload } from './panels/editor-drone-upload.js';
import { initDroneLinkPanel } from './panels/drone-link-panel.js';
import { initRailStatus } from './panels/rail-status.js';
import { initSceneStop } from './panels/scene-stop.js';
import { initRailTooltip } from './panels/rail-tooltip.js';
import { initOnboardingTour } from './onboarding-tour.js';
import { initMarkerSettings } from './marker-settings.js';
import { initVehicleSettings } from './vehicle-settings.js';
import { initBuildingSettings } from './building-settings.js';
import { initEnvironmentControl } from './environment-control.js';
import { initFileControls } from './controls/file-controls.js';
import { initWorkspaceView } from './workspace-view.js';
import { initMobileEditorViewport } from './mobile-editor-viewport.js';
import type { BuildingConfig, MarkerMapOptions, VehicleConfig } from '../environment/obstacles.js';
import type { AddObjectOptions } from '../scene/objects/object-manager.js';
import type { DroneModelId, ExamplesSet } from '../core/drone-models.js';

export interface UICallbacks {
    onEditorResize?: () => void;
    onRun: () => void;
    onStop: () => void;
    onRestart: () => void;
    onFileSelect: (path: string, set: ExamplesSet, model: DroneModelId, signal?: AbortSignal) => Promise<void>;
    onLocalFileLoad: (name: string, content: string) => void;
    onSceneAction?: (type: string) => void;
    onSceneUpdate?: () => void;
    sceneManager?: {
        list: () => Array<{
            id: string;
            name: string;
            sceneType: string;
            draggable: boolean;
            isDrone: boolean;
            droneModelTitle?: string;
            selected: boolean;
            position: { x: number; y: number; z: number };
            rotation: { x: number; y: number; z: number };
            scale: { x: number; y: number; z: number };
            supportsValue?: boolean;
            supportsMarkerDictionary?: boolean;
            supportsPoints?: boolean;
            floors?: number;
            /** FPV gate height in scene metres. */
            fpvCubeHeight?: number;
            markerKind?: string;
            markerDictionary?: string;
            value?: string;
            pointsText?: string;
            points?: AddObjectOptions['points'];
            metaLines?: string[];
            label?: string;
            presetName?: string;
            depth?: number;
            parentId?: string;
            presetObjectId?: string;
            presetObjectIds?: string[];
            childCount?: number;
            pointCount?: number;
            closed?: boolean;
            markerMap?: MarkerMapOptions;
            vehicle?: VehicleConfig;
            building?: BuildingConfig;
        }>;
        select: (id: string) => boolean;
        toggleMultiSelect: (id: string) => boolean;
        focus: (id: string) => boolean;
        remove: (id: string) => boolean;
        add: (type: string, options?: AddObjectOptions) => string | null;
        setTransform: (
            position: { x: number; y: number; z: number },
            rotation: { x: number; y: number; z: number },
            scale: { x: number; y: number; z: number }
        ) => boolean;
        updateSelected: (params: { value?: string; markerDictionary?: string; pointsText?: string; floors?: number; fpvCubeHeight?: number }) => boolean;
        appendPoint: () => boolean;
        startLinearEditing: () => boolean;
        finishLinearEditing: (commit?: boolean) => boolean;
        isLinearEditingActive: (id?: string) => boolean;
        setMode: (mode: 'translate' | 'rotate' | 'scale', id?: string) => boolean;
        getMode: () => 'translate' | 'rotate' | 'scale' | null;
        rotateByDegrees: (axis: 'x' | 'y' | 'z', angle: number) => boolean;
        resetRotation: () => boolean;
        resetDroneOrigin: () => boolean;
        clearSelection: () => void;
        getSelectedId: () => string | null;
    };
}

export function initUI(callbacks: UICallbacks) {
    initContextMenu();
    initSceneManager(callbacks);
    initDroneManager(callbacks.onSceneUpdate);
    renderApiDocs();
    initInfoModal();
    initChannelMonitor();
    initLEDMatrixUI();
    initSettingsUI();
    initSimulationNotice();

    initSidebar(callbacks);
    initRailVisibility();
    initSceneOnboarding();
    initCameraModeUI();
    initSceneHotbar();
    initEditorTerminal(callbacks.onEditorResize);
    initEditorDocs();
    initEditorModelSwitch();
    initEditorDroneUpload();
    initDroneLinkPanel();
    initRailStatus();
    initRailTooltip();
    initSceneStop();
    initMarkerSettings();
    initVehicleSettings();
    initBuildingSettings();
    initOnboardingTour();
    initEnvironmentControl();
    initMobileEditorViewport({ onEditorResize: callbacks.onEditorResize });
    initWorkspaceView();

    const runBtn = document.getElementById('run-btn');
    const stopBtn = document.getElementById('stop-btn');
    const restartBtn = document.getElementById('restart-btn');

    // Button Event Listeners
    if (runBtn) runBtn.addEventListener('click', callbacks.onRun);
    if (stopBtn) stopBtn.addEventListener('click', callbacks.onStop);
    if (restartBtn) restartBtn.addEventListener('click', callbacks.onRestart);

    initFileControls(callbacks);
}
