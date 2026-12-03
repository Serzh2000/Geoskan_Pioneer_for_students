import { log } from '../../../shared/logging/logger.js';
import { droneModelProfile, usesOnboardSdk } from '../../../core/drone-models.js';
import { drones, ensureDronePythonConnectionSettings } from '../../../core/state.js';
import type { PioneerConnectionMethod } from '../../../core/state.js';
import { clearExternalBridgeQueue, isExternalBridgeEnabled, setExternalBridgeEnabled } from '../../../python/external-bridge.js';
import { stopPythonScript } from '../../../python/index.js';
import { scriptRunToken } from '../../../core/script-runs.js';
import type { DroneManagerDom } from './dom.js';

type ConnectionPanelOptions = {
    dom: DroneManagerDom;
    getActiveDroneId: () => string | null;
    emitConnectionSettingsChanged: (droneId: string) => void;
    onSceneUpdate?: () => void;
    refreshUi: () => void;
};

const BRIDGE_SUMMARY_TEXT = 'Подключите программу из IDLE или PyCharm к выбранному дрону симулятора.';

function buildBridgeSnippet(droneId: string): string {
    const connection = ensureDronePythonConnectionSettings(droneId);
    return `from pioneer_sdk import Pioneer\n\npioneer = Pioneer(\n    ip="${window.location.origin}",\n    mavlink_port=${connection.mavlinkPort},\n)`;
}

function buildCameraSnippet(droneId: string): string {
    const connection = ensureDronePythonConnectionSettings(droneId);
    return `from pioneer_sdk import Camera\n\ncamera = Camera(ip="${window.location.origin}", port=${connection.cameraPort})`;
}

