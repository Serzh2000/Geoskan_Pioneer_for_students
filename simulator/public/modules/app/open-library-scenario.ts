import { isFixedCityMap } from '../environment/city-maps.js';
import { getAutopilotRuntimeConfig, setLibraryExampleAutopilot } from '../autopilot/params-runtime.js';
import type { DroneModelId, ExamplesSet } from '../core/drone-models.js';
import { currentDroneId, drones, resetState } from '../core/state.js';
import { beginMapSelection, prepareCityMap } from '../environment/kudrovo/loader.js';
import { recordSimulatorAction } from '../learning/guest-diagnostics.js';
import { describeExample } from '../ui/controls/example-metadata.js';
import type { UICallbacks } from '../ui/index.js';
import { stageSceneReplacement } from '../ui/scene-manager/scene-io.js';
import { sceneForLibraryExample } from './library-example-scene-data.js';
import { openLibraryExample } from './open-library-example.js';
import { isPreparedSwarmScene, prepareSwarmPeers, rememberSwarmScene } from './library-swarm.js';

function checkWorkspace(id: string, keepScene: boolean) {
    if (currentDroneId !== id) throw new Error('Выбранный дрон изменился. Откройте пример ещё раз.');
    if (drones[id]?.running || (!keepScene && Object.values(drones).some(drone => drone.running))) {
        throw new Error('Остановите полёт, чтобы открыть программу вместе с её сценой.');
    }
}

export async function openLibraryScenario(callbacks: UICallbacks, path: string, set: ExamplesSet, model: DroneModelId, signal?: AbortSignal) {
    const id = currentDroneId;
    const { modules } = describeExample(set, path, model);
    const swarm = set === 'python-sdk2' && modules.includes('swarm');
    const keepScene = () => swarm && isPreparedSwarmScene(callbacks.sceneManager);
    checkWorkspace(id, keepScene());
    signal?.throwIfAborted();
    const selection = beginMapSelection();
    const pending = signal ? AbortSignal.any([selection, signal]) : selection;
    const data = sceneForLibraryExample(path, set, model);
    const map = data.objects.find(entry => isFixedCityMap(entry.sceneType));
    if (map && isFixedCityMap(map.sceneType)) await prepareCityMap(map.sceneType, map.mapVersion);
    const peers = swarm ? await prepareSwarmPeers(id, model, path, pending) : undefined;
    pending.throwIfAborted();
    checkWorkspace(id, keepScene());
    await openLibraryExample(path, set, model, pending, undefined, () => {
        const retained = keepScene();
        checkWorkspace(id, retained);
        peers?.check();
        const staged = retained ? undefined : stageSceneReplacement(callbacks, data);
        return {
            programForScene: peers?.programForScene,
            rollback: () => staged?.rollback(),
            commit() {
                if (staged) {
                    staged.commit();
                    resetState(id);
                    callbacks.sceneManager!.resetDroneOrigin();
                    if (swarm) rememberSwarmScene(callbacks.sceneManager!, id);
                }
                peers?.commit();
                const values: Record<string, number> = {};
                if (modules.includes('gnss')) {
                    values.Flight_com_navSystem = 0;
                    values.Sensors_rates_gps = getAutopilotRuntimeConfig().sensors.gpsRate || 5;
                    if (model === 'pioneer-basic') values.BoardPioneer_modules_gnss = 1;
                }
                setLibraryExampleAutopilot(id, values);
                callbacks.onSceneUpdate?.();
            }
        };
    });
    recordSimulatorAction('example_open', set, path);
}
