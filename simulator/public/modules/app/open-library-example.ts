import * as Blockly from 'blockly';
import {
    blocksExamplesSetFor, droneModelProfile, droneSdk, languageChoicesFor,
    type DroneModelId, type ExamplesSet, type ProgramLanguageChoice
} from '../core/drone-models.js';
import { currentDroneId, currentScriptLanguage, drones } from '../core/state.js';
import {
    barometerLuaExample, barometerPythonExample, gnssLuaExample, gnssPythonExample
} from '../docs/altitude-examples.js';
import { isBlocklyEditorEnabled, loadMainBlocklyJson, loadMainBricksProject, setEditorValue } from '../editor/index.js';
import { setEditorDocumentName } from '../editor/dom.js';
import { compileBricksWorkspace, loadBricksProject, registerBricksBlocks } from '../editor/blockly-mode/bricks/index.js';
import { registerPioneerBlocks } from '../editor/blockly-mode/pioneer/blocks/index.js';
import { isBlockSupported } from '../editor/blockly-mode/pioneer/registry.js';
import type { PioneerTarget } from '../editor/blockly-mode/pioneer/targets/types.js';
import { checkPythonSdkForDrone } from '../python/sdk-compatibility.js';
import { prepareBrowserPythonProgram } from '../python/prepare-program.js';
import { log } from '../shared/logging/logger.js';

const bundledExamples = new Map<string, Readonly<{ set: ExamplesSet; content: string }>>([
    ['@tutorial/barometer.lua', { set: 'lua', content: barometerLuaExample }],
    ['@tutorial/gnss.lua', { set: 'lua', content: gnssLuaExample }],
    ['@tutorial/barometer.py', { set: 'python-sdk2', content: barometerPythonExample }],
    ['@tutorial/gnss.py', { set: 'python-sdk2', content: gnssPythonExample }]
]);

function languageChoice(set: ExamplesSet): ProgramLanguageChoice {
    if (set === 'python') return 'python-sdk1';
    if (set === 'blocks' || set === 'blocks-bricks') return 'blocks';
    return set;
}

export async function fetchLibraryExampleContent(path: string, set: ExamplesSet, signal?: AbortSignal): Promise<string> {
    const inline = bundledExamples.get(path);
    if (inline?.set === set) return inline.content;
    if (path.startsWith('@tutorial/')) throw new Error('Встроенный пример недоступен для этого языка.');
    const response = await fetch(`/api/file-content?path=${encodeURIComponent(path)}&lang=${set}`, { signal });
    signal?.throwIfAborted();
    if (!response.ok) throw new Error('Не удалось получить пример из библиотеки.');
    const payload = await response.json().catch(() => null) as { content?: unknown } | null;
    signal?.throwIfAborted();
    if (typeof payload?.content !== 'string' || !payload.content.trim()) throw new Error('Файл примера пуст или повреждён.');
    return payload.content;
}

function validateBlocks(content: string, set: 'blocks' | 'blocks-bricks', library: boolean): { target?: PioneerTarget; python?: string } {
    if (set === 'blocks') registerPioneerBlocks();
    else registerBricksBlocks();
    const workspace = new Blockly.Workspace();
    Blockly.Events.disable();
    try {
        if (set === 'blocks') {
            const parsed = JSON.parse(content);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Ожидалась программа Blockly.');
            Blockly.serialization.workspaces.load(parsed, workspace);
        } else {
            loadBricksProject(content, workspace);
        }
        const blocks = workspace.getAllBlocks(false);
        if (blocks.length === 0) throw new Error('В примере нет блоков.');
        if (set === 'blocks') {
            const pioneer = blocks.filter((block) => block.type.startsWith('pioneer_'));
            const targets = (['lua', 'python'] as const).filter((target) => pioneer.every((block) => isBlockSupported(block.type, target)));
            if (targets.length === 0) throw new Error('В программе смешаны блоки для разных целей.');
            return { target: targets.length === 1 ? targets[0] : undefined };
        }
        if (library) {
            const python = compileBricksWorkspace(workspace);
            // Bricks emits top-level imports; simple projects can open without starting Pyodide.
            if (/^(?:import (?:cv2|numpy)\b|from pioneer_rknn import )/m.test(python)) return { python };
        }
        return {};
    } catch (error) {
        throw new Error(set === 'blocks' ? 'Файл Blockly пуст или повреждён.' : 'Проект Bricks пуст или повреждён.', { cause: error });
    } finally {
        workspace.dispose();
        Blockly.Events.enable();
    }
}

