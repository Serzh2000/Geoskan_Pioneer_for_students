import { log } from '../../../shared/logging/logger.js';
import {
    currentDroneId,
    currentScriptLanguage,
    createDroneState,
    drones,
    ensureDronePythonConnectionSettings,
    removeDroneState,
    setCurrentDrone
} from '../../../core/state.js';
import { getEditorValue, isBlocklyEditorEnabled, setEditorValue } from '../../../editor/index.js';
import { stopLuaScript } from '../../../lua/index.js';
import { disposePythonRunState, stopPythonScript } from '../../../python/index.js';
import { assignMachineIds } from '../../../python/swarm/machine-id.js';
import { setExternalBridgeEnabled } from '../../../python/external-bridge.js';
import { droneCollisionClearance } from '../../../physics/constants.js';
import type { DroneManagerDom } from './dom.js';
import {
    DRONE_MODELS, defaultPythonScriptFor, droneModelProfile, droneSdk, languageChoicesFor, scriptMatchesSdk, usesOnboardSdk,
    type DroneModelId, type PythonSdkId, type ProgramLanguageChoice
} from '../../../core/drone-models.js';
import {
    getDroneAddress,
    getDroneTransportSummary,
    getNextAvailableCameraPort,
    getNextAvailableMavlinkPort,
    reportDroneManagerDebug
} from './helpers.js';

type DroneListPanelOptions = {
    dom: DroneManagerDom;
    getActiveDroneId: () => string | null;
    emitConnectionSettingsChanged: (droneId: string) => void;
    emitDroneSelectionChanged: (droneId: string) => void;
    focusConnectionCard: () => void;
    onSceneUpdate?: () => void;
    refreshActionsState: () => void;
    renderConnectionDetails: () => void;
};

function newDroneSpawn(model: DroneModelId) {
    const radius = droneCollisionClearance(model).wallRadius;
    const occupied = Object.values(drones).map((drone) => ({
        ...drone.pos, clearance: radius + droneCollisionClearance(drone.model).wallRadius + 0.02
    }));
    for (let attempt = 0; attempt < 24; attempt++) {
        const x = (Math.random() - 0.5) * 4;
        const y = (Math.random() - 0.5) * 4;
        if (occupied.every((drone) => Math.hypot(x - drone.x, y - drone.y) >= drone.clearance)) return { x, y };
    }
    return { x: Math.max(2, ...occupied.map((drone) => drone.x + drone.clearance)), y: 0 };
}

