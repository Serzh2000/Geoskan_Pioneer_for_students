/* eslint-disable @typescript-eslint/triple-slash-reference */
/// <reference path="./global.d.ts" />
/// <reference path="./shims.d.ts" />
import { resetState, resetRuntimeStatePreservePose, drones, currentDroneId, currentScriptLanguage, type DroneState } from './modules/core/state.js';
import { init3D, updateDrone3D, is3DActive, addObject, appendPointToSelectedLinearObject, clearSceneSelection, deleteSelectedObject, finishSelectedLinearObjectEditing, getSelectedSceneObjectId, isSelectedLinearObjectEditingActive, listSceneObjects, focusSceneObjectById, resetDroneToOrigin, resetSelectedSceneObjectTransform, rotateSelectedSceneObjectByDegrees, selectSceneObjectById, toggleMultiSelectObjectById, setSceneObjectTransformMode, getSceneObjectTransformMode, setSelectedObjectTransform, startSelectedLinearObjectEditing, updateSelectedSceneObject, deleteSceneObjectById } from './modules/drone/index.js';
import { runLuaScript, stopLuaScript } from './modules/lua/index.js';
import { runPythonScript, stopPythonScript } from './modules/python/index.js';
import { droneSdk, supportsLanguage } from './modules/core/drone-models.js';
import { pythonSdkForProgram } from './modules/python/sdk-compatibility.js';
import { finishScriptRun, scriptRunToken } from './modules/core/script-runs.js';
/**
 * Main browser entry point for the simulator.
 * Wires together the 3D scene, editor, UI controls, and script runtimes.
 */
import { initEditor, getEditorValue, isBlocklyEditorEnabled, layoutEditor } from './modules/editor/index.js';
import { openLibraryScenario } from './modules/app/open-library-scenario.js';
import { openLibraryExample } from './modules/app/open-library-example.js';
import { initUI, type UICallbacks } from './modules/ui/index.js';
import { initializeSceneSession, saveSceneSessionNow } from './modules/app/scene-session.js';
import { log } from './modules/shared/logging/logger.js';
import { resetScriptExecutionNoticeState, showScenarioValidationNotice, showScriptFailureNotice, validateScenarioBeforeLaunch, wireMissionNotices } from './modules/app/script-execution-notice.js';
import { configureSimulationControls, restartAndRunSimulation } from './modules/app/simulation-controls.js';
import { getAppMode } from './modules/learning/mode.js';
import { markAppReady } from './modules/learning/app-ready.js';
import { recordSimulatorAction, timePythonPreparation } from './modules/learning/guest-diagnostics.js';
import { initScriptLanguageSelector } from './modules/app/language-selector.js';
import { initThemeToggle } from './modules/app/theme-toggle.js';
import { installStaleBuildNotice } from './modules/app/stale-build-notice.js';
import { registerGlobalErrorHandler } from './modules/app/global-error.js';
import { startAnimationLoop } from './modules/app/animation-loop.js';
import { isAnyExternalBridgeEnabled } from './modules/python/external-bridge.js';
import type { AddObjectOptions } from './modules/scene/objects/object-manager.js';
import { resetVehicles, startVehicleSession, stopVehicleSession } from './modules/vehicles/engine.js';
import { resetWorld, startWorldSession, stopWorldSession } from './modules/world/runtime.js';
import { setDroneEsp32Attached } from './modules/drone/index.js';
import { initLearningMode } from './modules/learning/controller.js';
import { initOnboardingTour } from './modules/ui/onboarding-tour.js';

// Global Loop