export function createConnectionPanel(options: ConnectionPanelOptions) {
    const { dom, getActiveDroneId, emitConnectionSettingsChanged, onSceneUpdate, refreshUi } = options;

    const focusConnectionCard = () => {
        const control = dom.bridgeToggle && !dom.bridgeToggle.disabled ? dom.bridgeToggle
            : dom.modelSeg?.querySelector<HTMLButtonElement>('[aria-checked="true"]');
        control?.focus();
    };

    const renderConnectionForm = () => {
        const activeDroneId = getActiveDroneId();
        const formControls = [
            dom.ipEl,
            dom.mavlinkPortEl,
            dom.cameraPortEl,
            dom.connectionMethodEl
        ];
        if (!activeDroneId || !drones[activeDroneId]) {
            formControls.forEach((element) => {
                if (element) {
                    element.disabled = true;
                }
            });
            return;
        }

        const connection = ensureDronePythonConnectionSettings(activeDroneId);
        if (dom.ipEl) dom.ipEl.value = connection.ip;
        if (dom.mavlinkPortEl) dom.mavlinkPortEl.value = String(connection.mavlinkPort);
        if (dom.cameraPortEl) dom.cameraPortEl.value = String(connection.cameraPort);
        if (dom.connectionMethodEl) dom.connectionMethodEl.value = connection.connectionMethod;

        const canConfigureExternalBridge = connection.allowExternalBridge;
        const isSerial = connection.connectionMethod === 'serial';
        if (dom.ipEl) dom.ipEl.disabled = !canConfigureExternalBridge;
        if (dom.mavlinkPortEl) dom.mavlinkPortEl.disabled = !canConfigureExternalBridge || isSerial;
        if (dom.cameraPortEl) dom.cameraPortEl.disabled = !canConfigureExternalBridge;
        if (dom.connectionMethodEl) dom.connectionMethodEl.disabled = !canConfigureExternalBridge;
    };

    const updateActionsState = () => {
        const activeDroneId = getActiveDroneId();
        const hasSelection = Boolean(activeDroneId);
        if (dom.stopPythonBtn) {
            dom.stopPythonBtn.disabled = !hasSelection;
        }
        if (dom.resetExternalControlBtn) {
            dom.resetExternalControlBtn.disabled = !hasSelection;
        }
        if (dom.bridgeEnableBtn && dom.bridgeDisableBtn) {
            const bridgeEnabled = activeDroneId ? isExternalBridgeEnabled(activeDroneId) : false;
            // One toggle button is visible at a time: enable while denied, disable while allowed.
            dom.bridgeEnableBtn.hidden = bridgeEnabled;
            dom.bridgeDisableBtn.hidden = !bridgeEnabled;
            dom.bridgeEnableBtn.disabled = !activeDroneId || bridgeEnabled;
            dom.bridgeDisableBtn.disabled = !activeDroneId || !bridgeEnabled;
            // Пионер Мини 2 управляется программой на его борту (pioneer_sdk2),
            // внешнего MAVLink-подключения у него нет.
            const onboardOnly = !!activeDroneId && usesOnboardSdk(drones[activeDroneId]);
            if (dom.bridgeToggle) {
                dom.bridgeToggle.checked = bridgeEnabled;
                dom.bridgeToggle.disabled = !activeDroneId || (onboardOnly && !bridgeEnabled);
            }
            dom.bridgeCodeStep?.classList.toggle('is-off', !bridgeEnabled);
            document.querySelectorAll<HTMLButtonElement>('#swarm-bridge-code-step [data-copy-target]').forEach((button) => { button.disabled = !bridgeEnabled; });
        }
    };

    const setBridgeStatus = (label: string, tone: 'plain' | 'success' | 'warning') => {
        if (!dom.bridgeStatus) return;
        dom.bridgeStatus.textContent = label;
        dom.bridgeStatus.dataset.tone = tone;
    };

    const renderBridgeCard = () => {
        const activeDroneId = getActiveDroneId();
        if (!dom.bridgeStatus || !dom.bridgeSummary || !dom.bridgeTransport) {
            updateActionsState();
            return;
        }

        dom.bridgeSummary.textContent = BRIDGE_SUMMARY_TEXT;
        if (!activeDroneId || !drones[activeDroneId]) {
            setBridgeStatus('Выключен', 'plain');
            dom.bridgeTransport.textContent = '';
            if (dom.bridgeSnippet) dom.bridgeSnippet.textContent = 'pioneer = Pioneer()';
            if (dom.bridgeCameraSnippet) dom.bridgeCameraSnippet.textContent = 'camera = Camera()';
            updateActionsState();
            return;
        }

        const profile = droneModelProfile(drones[activeDroneId].model);
        const steps = dom.bridgeSummary.parentElement?.querySelector<HTMLElement>('.swarm-steps');
        const onboard = usesOnboardSdk(drones[activeDroneId]);
        const bridgeEnabled = isExternalBridgeEnabled(activeDroneId);
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
        if (steps) steps.hidden = !local || (onboard && !bridgeEnabled);
        if (onboard) {
            dom.bridgeSummary.textContent = `${profile.title} выполняет программу на борту через pioneer_sdk2. Откройте вкладку «Код», чтобы запустить её.`;
        } else if (!local) {
            dom.bridgeSummary.textContent = 'Для работы из IDLE или PyCharm запустите симулятор на своём компьютере. Здесь программу можно запустить во вкладке «Код».';
        }
        setBridgeStatus(bridgeEnabled ? 'Включён' : onboard ? 'На борту' : 'Выключен', bridgeEnabled ? 'success' : 'plain');
        const connection = ensureDronePythonConnectionSettings(activeDroneId);
        dom.bridgeTransport.textContent = `Порты: MAVLink ${connection.mavlinkPort}, камера ${connection.cameraPort}`;
        if (dom.bridgeCameraSnippet) dom.bridgeCameraSnippet.textContent = buildCameraSnippet(activeDroneId);
        if (dom.bridgeSnippet) dom.bridgeSnippet.textContent = buildBridgeSnippet(activeDroneId);
        updateActionsState();
    };

    const focusBridgeToggle = () => {
        if (dom.bridgeToggle && !dom.bridgeToggle.disabled) dom.bridgeToggle.focus();
    };

    const applyToCurrentDroneConnection =(updater: (droneId: string) => void) => {
        const activeDroneId = getActiveDroneId();
        if (!activeDroneId || !drones[activeDroneId]) {
            return;
        }

        ensureDronePythonConnectionSettings(activeDroneId);
        updater(activeDroneId);
        emitConnectionSettingsChanged(activeDroneId);
        renderConnectionForm();
        renderBridgeCard();
        if (onSceneUpdate) onSceneUpdate();
    };

    const resetExternalControlForDrone = async (droneId: string): Promise<void> => {
        const drone = drones[droneId];
        if (drone && scriptRunToken(drone, 'python')) {
            stopPythonScript(droneId);
        }
        await setExternalBridgeEnabled(droneId, false);
        await clearExternalBridgeQueue();
        renderConnectionForm();
        renderBridgeCard();
        refreshUi();
        if (onSceneUpdate) onSceneUpdate();
    };

    const bind = () => {
        dom.bridgeToggle?.addEventListener('change', () => {
            (dom.bridgeToggle?.checked ? dom.bridgeEnableBtn : dom.bridgeDisableBtn)?.click();
        });

        document.querySelectorAll<HTMLButtonElement>('#swarm-bridge-code-step [data-copy-target]').forEach((button) => {
            button.addEventListener('click', () => {
                const text = document.getElementById(button.dataset.copyTarget ?? '')?.textContent ?? '';
                if (!text) return;
                const label = button.textContent;
                navigator.clipboard?.writeText(text).then(() => {
                    button.textContent = 'Скопировано';
                }, () => {
                    button.textContent = 'Не удалось скопировать';
                }).finally(() => window.setTimeout(() => { button.textContent = label; }, 1500));
            });
        });

        dom.bridgeEnableBtn?.addEventListener('click', () => {
            const activeDroneId = getActiveDroneId();
            if (!activeDroneId) return;
            setBridgeStatus('Ожидание', 'warning');
            void setExternalBridgeEnabled(activeDroneId, true)
                .then(() => {
                    if (isExternalBridgeEnabled(activeDroneId)) log(`Управление из Python разрешено для ${drones[activeDroneId]?.name || activeDroneId}`, 'success');
                })
                .catch((error: unknown) => {
                    log(error instanceof Error ? error.message : 'Не удалось разрешить управление из Python.', 'error');
                })
                .finally(() => {
                    renderConnectionForm();
                    renderBridgeCard();
                    focusBridgeToggle();
                });
        });

        dom.bridgeDisableBtn?.addEventListener('click', () => {
            const activeDroneId = getActiveDroneId();
            if (!activeDroneId) return;
            void setExternalBridgeEnabled(activeDroneId, false).then(async () => {
                await clearExternalBridgeQueue();
                log(`Управление из Python запрещено, очередь очищена для ${drones[activeDroneId]?.name || activeDroneId}`, 'info');
                renderBridgeCard();
                focusBridgeToggle();
            });
        });

        dom.stopPythonBtn?.addEventListener('click', () => {
            const activeDroneId = getActiveDroneId();
            if (!activeDroneId) return;
            const drone = drones[activeDroneId];
            if (!drone || !scriptRunToken(drone, 'python')) {
                log(`Для ${drones[activeDroneId]?.name || activeDroneId} сейчас нет активного Python-выполнения.`, 'info');
                return;
            }
            stopPythonScript(activeDroneId);
            renderBridgeCard();
            refreshUi();
            if (onSceneUpdate) onSceneUpdate();
            log(`Python остановлен для ${drones[activeDroneId]?.name || activeDroneId}.`, 'info');
        });

        dom.resetExternalControlBtn?.addEventListener('click', () => {
            const activeDroneId = getActiveDroneId();
            if (!activeDroneId) return;
            void resetExternalControlForDrone(activeDroneId).then(() => {
                log(`Внешнее управление сброшено для ${drones[activeDroneId]?.name || activeDroneId}: Python остановлен, внешние команды запрещены, очередь очищена.`, 'info');
            });
        });

        dom.ipEl?.addEventListener('input', () => applyToCurrentDroneConnection((droneId) => {
            drones[droneId].pythonConnection.ip = dom.ipEl?.value.trim() || '192.168.4.1';
        }));
        dom.mavlinkPortEl?.addEventListener('input', () => applyToCurrentDroneConnection((droneId) => {
            const nextValue = Number.parseInt(dom.mavlinkPortEl?.value || '8001', 10);
            drones[droneId].pythonConnection.mavlinkPort = Number.isFinite(nextValue) ? nextValue : 8001;
        }));
        dom.cameraPortEl?.addEventListener('input', () => applyToCurrentDroneConnection((droneId) => {
            const nextValue = Number.parseInt(dom.cameraPortEl?.value || '18001', 10);
            drones[droneId].pythonConnection.cameraPort = Number.isFinite(nextValue) ? nextValue : 18001;
        }));
        dom.connectionMethodEl?.addEventListener('change', () => applyToCurrentDroneConnection((droneId) => {
            drones[droneId].pythonConnection.connectionMethod = (dom.connectionMethodEl?.value || 'udpout') as PioneerConnectionMethod;
        }));
    };

    return {
        bind,
        focusConnectionCard,
        renderBridgeCard,
        renderConnectionForm,
        resetExternalControlForDrone,
        updateActionsState
    };
}
