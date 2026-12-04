import { DRONE_MODELS, defaultPythonScriptFor, droneSdk, type DroneModelId, type PythonSdkId } from '../../../core/drone-models.js';
import { createDroneState, drones, ensureDronePythonConnectionSettings } from '../../../core/state.js';
import { droneCollisionClearance } from '../../../physics/constants.js';
import { getNextAvailableCameraPort, getNextAvailableMavlinkPort } from './helpers.js';

export function newDroneSpawn(model: DroneModelId, excludeId?: string, preferred?: { x: number; y: number }) {
    const radius = droneCollisionClearance(model).wallRadius;
    const occupied = Object.values(drones).filter(drone => drone.id !== excludeId).map((drone) => ({
        ...drone.pos, clearance: radius + droneCollisionClearance(drone.model).wallRadius + 0.02
    }));
    const free = (x: number, y: number) => occupied.every(drone => Math.hypot(x - drone.x, y - drone.y) >= drone.clearance);
    if (preferred && free(preferred.x, preferred.y)) return { x: preferred.x, y: preferred.y };
    for (let attempt = 0; attempt < 24; attempt++) {
        const x = (Math.random() - 0.5) * 4;
        const y = (Math.random() - 0.5) * 4;
        if (free(x, y)) return { x, y };
    }
    return { x: Math.max(2, ...occupied.map((drone) => drone.x + drone.clearance)), y: 0 };
}

export function managedDroneName(model: DroneModelId, num: number): string {
    const prefix = DRONE_MODELS[model].namePrefix;
    // «Пионер Мини 2 · 3», чтобы номер не сливался с цифрой в названии модели.
    return /\d$/.test(prefix) ? `${prefix} · ${num}` : `${prefix} ${num}`;
}

export function createManagedDrone(model: DroneModelId, sourceDroneId: string, sdk?: PythonSdkId) {
    const num = Object.keys(drones).length + 1;
    const id = `drone_${num}_${Date.now()}`;
    const name = managedDroneName(model, num);
    const sourceConnection = ensureDronePythonConnectionSettings(sourceDroneId);
    const nextPort = getNextAvailableMavlinkPort(sourceConnection.mavlinkPort || 8001);
    const preferredCameraPort = sourceConnection.cameraPort || ((sourceConnection.mavlinkPort || 8001) + 10000);
    const nextCameraPort = getNextAvailableCameraPort(preferredCameraPort);
    const { x, y } = newDroneSpawn(model);

    const created = createDroneState(id, name, x, y, 0, model);
    if (sdk) created.pythonSdk = sdk;
    created.pythonScript = defaultPythonScriptFor(droneSdk(created));
    const createdConnection = ensureDronePythonConnectionSettings(id);
    createdConnection.allowExternalBridge = false;
    createdConnection.name = name;
    createdConnection.ip = sourceConnection.ip;
    createdConnection.mavlinkPort = nextPort;
    createdConnection.cameraPort = nextCameraPort;
    createdConnection.connectionMethod = sourceConnection.connectionMethod;
    createdConnection.device = sourceConnection.device;
    createdConnection.baud = sourceConnection.baud;

    return created;
}