/** Downloads and validates a library example before switching the selected drone and editor. */
export async function openLibraryExample(path: string, set: ExamplesSet, model: DroneModelId, signal?: AbortSignal,
    attachment?: { content: string; blocksTarget?: PioneerTarget },
    stageScene?: () => { commit(): void; rollback(): void; programForScene?: (code: string) => string }): Promise<void> {
    const choice = languageChoice(set);
    if (!languageChoicesFor(model).includes(choice) || (choice === 'blocks' && blocksExamplesSetFor(model) !== set)) {
        throw new Error(`У «${droneModelProfile(model).title}» выбранный формат программы недоступен.`);
    }
    const id = currentDroneId;
    const drone = drones[id];
    signal?.throwIfAborted();
    const content = attachment?.content ?? await fetchLibraryExampleContent(path, set, signal);
    signal?.throwIfAborted();
    const validated = set === 'blocks' || set === 'blocks-bricks' ? validateBlocks(content, set, !attachment) : {};
    const classicTarget = set === 'blocks' ? validated.target ?? attachment?.blocksTarget ?? currentScriptLanguage : undefined;
    if (validated.python) {
        await prepareBrowserPythonProgram(validated.python);
        signal?.throwIfAborted();
    }
    if (set === 'python' || set === 'python-sdk2') {
        checkPythonSdkForDrone(id, content, { model, pythonSdk: set === 'python' ? 'pioneer_sdk' : 'pioneer_sdk2' });
        if (!attachment) await prepareBrowserPythonProgram(content);
        signal?.throwIfAborted();
    }
    if (!drone || drones[id] !== drone || currentDroneId !== id) throw new Error('Выбранный дрон изменился. Откройте пример ещё раз.');
    const requestedLanguage = choice === 'lua' ? 'lua' : 'python';
    const expectedSdk = set === 'python' ? 'pioneer_sdk' : 'pioneer_sdk2';
    const classicTargetMatches = () => !classicTarget || (currentScriptLanguage === classicTarget
        && (classicTarget !== 'python' || droneSdk(drones[id]) === 'pioneer_sdk'));
    const editorMatches = () => choice === 'blocks' ? isBlocklyEditorEnabled()
        && classicTargetMatches()
        : !isBlocklyEditorEnabled() && currentScriptLanguage === requestedLanguage
            && (choice === 'lua' || droneSdk(drones[id]) === expectedSdk);
    if (drone.running && (drone.model !== model || !editorMatches())) {
        throw new Error('Остановите программу выбранного дрона перед сменой модели или режима редактора.');
    }
    signal?.throwIfAborted();
    const scene = stageScene?.();
    try {
        if (drone.model !== model) {
            window.dispatchEvent(new CustomEvent('drone-model-request', { detail: { model } }));
            if (drones[id]?.model !== model) throw new Error('Не удалось переключить модель выбранного дрона.');
        }
        if (!classicTargetMatches()) {
            const targetChoice = classicTarget === 'lua' ? 'lua' : 'python-sdk1';
            window.dispatchEvent(new CustomEvent('drone-language-request', { detail: { choice: targetChoice } }));
        }
        if (!editorMatches()) window.dispatchEvent(new CustomEvent('drone-language-request', { detail: { choice } }));
        if (!editorMatches()) throw new Error('Не удалось переключить режим редактора для примера.');
        signal?.throwIfAborted();
        if (set === 'blocks') await loadMainBlocklyJson(content, signal);
        else if (set === 'blocks-bricks') await loadMainBricksProject(content, signal);
        else {
            const program = scene?.programForScene?.(content) ?? content;
            await setEditorValue(program);
            signal?.throwIfAborted();
            if (currentDroneId !== id || drones[id] !== drone) throw new Error('Выбранный дрон изменился. Откройте пример ещё раз.');
            if (!drone.running) {
                if (set === 'lua') drone.script = program;
                else drone.pythonScript = program;
            }
        }
    } catch (error) {
        scene?.rollback();
        throw error;
    }
    scene?.commit();
    if (currentDroneId === id && !signal?.aborted) setEditorDocumentName(path);
    log(`Файл загружен: ${path}`, 'success');
}
