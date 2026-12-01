/* eslint-disable @typescript-eslint/triple-slash-reference */
/// <reference path="./global.d.ts" />
/// <reference path="./shims.d.ts" />
import { resetState, resetRuntimeStatePreservePose, drones, currentDroneId, currentScriptLanguage } from './modules/core/state.js';
import { init3D, updateDrone3D, is3DActive, addObject, appendPointToSelectedLinearObject, clearSceneSelection, deleteSelectedObject, finishSelectedLinearObjectEditing, getSelectedSceneObjectId, isSelectedLinearObjectEditingActive, listSceneObjects, focusSceneObjectById, resetDroneToOrigin, resetSelectedSceneObjectTransform, rotateSelectedSceneObjectByDegrees, selectSceneObjectById, toggleMultiSelectObjectById, setSceneObjectTransformMode, getSceneObjectTransformMode, setSelectedObjectTransform, startSelectedLinearObjectEditing, updateSelectedSceneObject, deleteSceneObjectById } from './modules/drone/index.js';
import { runLuaScript, stopLuaScript } from './modules/lua/index.js';
import { runPythonScript, stopPythonScript } from './modules/python/index.js';
import { supportsLanguage } from './modules/core/drone-models.js';
/**
 * Main browser entry point for the simulator.
 * Wires together the 3D scene, editor, UI controls, and script runtimes.
 */
import { initEditor, getEditorValue, layoutEditor, loadMainBlocklyJson, loadMainBricksProject, setEditorValue } from './modules/editor/index.js';
import { currentExamplesSet } from './modules/ui/controls/file-controls.js';
import { initUI, type UICallbacks } from './modules/ui/index.js';
import { prepareSavedLandscape, restoreSceneSession, saveSceneSessionNow, startSceneSessionAutosave } from './modules/app/scene-session.js';
import { log } from './modules/shared/logging/logger.js';
import { resetScriptExecutionNoticeState, showScenarioValidationNotice, showScriptFailureNotice, validateScenarioBeforeLaunch, wireMissionNotices } from './modules/app/script-execution-notice.js';
import { configureSimulationControls, restartAndRunSimulation } from './modules/app/simulation-controls.js';
import { getAppMode } from './modules/learning/mode.js';
import { initScriptLanguageSelector } from './modules/app/language-selector.js';
import { initThemeToggle } from './modules/app/theme-toggle.js';
import { registerGlobalErrorHandler } from './modules/app/global-error.js';
import { startAnimationLoop } from './modules/app/animation-loop.js';
import { isAnyExternalBridgeEnabled } from './modules/python/external-bridge.js';
import type { AddObjectOptions } from './modules/scene/objects/object-manager.js';
import { resetVehicles, startVehicleSession, stopVehicleSession } from './modules/vehicles/engine.js';
import { resetWorld, startWorldSession, stopWorldSession } from './modules/world/runtime.js';
import { setDroneEsp32Attached } from './modules/drone/index.js';
import { initLearningMode } from './modules/learning/controller.js';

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
        onFileSelect: loadFileContent,
        onLocalFileLoad: (name, content) => {
            // Проект Pioneer Bricks (.xml) открывается в редакторе блоков Мини 2, остальное - текстом программы.
            if (/\.xml$/i.test(name)) {
                loadMainBricksProject(content).then(
                    (title) => log(`Проект Bricks открыт: ${title || name}`, 'success'),
                    (error: unknown) => log(error instanceof Error ? error.message : 'Не удалось открыть проект Bricks', 'error')
                );
                return;
            }
            setEditorValue(content);
            log(`Локальный файл загружен: ${name}`, 'success');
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
    initUI(uiCallbacks);

    // Initialize Editor
    initEditor();
    initScriptLanguageSelector();

    // Initialize 3D Scene
    const container = document.getElementById('canvas-container');
    if (container) {
        init3D(container);
        // The scene and the drone's place survive a reload; only the restart button starts them over.
        const pendingMap = prepareSavedLandscape();
        let canRestore = true;
        if (pendingMap) try { await pendingMap; } catch {
            canRestore = false;
            log('Не удалось восстановить карту Кудрова. Сохранённая сцена доступна после перезагрузки.', 'warn');
        }
        if (canRestore && restoreSceneSession(uiCallbacks) === null && is3DActive) {
            (window as any).setCameraMode('drone');
        }
        if (canRestore) startSceneSessionAutosave(uiCallbacks);
    }

    // Start screen and learning mode sit on top of the finished simulator.
    initLearningMode();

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
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => window.hideAppSplash?.()));
    });
}

async function startSimulation() {
    resetScriptExecutionNoticeState();
    (window as any).clearEditorProblemHighlight?.();
    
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
        drone.running = true;
        drone.status = 'РАБОТАЕТ';

        try {
            await runPythonScript(id, code);
            // On the real Pioneer, Python runs on the ESP32 module - plug it in.
            setDroneEsp32Attached(id, true);
            startVehicleSession(); startWorldSession();
            log(`Python-скрипт запущен для ${drone.name}`, 'success');
        } catch (e: any) {
            drone.running = false;
            drone.status = 'ОШИБКА';
            const errMsg = e instanceof Error ? e.message : String(e);
            showScriptFailureNotice('python', e, 'syntax');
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
        resetRuntimeStatePreservePose(id);
        drone.running = true;
        drone.status = 'РАБОТАЕТ';
        
        try {
            runLuaScript(id, code);
            log(`Скрипт запущен для ${drone.name}`, 'success');

            // MCE_PREFLIGHT (1) — это команда ap.push, а не входящее событие от AP.
            // Для запуска сценария достаточно, что скрипт уже выполнил ap.push(Ev.MCE_PREFLIGHT).
            // Входящие события (ENGINES_STARTED=11, TAKEOFF_COMPLETE=6, POINT_REACHED=10)
            // triggerятся только симуляцией при смене состояний дрона.
        } catch (e: any) {
            drone.running = false;
            drone.status = 'ОШИБКА';
            const errMsg = e instanceof Error ? e.message : String(e);
            showScriptFailureNotice('lua', e, 'syntax');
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
    stopVehicleSession(); stopWorldSession();
    setDroneEsp32Attached(null, false);
    for (const id in drones) {
        const drone = drones[id];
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

async function loadFileContent(path: string) {
    try {
        const examples = currentExamplesSet();
        const res = await fetch(`/api/file-content?path=${encodeURIComponent(path)}&lang=${examples}`);
        const data = await res.json();
        if (examples === 'blocks') await loadMainBlocklyJson(data.content);
        else if (examples === 'blocks-bricks') await loadMainBricksProject(data.content);
        else setEditorValue(data.content);
        log(`Файл загружен: ${path}`, 'success');
    } catch {
        log('Ошибка загрузки файла', 'error');
    }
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
