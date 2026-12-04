import * as THREE from 'three';
import { getAutopilotRuntimeConfig } from '../autopilot/params-runtime.js';
import { isAutopilotFailsafeActive } from '../autopilot/fsm-runtime.js';
import type { DroneState } from '../core/state.js';
import { completePointReached, completeTakeoff, isMovementReached, setDroneFsmState } from '../autopilot/fsm.js';
import { teachingAltitudeBlocksArrival } from './teaching-altitude.js';
import { triggerLuaCallback } from '../lua/index.js';
import { getObstacles } from '../drone/index.js';
import { supportHeightBelow, supportObjectBelow, terrainHeightAt } from './ground.js';
import { droneCollisionClearance } from './constants.js';
import { TAKEOFF_REACHED_EPSILON } from '../autopilot/fsm-internals.js';
import { log } from '../shared/logging/logger.js';
import { shouldDispatchLuaEvent } from '../lua/mission-guard.js';
import { obstacleHasCollision, sampleSegmentPoints, worldSolidHit } from './collisions.js';
import { worldSolidsNear } from '../world/runtime.js';

export const AIRBORNE_ALTITUDE_EPSILON = 0.1;
export const GROUND_IMPACT_MIN_HEIGHT = 0.5;
export const GROUND_IMPACT_VERTICAL_SPEED_THRESHOLD = 5.0;
export const GROUND_IMPACT_TOTAL_SPEED_THRESHOLD = 7.0;

export function disarmAtCurrentPosition(simState: DroneState, id: string, reason: string) {
    const support = supportHeightBelow(simState);
    if (simState.pos.z > support + AIRBORNE_ALTITUDE_EPSILON) {
        beginDisarmedFall(simState, id, reason);
        return;
    }
    setDroneFsmState(simState, 'IDLE');
    simState.pendingLocalPoint = false;
    simState.pendingLocalPointSource = null;
    simState.pendingLocalPointTarget = null;
    simState.pointReachedFlag = false;
    simState.vel = { x: 0, y: 0, z: 0 };
    simState.target_pos = { ...simState.pos, z: support };
    simState.target_alt = support;
}

export function beginDisarmedFall(simState: DroneState, id: string, reason: string) {
    if (simState.status === 'CRASHED' || simState.status === 'DISARMED_FALL') return;

    simState.status = 'DISARMED_FALL';
    simState.fsmState = 'IDLE';
    simState.running = false;
    simState.pendingLocalPoint = false;
    simState.pendingLocalPointSource = null;
    simState.pendingLocalPointTarget = null;
    simState.pointReachedFlag = false;
    simState.command_queue = [];
    simState.target_pos = { ...simState.pos };
    simState.target_alt = simState.pos.z;

    log(`[Physics] Дрон ${id}: ${reason}`, 'warn');
}

export function shouldCrashOnGroundImpact(fallHeight: number, verticalSpeed: number, totalSpeed: number, droneId?: string) {
    if (fallHeight < GROUND_IMPACT_MIN_HEIGHT) return false;

    const shockAccel = getAutopilotRuntimeConfig(droneId).safety.shockAccel;
    const effectiveVerticalThreshold = GROUND_IMPACT_VERTICAL_SPEED_THRESHOLD * Math.max(0.35, shockAccel / 2);
    const effectiveTotalThreshold = GROUND_IMPACT_TOTAL_SPEED_THRESHOLD * Math.max(0.35, shockAccel / 2);

    return (
        verticalSpeed >= effectiveVerticalThreshold
        || totalSpeed >= effectiveTotalThreshold
    );
}

export function applyCrashState(simState: DroneState, id: string, reason: string) {
    if (simState.status === 'CRASHED') return;

    const bounceX = -0.7;
    const bounceY = -0.7;
    const minBounce = 1.5;

    simState.vel.x = (Math.abs(simState.vel.x) < 0.5) ? (Math.random() - 0.5) * minBounce : simState.vel.x * bounceX;
    simState.vel.y = (Math.abs(simState.vel.y) < 0.5) ? (Math.random() - 0.5) * minBounce : simState.vel.y * bounceY;
    simState.vel.z = Math.abs(simState.vel.z) * 0.5 + 2.5;

    simState.status = 'CRASHED';
    simState.fsmState = 'IDLE';
    simState.running = false;
    simState.pendingLocalPoint = false;
    simState.pendingLocalPointSource = null;
    simState.pendingLocalPointTarget = null;
    simState.pointReachedFlag = false;
    simState.command_queue = [];
    simState.target_pos = { ...simState.pos };
    simState.target_alt = simState.pos.z;
    
    // Останавливаем вращение и инерцию при сильном ударе, 
    // но даем упасть если это произошло в воздухе (логика в physics.ts)
    if (simState.pos.z - terrainHeightAt(simState.pos.x, simState.pos.y) < 0.1) {
        simState.vel = { x: 0, y: 0, z: 0 };
    }
    
    triggerLuaCallback(id, 16);
    log(`[Physics] Дрон ${id} разбился: ${reason}`, 'warn');
}