async function init() {
    log('Инициализация симулятора...', 'info');
    registerGlobalErrorHandler();
    wireMissionNotices();
    initThemeToggle();

    configureSimulationControls({
        start: startSimulation,
        stop: stopSimulation,
        reset: resetSimulation
    });

    // Initialize UI with callbacks
    const uiCallbacks: UICallbacks = {
        // В обучении каждый запуск начинается со сброса, как и «Проверить полёт»: после прошлого опыта дрон остаётся
        // подготовленным (PREFLIGHT), и повторный arm() в верном коде падал бы с «invalid transition».
        onRun: () => (getAppMode() === 'learning' ? restartAndRunSimulation() : startSimulation()),
        onStop: stopSimulation,
        onRestart: resetSimulation,
        onFileSelect: (path, set, model, signal) => openLibraryScenario(uiCallbacks, path, set, model, signal),
        onLocalFileLoad: async (name, content, signal) => {
            const drone = drones[currentDroneId];
            if (!drone || drone.running) throw new Error('Остановите программу перед открытием файла.');
            const extension = name.split('.').pop()?.toLowerCase();
            if (!['lua', 'py', 'xml'].includes(extension ?? '')) throw new Error('Выберите файл Lua, Python или проект Bricks (.xml).');
            const set = extension === 'lua' ? 'lua' : extension === 'xml' ? 'blocks-bricks'
                : pythonSdkForProgram(content, droneSdk(drone)) === 'pioneer_sdk2' ? 'python-sdk2' : 'python';
            await openLibraryExample(name, set, drone.model, signal, { content });
        },
        onEditorResize: layoutEditor,
        onSceneAction: (action) => {
            if (action === 'delete') deleteSelectedObject();
            else addObject(action);
        },
        sceneManager: {
            list: () => listSceneObjects(),
            select: (id: string) => selectSceneObjectById(id),
            toggleMultiSelect: (id: string) => toggleMultiSelectObjectById(id),
            focus: (id: string) => focusSceneObjectById(id),
            remove: (id: string) => deleteSceneObjectById(id),
            add: (type: string, options?: AddObjectOptions) => addObject(type, options),
            setTransform: (
                position: { x: number; y: number; z: number },
                rotation: { x: number; y: number; z: number },
                scale: { x: number; y: number; z: number }
            ) => setSelectedObjectTransform(position, rotation, scale),
            updateSelected: (params: { value?: string; markerDictionary?: string; pointsText?: string; floors?: number; fpvCubeHeight?: number }) => updateSelectedSceneObject(params),
            appendPoint: () => appendPointToSelectedLinearObject(),
            startLinearEditing: () => startSelectedLinearObjectEditing(),
            finishLinearEditing: (commit = true) => finishSelectedLinearObjectEditing(commit),
            isLinearEditingActive: (id?: string) => isSelectedLinearObjectEditingActive(id),
            setMode: (mode: 'translate' | 'rotate' | 'scale', id?: string) => setSceneObjectTransformMode(mode, id),
            getMode: () => getSceneObjectTransformMode(),
            rotateByDegrees: (axis: 'x' | 'y' | 'z', angle: number) => rotateSelectedSceneObjectByDegrees(axis, angle),
            resetRotation: () => resetSelectedSceneObjectTransform(),
            resetDroneOrigin: () => resetDroneToOrigin(),
            clearSelection: () => clearSceneSelection(),
            getSelectedId: () => getSelectedSceneObjectId()
        }
    };
    installStaleBuildNotice();
    initUI(uiCallbacks);

    // Initialize Editor
    initEditor();
    initScriptLanguageSelector();

    // Initialize 3D Scene
    const container = document.getElementById('canvas-container');
    if (container) {
        init3D(container);
        // The scene and the drone's place survive a reload; only the restart button starts them over.
        if (await initializeSceneSession(uiCallbacks) === null && is3DActive) {
            (window as any).setCameraMode('drone');
        }
    }

    // Start screen and learning mode sit on top of the finished simulator.
    void initOnboardingTour(initLearningMode());

    // Start Loop
    startAnimationLoop({
        updateDrone3D,
        is3DActive: () => is3DActive,
        // A running script counts time on the sim clock: Timer.callLater and
        // the goto time would stretch while the tab sits behind other windows.
        keepPhysicsInBackground: () => isAnyExternalBridgeEnabled() || Object.values(drones).some((drone) => drone.running)
    });

    // The loading screen goes once fonts are in and the first frames have been drawn.
    const fontsReady = document.fonts?.ready ?? Promise.resolve();
    void fontsReady.catch(() => undefined).then(() => {
        // The scene is built and fonts are in: this is how long the visitor waited. Frames may wait for a visible tab.
        markAppReady();
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => window.hideAppSplash?.()));
    });
}