export function createDroneListPanel(options: DroneListPanelOptions) {
    const {
        dom,
        getActiveDroneId,
        emitConnectionSettingsChanged,
        emitDroneSelectionChanged,
        focusConnectionCard,
        onSceneUpdate,
        refreshActionsState,
        renderConnectionDetails
    } = options;

    const listEl = dom.list;
    // Inline confirmation: the row whose delete action was pressed once.
    let pendingDeleteId: string | null = null;

    function switchDrone(nextDroneId: string) {
        if (!drones[nextDroneId] || nextDroneId === currentDroneId) return;

        const previousDroneId = getActiveDroneId();
        if (previousDroneId && drones[previousDroneId]) {
            const currentCode = getEditorValue();
            if (currentScriptLanguage === 'lua') {
                drones[previousDroneId].script = currentCode;
            } else {
                drones[previousDroneId].pythonScript = currentCode;
            }
        }

        setCurrentDrone(nextDroneId);
        emitDroneSelectionChanged(nextDroneId);
        const nextCode = currentScriptLanguage === 'lua'
            ? drones[nextDroneId].script
            : drones[nextDroneId].pythonScript;
        setEditorValue(nextCode);

        renderConnectionDetails();
        if (onSceneUpdate) onSceneUpdate();
    }

    const MODEL_HINTS: Record<DroneModelId, string> = {
        'pioneer-basic': 'Языки Базового: Lua, Python (SDK1 или SDK2) и Blockly. Lua-программу можно загрузить на настоящий дрон кнопкой «На дрон».',
        'pioneer-mini2': 'Языки Мини 2: Python (pioneer_sdk2) и блоки Bricks. Программа выполняется на борту, камера наклоняется сервоприводом.'
    };

    const LANGUAGE_HINTS: Record<ProgramLanguageChoice, string> = {
        'lua': 'Lua выполняется в автопилоте.',
        'python-sdk1': 'pioneer_sdk: управление с компьютера по MAVLink.',
        'python-sdk2': 'pioneer_sdk2: программа выполняется на борту. У Базового для этого нужна Radxa Zero 3W.',
        'blocks': 'Блоки, из которых собирается программа.'
    };

    function languageLabel(choice: ProgramLanguageChoice, model: DroneModelId): string {
        if (choice === 'lua') return 'Lua';
        if (choice === 'python-sdk1') return 'Python · SDK1';
        if (choice === 'python-sdk2') return 'Python · SDK2';
        return model === 'pioneer-mini2' ? 'Bricks' : 'Blockly';
    }

    /** Язык выбранного дрона: блоки, Lua или Python с его библиотекой. */
    function currentLanguageChoice(drone: (typeof drones)[string]): ProgramLanguageChoice {
        if (isBlocklyEditorEnabled()) return 'blocks';
        if (currentScriptLanguage === 'lua') return 'lua';
        return droneSdk(drone) === 'pioneer_sdk2' ? 'python-sdk2' : 'python-sdk1';
    }

    /** У программы на Python шаблон своей библиотеки; чужой код не трогаем, если он уже импортирует нужную. */
    function applyDefaultScriptForSdk(drone: { model: DroneModelId; pythonSdk?: PythonSdkId; pythonScript: string }) {
        const sdk = droneSdk(drone);
        if (!scriptMatchesSdk(drone.pythonScript, sdk)) drone.pythonScript = defaultPythonScriptFor(sdk);
    }

    /** Кнопки «Язык программы»: набор зависит от модели выбранного дрона. */
    function renderLanguageSwitch() {
        const seg = dom.languageSeg;
        if (!seg) return;
        const drone = drones[currentDroneId];
        const model = droneModelProfile(drone?.model).id;
        const choices = languageChoicesFor(model);
        const active = drone ? currentLanguageChoice(drone) : null;
        const heldFocus = seg.contains(document.activeElement);
        seg.replaceChildren(...choices.map((choice) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `pk-seg__btn${choice === active ? ' is-active' : ''}`;
            button.setAttribute('role', 'radio');
            button.setAttribute('aria-checked', choice === active ? 'true' : 'false');
            button.tabIndex = choice === active ? 0 : -1;
            button.dataset.droneLanguage = choice;
            if (choice === 'python-sdk1' || choice === 'python-sdk2') {
                const sdk = document.createElement('small');
                sdk.textContent = choice === 'python-sdk1' ? 'SDK 1' : 'SDK 2';
                button.append('Python', sdk);
                button.setAttribute('aria-label', languageLabel(choice, model));
            } else {
                button.textContent = languageLabel(choice, model);
            }
            button.title = LANGUAGE_HINTS[choice];
            button.disabled = !drone || drone.running;
            return button;
        }));
        if (heldFocus) seg.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
        if (dom.languageHint) {
            dom.languageHint.textContent = active ? LANGUAGE_HINTS[active] : '';
        }
    }

    /** Переключатель «Модель дрона» показывает модель выбранного дрона. */
    function renderModelSwitch() {
        const drone = drones[currentDroneId];
        const model = droneModelProfile(drone?.model).id;
        dom.modelSeg?.querySelectorAll<HTMLButtonElement>('[data-drone-model]').forEach((button) => {
            const active = button.dataset.droneModel === model;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-checked', active ? 'true' : 'false');
            button.tabIndex = active ? 0 : -1;
            button.disabled = !drone || drone.running;
        });
        if (dom.modelHint) {
            dom.modelHint.textContent = drone ? MODEL_HINTS[model] : '';
        }
        if (dom.runningNote) dom.runningNote.hidden = !drone?.running;
        renderLanguageSwitch();
        // Переключатель в шапке редактора показывает ту же модель.
        window.dispatchEvent(new CustomEvent('drone-model-changed'));
    }

    /**
     * Сменить модель выбранного дрона (Базовый <-> Мини 2): 3D-модель пересоберётся
     * сама (drone/index.ts, syncDrones), язык редактора подстроится под модель.
     */
    function setDroneModel(id: string, model: DroneModelId) {
        const drone = drones[id];
        if (!drone || drone.model === model || drone.running) return;
        const profile = DRONE_MODELS[model];
        stopLuaScript(id);
        stopPythonScript(id);
        if (id === currentDroneId && currentScriptLanguage === 'python') {
            drone.pythonScript = getEditorValue();
        }
        drone.model = model;
        // Имя по умолчанию следует за моделью: «Пионер Базовый 1» -> «Пионер Мини 2 · 1».
        const defaultName = drone.name.match(/^Пионер (?:Базовый|Мини 2(?: ·)?) (\d+)$/);
        if (defaultName) {
            drone.name = /\d$/.test(profile.namePrefix) ? `${profile.namePrefix} · ${defaultName[1]}` : `${profile.namePrefix} ${defaultName[1]}`;
        }
        // Программа на чужой библиотеке не запустится - даём шаблон своей.
        // Выбранная библиотека не годится новой модели (SDK1 у Мини 2) - берётся библиотека модели.
        if (drone.pythonSdk && !profile.pythonSdks.includes(drone.pythonSdk)) drone.pythonSdk = undefined;
        applyDefaultScriptForSdk(drone);
        // Язык, справочник, примеры и кнопка «На дрон» подстраиваются по этому событию.
        emitDroneSelectionChanged(id);
        if (id === currentDroneId) {
            setEditorValue(currentScriptLanguage === 'lua' ? drone.script : drone.pythonScript);
        }
        updateList();
        if (onSceneUpdate) onSceneUpdate();
        log(`${drone.name}: модель - ${profile.title}`, 'success');
    }

    function updateList() {
        renderModelSwitch();
        if (!listEl) {
            return;
        }

        const droneIds = Object.keys(drones);
        listEl.innerHTML = '';
        reportDroneManagerDebug('H1', 'Rendering drone manager list', {
            currentDroneId,
            drones: droneIds.map((id) => ({
                id,
                name: drones[id]?.name,
                ip: drones[id]?.pythonConnection?.ip,
                mavlinkPort: drones[id]?.pythonConnection?.mavlinkPort,
                cameraPort: drones[id]?.pythonConnection?.cameraPort,
                connectionMethod: drones[id]?.pythonConnection?.connectionMethod
            }))
        });

        if (dom.listCount) {
            dom.listCount.textContent = `${droneIds.length} ${droneIds.length === 1 ? 'дрон' : droneIds.length < 5 ? 'дрона' : 'дронов'}`;
        }

        if (dom.delBtn) {
            dom.delBtn.disabled = droneIds.length <= 1 || !getActiveDroneId();
        }

        if (droneIds.length === 0) {
            const emptyState = document.createElement('div');
            emptyState.className = 'swarm-list__empty';
            emptyState.textContent = 'Список роя пуст. Добавьте первый дрон, чтобы начать работу.';
            listEl.appendChild(emptyState);
            listEl.removeAttribute('aria-activedescendant');
            renderConnectionDetails();
            refreshActionsState();
            return;
        }

        if (pendingDeleteId && !drones[pendingDeleteId]) {
            pendingDeleteId = null;
        }
        const canDelete = droneIds.length > 1;

        // machine_id юнитов роя (Swarm Kit) - тот же, что видит pioneer_swarm в программе.
        const machineIds = assignMachineIds(droneIds.map((id) => ({ id, name: drones[id].name })));
        droneIds.forEach((id) => {
            const isSelected = id === currentDroneId;
            const isConfirming = canDelete && id === pendingDeleteId;
            const item = document.createElement('div');
            item.id = `drone-list-item-${id}`;
            item.className = `pk-row${isSelected ? ' is-selected' : ''}`;
            item.dataset.droneId = id;
            item.tabIndex = isSelected ? 0 : -1;
            item.setAttribute('role', 'option');
            item.setAttribute('aria-selected', isSelected ? 'true' : 'false');

            const icon = document.createElement('span');
            icon.className = 'pk-row__icon';
            icon.setAttribute('aria-hidden', 'true');
            icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="7" cy="7" r="2.05"></circle><circle cx="17" cy="7" r="2.05"></circle><circle cx="7" cy="17" r="2.05"></circle><circle cx="17" cy="17" r="2.05"></circle><rect x="9.5" y="9.5" width="5" height="5" rx="1.5"></rect><path d="M8.6 8.6 10 10"></path><path d="M15.4 8.6 14 10"></path><path d="M8.6 15.4 10 14"></path><path d="M15.4 15.4 14 14"></path></svg>';

            const text = document.createElement('span');
            text.className = 'pk-row__text';

            const name = document.createElement('span');
            name.className = 'pk-row__name';
            name.textContent = drones[id].name;

            const meta = document.createElement('span');
            meta.className = 'pk-row__meta';
            const onboard = usesOnboardSdk(drones[id]);
            meta.textContent = isConfirming
                ? 'Удалить этого дрона?'
                : onboard ? `SDK 2 · ${machineIds.get(id) ?? 'pioneer_sdk2'}` : getDroneAddress(id);

            text.appendChild(name);
            text.appendChild(meta);
            item.appendChild(icon);
            item.appendChild(text);
            item.title = onboard && machineIds.has(id)
                ? `${drones[id].name} · Swarm Kit: machine_id ${machineIds.get(id)} · ${getDroneTransportSummary(id)}`
                : `${drones[id].name} · ${getDroneTransportSummary(id)}`;

            if (isConfirming) {
                const confirm = document.createElement('span');
                confirm.className = 'swarm-list__confirm';
                const yes = document.createElement('button');
                yes.type = 'button';
                yes.className = 'btn-secondary btn--sm btn--danger';
                yes.dataset.action = 'delete-confirm';
                yes.textContent = 'Удалить';
                const no = document.createElement('button');
                no.type = 'button';
                no.className = 'btn-secondary btn--sm';
                no.dataset.action = 'delete-cancel';
                no.textContent = 'Отмена';
                confirm.appendChild(yes);
                confirm.appendChild(no);
                item.appendChild(confirm);
            } else {
                if (canDelete) {
                    const action = document.createElement('button');
                    action.type = 'button';
                    action.className = 'pk-row__action';
                    action.dataset.action = 'delete';
                    action.setAttribute('aria-label', `Удалить дрон ${drones[id].name}`);
                    action.title = 'Удалить';
                    action.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 7h14"></path><path d="M8 7V5.8A1.8 1.8 0 0 1 9.8 4h4.4A1.8 1.8 0 0 1 16 5.8V7"></path><path d="M6.2 7 7 18a2 2 0 0 0 2 1.8h6a2 2 0 0 0 2-1.8L17.8 7"></path><path d="M10 11v5"></path><path d="M14 11v5"></path></svg>';
                    item.appendChild(action);
                }
            }
            listEl.appendChild(item);
        });

        const activeDroneId = getActiveDroneId();
        if (activeDroneId) {
            listEl.setAttribute('aria-activedescendant', `drone-list-item-${activeDroneId}`);
        } else {
            listEl.removeAttribute('aria-activedescendant');
        }
        renderConnectionDetails();
        refreshActionsState();
    }

    const bind = () => {
        const showAddModels = (open: boolean) => {
            if (dom.addModels) dom.addModels.hidden = !open;
            dom.addToggle?.setAttribute('aria-expanded', String(open));
        };
        dom.addToggle?.addEventListener('click', () => showAddModels(Boolean(dom.addModels?.hidden)));
        dom.addModels?.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            showAddModels(false);
            dom.addToggle?.focus();
        });
        for (const group of [dom.modelSeg, dom.languageSeg]) {
            group?.addEventListener('keydown', (event) => {
                const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>('[role="radio"]:enabled'));
                const index = buttons.indexOf(event.target as HTMLButtonElement);
                if (index < 0) return;
                let next: number;
                switch (event.key) {
                    case 'ArrowRight': case 'ArrowDown': next = (index + 1) % buttons.length; break;
                    case 'ArrowLeft': case 'ArrowUp': next = (index + buttons.length - 1) % buttons.length; break;
                    case 'Home': next = 0; break;
                    case 'End': next = buttons.length - 1; break;
                    default: return;
                }
                event.preventDefault();
                buttons[next].focus();
                buttons[next].click();
            });
        }
        const itemFromEvent = (event: Event) => {
            const target = event.target as HTMLElement | null;
            return target?.closest('.pk-row[data-drone-id]') as HTMLElement | null;
        };

        const focusRow = (droneId: string, selector = '') => {
            const row = listEl?.querySelector(`[data-drone-id="${droneId}"]`) as HTMLElement | null;
            const control = selector ? row?.querySelector(selector) as HTMLElement | null : null;
            (control || row)?.focus();
        };

        listEl?.addEventListener('click', (event) => {
            const item = itemFromEvent(event);
            const droneId = item?.dataset.droneId;
            if (!droneId) return;

            const actionEl = (event.target as HTMLElement).closest('[data-action]') as HTMLElement | null;
            const action = actionEl?.dataset.action;
            if (action === 'delete') {
                pendingDeleteId = droneId;
                updateList();
                focusRow(droneId, '[data-action="delete-cancel"]');
                return;
            }
            if (action === 'delete-cancel') {
                pendingDeleteId = null;
                updateList();
                focusRow(droneId);
                return;
            }
            if (action === 'delete-confirm') {
                pendingDeleteId = null;
                deleteDrone(droneId);
                const active = getActiveDroneId();
                if (active) focusRow(active);
                return;
            }

            pendingDeleteId = null;
            switchDrone(droneId);
            updateList();
            focusRow(droneId);
        });

        listEl?.addEventListener('dblclick', (event) => {
            if ((event.target as HTMLElement).closest('[data-action]')) return;
            const droneId = itemFromEvent(event)?.dataset.droneId;
            if (!droneId) return;
            switchDrone(droneId);
            updateList();
            focusConnectionCard();
        });

        listEl?.addEventListener('keydown', (event) => {
            const keyTarget = event.target as HTMLElement | null;
            if (event.key === 'Escape' && pendingDeleteId) {
                const cancelledId = pendingDeleteId;
                pendingDeleteId = null;
                updateList();
                focusRow(cancelledId);
                return;
            }

            // Enter/Space on a focused row selects it: rows are options, not buttons.
            if ((event.key === 'Enter' || event.key === ' ') && keyTarget?.classList.contains('pk-row')) {
                const droneId = keyTarget.dataset.droneId;
                if (!droneId) return;
                event.preventDefault();
                pendingDeleteId = null;
                switchDrone(droneId);
                updateList();
                focusRow(droneId);
                return;
            }

            if (keyTarget?.closest('[data-action]')) return;
            const droneIds = Object.keys(drones);
            if (droneIds.length === 0) return;

            const currentIndex = Math.max(0, droneIds.indexOf(currentDroneId));
            const nextIndex = event.key === 'ArrowDown'
                ? Math.min(droneIds.length - 1, currentIndex + 1)
                : event.key === 'ArrowUp'
                    ? Math.max(0, currentIndex - 1)
                    : -1;
            if (nextIndex < 0) return;

            event.preventDefault();
            pendingDeleteId = null;
            const nextDroneId = droneIds[nextIndex];
            switchDrone(nextDroneId);
            updateList();
            focusRow(nextDroneId);
        });

        const addDrone = (model: DroneModelId) => {
            const profile = DRONE_MODELS[model];
            const num = Object.keys(drones).length + 1;
            const id = `drone_${num}_${Date.now()}`;
            // «Пионер Мини 2 · 3», чтобы номер не сливался с цифрой в названии модели.
            const name = /\d$/.test(profile.namePrefix) ? `${profile.namePrefix} · ${num}` : `${profile.namePrefix} ${num}`;
            const sourceDroneId = getActiveDroneId() || currentDroneId;
            const sourceConnection = ensureDronePythonConnectionSettings(sourceDroneId);
            const nextPort = getNextAvailableMavlinkPort(sourceConnection.mavlinkPort || 8001);
            const preferredCameraPort = sourceConnection.cameraPort || ((sourceConnection.mavlinkPort || 8001) + 10000);
            const nextCameraPort = getNextAvailableCameraPort(preferredCameraPort);
            const { x, y } = newDroneSpawn(model);

            const created = createDroneState(id, name, x, y, 0, model);
            applyDefaultScriptForSdk(created);
            const createdConnection = ensureDronePythonConnectionSettings(id);
            createdConnection.executionTarget = sourceConnection.executionTarget;
            createdConnection.simulator = sourceConnection.simulator;
            createdConnection.allowExternalBridge = false;
            createdConnection.name = name;
            createdConnection.ip = sourceConnection.ip;
            createdConnection.mavlinkPort = nextPort;
            createdConnection.cameraPort = nextCameraPort;
            createdConnection.connectionMethod = sourceConnection.connectionMethod;
            createdConnection.device = sourceConnection.device;
            createdConnection.baud = sourceConnection.baud;
            createdConnection.logger = sourceConnection.logger;
            createdConnection.logConnection = sourceConnection.logConnection;
            createdConnection.pythonExecutable = sourceConnection.pythonExecutable;

            emitConnectionSettingsChanged(id);
            reportDroneManagerDebug('H5', 'Created drone from manager', { id, name });
            switchDrone(id);
            updateList();
            showAddModels(false);
            focusRow(id);
            log(usesOnboardSdk(created)
                ? `Добавлен новый дрон: ${name} (Python, pioneer_sdk2)`
                : `Добавлен новый дрон: ${name} (${createdConnection.ip}:${createdConnection.mavlinkPort}, camera:${createdConnection.cameraPort}, ${createdConnection.connectionMethod})`, 'success');
        };
        dom.addBtn?.addEventListener('click', () => addDrone('pioneer-basic'));
        dom.addMini2Btn?.addEventListener('click', () => addDrone('pioneer-mini2'));
        dom.modelSeg?.addEventListener('click', (event) => {
            const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-drone-model]');
            const model = button?.dataset.droneModel;
            if (!button || button.disabled || !model || !(model in DRONE_MODELS)) return;
            setDroneModel(currentDroneId, model as DroneModelId);
        });

        // Язык программы выбранного дрона: Lua, Python с SDK1 или SDK2, блоки.
        dom.languageSeg?.addEventListener('click', (event) => {
            const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-drone-language]');
            const choice = button?.dataset.droneLanguage as ProgramLanguageChoice | undefined;
            const drone = drones[currentDroneId];
            if (!button || button.disabled || !choice || !drone || drone.running) return;
            if (!languageChoicesFor(drone.model).includes(choice)) return;
            window.dispatchEvent(new CustomEvent<{ choice: ProgramLanguageChoice }>('drone-language-request', { detail: { choice } }));
        });
        // Редактор (language-selector) применил язык - кнопки показывают его.
        window.addEventListener('drone-language-changed', updateList);

        // Запрос смены модели из шапки редактора (editor-model-switch.ts).
        window.addEventListener('drone-model-request', (event) => {
            const model = (event as CustomEvent<{ model?: string }>).detail?.model;
            if (model && model in DRONE_MODELS) setDroneModel(currentDroneId, model as DroneModelId);
        });

        dom.delBtn?.addEventListener('click', () => {
            const id = getActiveDroneId();
            if (id) deleteDrone(id);
        });
    };

    function deleteDrone(id: string) {
        if (Object.keys(drones).length <= 1) {
            log('Нельзя удалить последний дрон.', 'error');
            return;
        }
        if (!drones[id]) {
            return;
        }

        const wasCurrent = id === currentDroneId;
        stopLuaScript(id);
        const droneBeingDeleted = drones[id];
        droneBeingDeleted.running = false;
        droneBeingDeleted.status = 'ОСТАНОВЛЕН';
        droneBeingDeleted.pendingLocalPoint = false;
        droneBeingDeleted.pendingLocalPointSource = null;
        droneBeingDeleted.pendingLocalPointTarget = null;
        droneBeingDeleted.pointReachedFlag = false;
        stopPythonScript(id);
        disposePythonRunState(id);
        void setExternalBridgeEnabled(id, false);
        removeDroneState(id);

        const nextDroneId = Object.keys(drones)[0] || null;
        if (!nextDroneId) {
            setEditorValue('');
            updateList();
            if (onSceneUpdate) onSceneUpdate();
            return;
        }

        if (wasCurrent) {
            setCurrentDrone(nextDroneId);
            emitDroneSelectionChanged(nextDroneId);
            const nextCode = currentScriptLanguage === 'lua'
                ? drones[nextDroneId].script
                : drones[nextDroneId].pythonScript;
            setEditorValue(nextCode);
        }
        updateList();
        if (onSceneUpdate) onSceneUpdate();
        log(`Удалён дрон: ${id}`, 'info');
    }

    return {
        bind,
        switchDrone,
        updateList
    };
}
