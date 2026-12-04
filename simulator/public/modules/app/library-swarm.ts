import { usesOnboardSdk, type DroneModelId } from '../core/drone-models.js';
import { drones } from '../core/state.js';
import { swarmPartnerFiles } from '../python/swarm/example-roles.js';
import { assignMachineIds } from '../python/swarm/machine-id.js';
import { createManagedDrone, managedDroneName, newDroneSpawn } from '../ui/managers/drone-manager/create-drone.js';
import type { UICallbacks } from '../ui/index.js';
import { fetchLibraryExampleContent } from './open-library-example.js';

type SceneManager = NonNullable<UICallbacks['sceneManager']>;
const preparedScenes = new WeakMap<SceneManager, string>();
const leaderScripts = new WeakMap<(typeof drones)[string], string>();
const isLeader = (file: string | null) => file?.endsWith('/swarm_05_follow_leader.py');
const isFollower = (file: string | null) => file && /\/swarm_(05_follow|08_formation)_follower\.py$/.test(file);

export function isPreparedSwarmScene(manager: SceneManager | undefined): boolean {
    const marker = manager && preparedScenes.get(manager);
    return Boolean(marker && manager?.list().some(item => item.id === marker));
}

export function rememberSwarmScene(manager: SceneManager, droneId: string) {
    const marker = manager.list().find(item => item.sceneType === 'flag');
    if (marker) preparedScenes.set(manager, marker.id);
    const drone = drones[droneId];
    const spawn = newDroneSpawn(drone.model, droneId, drone.pos);
    Object.assign(drone.pos, spawn);
    Object.assign(drone.target_pos, spawn);
}

function peersOf(id: string) {
    return Object.values(drones).filter(drone => drone.id !== id && usesOnboardSdk(drone));
}

function sceneLeader(id: string, model: DroneModelId, path: string, files: readonly (string | null)[]) {
    const existing = Object.values(drones);
    const peers = peersOf(id);
    const extra = files.slice(peers.length).map((file, index) => ({
        id: 'new-' + index, name: managedDroneName(model, existing.length + index + 1), file
    }));
    const machineIds = assignMachineIds([...existing, ...extra]);
    const leader = isLeader(path) ? id : peers.find(peer => leaderScripts.get(peer) === peer.pythonScript)?.id
        ?? extra.find(peer => isLeader(peer.file))?.id ?? peers.find(peer => machineIds.get(peer.id) === 'pioneer1')?.id ?? peers[0]?.id;
    return leader && machineIds.get(leader);
}

export async function prepareSwarmPeers(id: string, model: DroneModelId, path: string, signal: AbortSignal) {
    const files = swarmPartnerFiles(path);
    const existing = Math.min(files.length, peersOf(id).length);
    const programs = await Promise.all(files.slice(existing).map(file =>
        file ? fetchLibraryExampleContent(file, 'python-sdk2', signal) : null));
    const adapt = (file: string | null, program: string) => {
        const leader = isFollower(file) && sceneLeader(id, model, path, files);
        return leader && leader !== 'pioneer1' ? program.replace(/^LEADER = 'pioneer1'.*$/m,
            `LEADER = '${leader}'  # Ведущий на этой сцене симулятора`) : program;
    };
    return {
        programForScene: (code: string) => adapt(path, code),
        check() {
            if (peersOf(id).length < existing) throw new Error('Состав роя изменился. Откройте пример ещё раз.');
        },
        commit() {
            // Only boards created here receive a program. Peers already on the scene keep their editor and pose.
            if (isLeader(path)) leaderScripts.set(drones[id], drones[id].pythonScript);
            for (let slot = peersOf(id).length; slot < files.length; slot++) {
                const content = programs[slot - existing];
                const program = content && adapt(files[slot], content);
                const peer = createManagedDrone(model, id, 'pioneer_sdk2');
                if (program) peer.pythonScript = program;
                if (isLeader(files[slot])) leaderScripts.set(peer, peer.pythonScript);
                window.dispatchEvent(new CustomEvent('drone-connection-settings-changed', { detail: { droneId: peer.id } }));
            }
        }
    };
}