/** Чем написана программа дрона: для метрики запуска и остановки (Blockly и Bricks собираются в код своего языка). */
function programTrack(drone: DroneState | undefined): string | undefined {
    return isBlocklyEditorEnabled() ? (drone?.model === 'pioneer-mini2' ? 'bricks' : 'blocks')
        : currentScriptLanguage === 'python' && drone && droneSdk(drone) === 'pioneer_sdk2' ? 'sdk2' : currentScriptLanguage;
}

async function startSimulation() {
    resetScriptExecutionNoticeState();
    (window as any).clearEditorProblemHighlight?.();
    const selected = drones[currentDroneId];
    let prepared: (() => void) | undefined;
    if (selected) {
        const track = programTrack(selected);
        recordSimulatorAction('program_run', track, undefined, getEditorValue());
        if (currentScriptLanguage === 'python' && track) prepared = timePythonPreparation(track);
    }
    
    // Run all drones
    let anyAttempted = false;

    // First save current editor code to the currently selected drone
    if (drones[currentDroneId]) {
        const editorCode = getEditorValue();
        if (currentScriptLanguage === 'lua') drones[currentDroneId].script = editorCode;
        else drones[currentDroneId].pythonScript = editorCode;
    } else {
        log('Не удалось получить текущий дрон: код из редактора не сохранён', 'error');
    }

    // Python is launched only for the selected drone. Lua still runs for all drones.
    if (currentScriptLanguage === 'python') {
        const id = currentDroneId;
        const drone = drones[id];
        if (!drone) {
            log(`Python: дрон '${id}' не найден`, 'error');
            return;
        }

        const code = drone.pythonScript;
        if (!code || !code.trim()) {
            log('Python: скрипт пустой. Нечего запускать.', 'warn');
            return;
        }
        showScenarioValidationNotice('python', code);

        // Stop any previous runtime before starting the new one.
        stopLuaScript(id);
        stopPythonScript(id);

        resetRuntimeStatePreservePose(id);

        try {
            if (!await runPythonScript(id, code)) return;
            prepared?.();
            // On the real Pioneer, Python runs on the ESP32 module - plug it in.
            setDroneEsp32Attached(id, true);
            startVehicleSession(); startWorldSession();
            log(`Python-скрипт запущен для ${drone.name}`, 'success');
        } catch (e: any) {
            const errMsg = e instanceof Error ? e.message : String(e);
            showScriptFailureNotice('python', e, 'syntax', drone);
            log(`Ошибка запуска Python для ${drone.name}: ${errMsg}`, 'error');
        }

        return;
    }

    for (const id in drones) {
        const drone = drones[id];
        // Пионер Мини 2 программируется только на Python (pioneer_sdk2).
        if (!supportsLanguage(drone.model, 'lua')) {
            if (id === currentDroneId) {
                log(`${drone.name}: у Пионера Мини 2 нет Lua - выберите язык Python.`, 'warn');
            }
            continue;
        }
        
        // Always try to run, even if it was running before (stop it first)
        const code = drone.script;
        if (!code || !code.trim()) continue;
        anyAttempted = true;
        const validation = validateScenarioBeforeLaunch('lua', code);
        if (id === currentDroneId) {
            showScenarioValidationNotice('lua', code);
        }
        if (validation.shouldBlock) {
            log(`Запуск скрипта ${drone.name} заблокирован: ${validation.blockingIssues[0]}`, 'error');
            continue;
        }

        stopLuaScript(id);
        if (!scriptRunToken(drone, 'python')) resetRuntimeStatePreservePose(id);
        
        try {
            runLuaScript(id, code);
            log(`Скрипт запущен для ${drone.name}`, 'success');

            // MCE_PREFLIGHT (1) — это команда ap.push, а не входящее событие от AP.
            // Для запуска сценария достаточно, что скрипт уже выполнил ap.push(Ev.MCE_PREFLIGHT).
            // Входящие события (ENGINES_STARTED=11, TAKEOFF_COMPLETE=6, POINT_REACHED=10)
            // triggerятся только симуляцией при смене состояний дрона.
        } catch (e: any) {
            finishScriptRun(drone, 'lua', 'ОШИБКА');
            const errMsg = e instanceof Error ? e.message : String(e);
            showScriptFailureNotice('lua', e, 'syntax', drone);
            log(`Ошибка запуска скрипта для ${drone.name}: ${errMsg}`, 'error');
            console.error(`[Main] Error running script for ${id}:`, e);
        }
    }
    
    if (!anyAttempted) {
        log('Нет сценариев для запуска', 'warn');
    }
    // Cars and trains set to start with the program move from here on.
    if (Object.values(drones).some((drone) => drone.running)) { startVehicleSession(); startWorldSession(); }
}