export function checkPhysicsEvents(simState: DroneState, prevPos: { x: number; y: number; z: number }, landingSupport?: THREE.Object3D) {
    if (
        simState.status === 'CRASHED'
        || simState.status === 'IDLE'
        || simState.status === 'PREFLIGHT'
        || simState.status === 'ОШИБКА'
        || simState.status === 'DISARMED_FALL'
    ) {
        return;
    }

    const id = simState.id;
    const obstacles = getObstacles();
    const start = new THREE.Vector3(prevPos.x, prevPos.y, prevPos.z);
    const end = new THREE.Vector3(simState.pos.x, simState.pos.y, simState.pos.z);
    const samples = sampleSegmentPoints(start, end);
    // Высота над землёй, а не над z = 0: на рельефе карты дрон стоит выше нуля.
    const groundNow = terrainHeightAt(simState.pos.x, simState.pos.y);
    const groundBefore = terrainHeightAt(prevPos.x, prevPos.y);
    const isNotJustTakingOff = simState.pos.z - groundNow > 0.1 || prevPos.z - groundBefore > 0.1;
    const movingLaterally = Math.hypot(end.x - start.x, end.y - start.y) > 1e-6;
    const checkObstacles = isNotJustTakingOff || movingLaterally;
    const footprint = droneCollisionClearance(simState.model, simState.orientation);
    // Первые сантиметры взлёта с крыши или площадки: опора под дроном - не препятствие.
    const liftoffZ = simState.liftoffZ;
    const leavingSupport = simState.fsmState === 'TAKEOFF_PROCESS'
        && typeof liftoffZ === 'number'
        && Math.min(prevPos.z, simState.pos.z) < liftoffZ + footprint.wallRadius + 0.12;
    let support: THREE.Object3D | null | undefined = landingSupport;
    for (const obj of obstacles) {
        if (!obj.userData || !obj.userData.type) continue;

        if (checkObstacles && obstacleHasCollision(obj, samples, null, footprint)) {
            if (leavingSupport) {
                if (support === undefined) support = supportObjectBelow(prevPos.x, prevPos.y, liftoffZ!);
            }
            if (support && !obstacleHasCollision(obj, samples, support, footprint)) continue;
            simState.pos = { ...prevPos };
            applyCrashState(simState, id, `столкновение с объектом "${obj.userData.type}"`);
            return;
        }
    }

    // Люди и движущиеся машины живого мира: не часть сцены мешей, проверяются отдельно.
    if (checkObstacles) {
        const solids = worldSolidsNear(simState.pos.x, simState.pos.y, 14);
        const hit = solids.length ? worldSolidHit(solids, samples, footprint) : null;
        if (hit) {
            simState.pos = { ...prevPos };
            applyCrashState(simState, id, hit.round ? 'столкновение с человеком' : 'столкновение с машиной');
            return;
        }
    }

    if (simState.fsmState === 'TAKEOFF_PROCESS' && Math.abs(simState.pos.z - simState.target_pos.z) < TAKEOFF_REACHED_EPSILON
        && !teachingAltitudeBlocksArrival(simState)) {
        completeTakeoff(simState);
        triggerLuaCallback(id, 6);
        if (simState.pointReachedFlag) {
            if (shouldDispatchLuaEvent(simState, 10)) triggerLuaCallback(id, 10);
        }
    }

    if (simState.fsmState === 'FLYING_MOVING' && !isAutopilotFailsafeActive(simState) && isMovementReached(simState)) {
        if (completePointReached(simState)) {
            if (shouldDispatchLuaEvent(simState, 10)) triggerLuaCallback(id, 10);
        }
    }
}
