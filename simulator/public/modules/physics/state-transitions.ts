import type { DroneState, Vector3 } from '../core/state.js';
import { completeLanding, setDroneFsmState } from '../autopilot/fsm.js';
import { triggerLuaCallback } from '../lua/index.js';
import { log } from '../shared/logging/logger.js';
import {
    applyCrashState,
    shouldCrashOnGroundImpact
} from './events.js';
import { supportHeightBelow, terrainHeightAt } from './ground.js';
import { droneCollisionClearance } from './constants.js';
import { measureSurfaceBelow } from '../sensors/downward.js';

// Высота падения - от высшей точки полёта над землёй, а не от прошлого шага физики:
// шаг 1/120 с даёт сантиметры, и порог GROUND_IMPACT_MIN_HEIGHT никогда не пропускал удар.
const apexZ = new WeakMap<DroneState, number>();

function trackApex(simState: DroneState): number {
    const apex = Math.max(apexZ.get(simState) ?? simState.pos.z, simState.pos.z);
    apexZ.set(simState, apex);
    return apex;
}

function stopDroneAtGround(simState: DroneState) {
    setDroneFsmState(simState, 'IDLE');
    simState.vel = { x: 0, y: 0, z: 0 };
    simState.target_pos = { ...simState.pos };
    simState.target_alt = simState.pos.z;
    apexZ.delete(simState);
}

function descentSurface(simState: DroneState, prevZ: number, reach = 0) {
    let ground = terrainHeightAt(simState.pos.x, simState.pos.y);
    let landingSupport;
    if (simState.pos.z <= prevZ) {
        // Probe from above the swept descent so a roof crossed this step is still visible.
        const from = { ...simState.pos, z: prevZ + 1e-4 };
        const surface = measureSurfaceBelow(from, from.z - simState.pos.z + reach);
        const height = from.z - surface.range;
        // Paint and other thin ground markings still use the terrain contact plane.
        if (surface.object && height > ground + 0.08 && height <= prevZ + 1e-6) {
            ground = height;
            landingSupport = surface.object;
        }
    }
    return { ground, landingSupport };
}

// При посадке контакт возможен с рельефом или с опорой под дроном.
export function resolveGroundContact(simState: DroneState, id: string, prevPos: Vector3) {
    const { ground, landingSupport } = simState.fsmState === 'LANDING_PROCESS'
        ? descentSurface(simState, prevPos.z, droneCollisionClearance(simState.model, simState.orientation).wallRadius)
        : { ground: terrainHeightAt(simState.pos.x, simState.pos.y), landingSupport: undefined };
    const apex = trackApex(simState);
    if (simState.pos.z > ground) return landingSupport;

    const verticalImpactSpeed = Math.max(0, -simState.vel.z);
    const totalImpactSpeed = Math.sqrt(
        simState.vel.x ** 2
        + simState.vel.y ** 2
        + simState.vel.z ** 2
    );

    simState.pos.z = ground;
    const fallHeight = apex - ground;

    if (shouldCrashOnGroundImpact(fallHeight, verticalImpactSpeed, totalImpactSpeed, id)) {
        applyCrashState(
            simState,
            id,
            `жесткий удар о землю: h=${fallHeight.toFixed(2)}м, vz=${verticalImpactSpeed.toFixed(2)}м/с, v=${totalImpactSpeed.toFixed(2)}м/с`
        );
        return;
    }

    if (simState.fsmState === 'LANDING_PROCESS') {
        completeLanding(simState);
        stopDroneAtGround(simState);
        triggerLuaCallback(id, 7);
        return;
    }

    stopDroneAtGround(simState);
}

export function updateDisarmedFallState(simState: DroneState, id: string, dt: number, prevPos: Vector3) {
    const impactVel = { ...simState.vel };
    simState.vel.z -= 9.81 * dt;
    simState.pos.x += simState.vel.x * dt;
    simState.pos.y += simState.vel.y * dt;
    simState.pos.z += simState.vel.z * dt;

    const { ground } = descentSurface(simState, prevPos.z);
    const apex = trackApex(simState);
    if (simState.pos.z > ground) return;

    const verticalImpactSpeed = Math.max(0, -impactVel.z);
    const totalImpactSpeed = Math.sqrt(
        impactVel.x ** 2
        + impactVel.y ** 2
        + impactVel.z ** 2
    );
    simState.pos.z = ground;

    if (shouldCrashOnGroundImpact(apex - ground, verticalImpactSpeed, totalImpactSpeed, id)) {
        apexZ.delete(simState);
        simState.status = 'CRASHED';
        simState.running = false;
        simState.target_pos = { ...simState.pos };
        simState.target_alt = ground;
        simState.vel = { x: 0, y: 0, z: 0 };
        log(
            `[Physics] Дрон ${id} разрушен при ударе о землю: h=${(apex - ground).toFixed(2)}м, vz=${verticalImpactSpeed.toFixed(2)}м/с, v=${totalImpactSpeed.toFixed(2)}м/с.`,
            'warn'
        );
        triggerLuaCallback(id, 16);
        return;
    }

    stopDroneAtGround(simState);
    log(
        `[Physics] Дрон ${id} безопасно отключен после падения: h=${(apex - ground).toFixed(2)}м, vz=${verticalImpactSpeed.toFixed(2)}м/с.`,
        'info'
    );
}

export function updateCrashedState(simState: DroneState, dt: number) {
    const prevZ = simState.pos.z;
    simState.vel.z -= 9.81 * dt;
    simState.pos.x += simState.vel.x * dt;
    simState.pos.y += simState.vel.y * dt;
    simState.pos.z += simState.vel.z * dt;

    const { ground } = descentSurface(simState, prevZ);
    if (simState.pos.z <= ground) {
        simState.pos.z = ground;
        simState.vel = { x: 0, y: 0, z: 0 };
    }
}

// Дрон в покое стоит на своей опоре: рельефе, крыше, площадке. Поставленный выше - опускается на неё,
// оказавшийся внутри холма (карту загрузили, когда дрон уже стоял) - поднимается на поверхность.
export function updateGroundedState(simState: DroneState, dt: number) {
    const support = supportHeightBelow(simState);
    if (simState.pos.z > support) {
        simState.vel.z -= 9.81 * dt;
        simState.pos.z += simState.vel.z * dt;
        if (simState.pos.z <= support) {
            simState.pos.z = support;
            simState.vel.z = 0;
        }
    } else {
        simState.pos.z = support;
        simState.vel.z = 0;
    }
    simState.vel.x = 0;
    simState.vel.y = 0;
    simState.orientation.pitch = 0;
    simState.orientation.roll = 0;
}