function stopSimulation() {
    if (Object.values(drones).some((drone) => drone.running || drone.pendingLuaBoot)) recordSimulatorAction('program_stop', programTrack(drones[currentDroneId]));
    stopVehicleSession(); stopWorldSession();
    setDroneEsp32Attached(null, false);
    for (const id in drones) {
        const drone = drones[id];
        if (drone.pendingLuaBoot && !drone.running) stopLuaScript(id);
        if (drone.running) {
            stopLuaScript(id);
            stopPythonScript(id);
            drone.running = false;
            drone.status = 'ОСТАНОВЛЕН';
            log(`Остановлен: ${drone.name}`, 'warn');
        }
    }
}

function resetSimulation() {
    stopSimulation();
    for (const id in drones) {
        resetState(id);

        // Keep reset deterministic: return every drone transform to the origin.
        const drone = drones[id];
        drone.pos = { x: 0, y: 0, z: 0 };
        drone.orientation = { roll: 0, pitch: 0, yaw: 0 };
        drone.target_alt = 0;
        drone.target_pos = { x: 0, y: 0, z: 0 };
        drone.target_yaw = 0;
    }

    resetVehicles();
    resetWorld();

    // Force one frame update so the UI immediately reflects the reset state.
    if (is3DActive) updateDrone3D(0);
    // A reload right after the restart must find the reset pose, not the one from before it.
    saveSceneSessionNow();
    log('Симуляция сброшена', 'info');
    offerToClearScene();
}

/**
 * Top-level objects the student placed. The drone, the floor and the landing pad are the base scene, not placed objects,
 * so clearing never touches them (only objects that can be moved are the student's).
 */
function placedSceneObjects() {
    return listSceneObjects().filter((entry) => entry.depth === 0 && !entry.isDrone && entry.draggable);
}

/** The restart brings the drone back and keeps the scene (it survives reloads); clearing it is a separate, explicit step. */
function offerToClearScene() {
    const count = placedSceneObjects().length;
    if (!count || !(window as any).showSimulationNotice) return;
    (window as any).showSimulationNotice({
        title: 'Дрон на старте',
        message: `Объекты сцены (${count}) остались на месте. Нужна чистая сцена?`,
        level: 'info',
        actions: [{ kind: 'clear-scene', label: 'Очистить сцену' }]
    });
}

function clearSceneObjects() {
    let removed = 0;
    for (const entry of placedSceneObjects()) {
        if (deleteSceneObjectById(entry.id)) removed += 1;
    }
    saveSceneSessionNow();
    log(removed ? `Сцена очищена: удалено объектов ${removed}` : 'В сцене нет объектов для удаления', removed ? 'success' : 'info');
}

// Make sure global functions are accessible for HTML events
declare global {
    interface Window {
        init: () => void;
        hideAppSplash?: () => void;
        clearSceneObjects?: () => void;
    }
}
window.init = init;
window.clearSceneObjects = clearSceneObjects;

// Start everything
window.addEventListener('DOMContentLoaded', init);
