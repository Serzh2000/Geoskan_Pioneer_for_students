import type { DroneState, Vector3 } from '../core/state.js';
import {
    buildAutopilotProfile, parameterRules, type AutopilotRuntimeConfig
} from './parameter-schema.js';

export type { AutopilotRuntimeConfig } from './parameter-schema.js';

type AutopilotProfile = ReturnType<typeof buildAutopilotProfile>;
type DroneProfile = {
    run?: { baseline: AutopilotProfile; example?: Record<string, number> };
    example?: Record<string, number>;
    overrides: Record<string, number>;
    profile: AutopilotProfile;
};
let commonProfile = buildAutopilotProfile({});
const droneProfiles = new Map<string, DroneProfile>();

function refreshDroneProfile(entry: DroneProfile) {
    const base = entry.run?.baseline ?? commonProfile;
    const equipment = entry.run ? entry.run.example : entry.example;
    entry.profile = buildAutopilotProfile({ ...base.values, ...entry.overrides, ...equipment });
}

export function syncAutopilotRuntimeFromValues(values: Record<string, number>) {
    commonProfile = buildAutopilotProfile(values);
    for (const entry of droneProfiles.values()) {
        delete entry.example;
        if (entry.run) entry.run = { baseline: commonProfile };
        refreshDroneProfile(entry);
    }
}

export function updatePanelAutopilotProfile(values: Record<string, number>) {
    commonProfile = buildAutopilotProfile(values);
    for (const entry of droneProfiles.values()) {
        delete entry.example;
        if (!entry.run) refreshDroneProfile(entry);
    }
}

/** Temporary equipment for the selected library scenario. An explicit profile edit takes effect at the next start. */
export function setLibraryExampleAutopilot(droneId: string, values: Record<string, number>) {
    const entry: DroneProfile = droneProfiles.get(droneId) ?? { overrides: {}, profile: commonProfile };
    if (Object.keys(values).length) {
        entry.example = { ...values };
    } else {
        delete entry.example;
    }
    if (!entry.example && !entry.run && !Object.keys(entry.overrides).length) droneProfiles.delete(droneId);
    else {
        refreshDroneProfile(entry);
        droneProfiles.set(droneId, entry);
    }
}

export function capturePanelAutopilotProfile(droneId: string) {
    const entry = droneProfiles.get(droneId) ?? { overrides: {}, profile: commonProfile };
    entry.run = { baseline: commonProfile, example: entry.example && { ...entry.example } };
    refreshDroneProfile(entry);
    droneProfiles.set(droneId, entry);
}

export function releasePanelAutopilotProfile(droneId: string) {
    const entry = droneProfiles.get(droneId);
    if (!entry?.run) return;
    delete entry.run;
    if (entry.example || Object.keys(entry.overrides).length) refreshDroneProfile(entry);
    else droneProfiles.delete(droneId);
}

export function getAutopilotRuntimeConfig(droneId?: string): AutopilotRuntimeConfig {
    return (droneId ? droneProfiles.get(droneId)?.profile : undefined)?.config ?? commonProfile.config;
}

export function getDroneAutopilotParameter(droneId: string, key: string): number | undefined {
    if (!parameterRules.has(key)) return undefined;
    return (droneProfiles.get(droneId)?.profile ?? commonProfile).values[key];
}

export function canSetDroneAutopilotParameter(key: string, value: number): boolean {
    const rule = parameterRules.get(key);
    return !!rule && Number.isFinite(value) && value >= rule.min && value <= rule.max
        && (!rule.integer || Number.isInteger(value));
}

export function setDroneAutopilotParameter(droneId: string, key: string, value: number): boolean {
    if (!canSetDroneAutopilotParameter(key, value)) return false;
    const entry = droneProfiles.get(droneId) ?? { overrides: {}, profile: commonProfile };
    entry.overrides[key] = value;
    delete entry.example?.[key];
    delete entry.run?.example?.[key];
    refreshDroneProfile(entry);
    droneProfiles.set(droneId, entry);
    return true;
}

export function clearDroneAutopilotParameters(droneId: string) {
    const entry = droneProfiles.get(droneId);
    if (entry?.run || entry?.example) {
        entry.overrides = {};
        refreshDroneProfile(entry);
        return;
    }
    droneProfiles.delete(droneId);
}

export function forgetDroneAutopilotProfile(droneId: string) {
    droneProfiles.delete(droneId);
}

export function clearDroneAutopilotContext(droneId: string) {
    droneContexts.delete(droneId);
}

type DroneAutopilotContext = {
    homePosition: Vector3 | null;
    liftoffPosition: Vector3 | null;
    rtlActive: boolean;
    rtlReason: string | null;
    emergencyLandingTriggered: boolean;
};

const droneContexts = new Map<string, DroneAutopilotContext>();

function getDroneContext(droneId: string): DroneAutopilotContext {
    const existing = droneContexts.get(droneId);
    if (existing) return existing;

    const created: DroneAutopilotContext = {
        homePosition: null,
        liftoffPosition: null,
        rtlActive: false,
        rtlReason: null,
        emergencyLandingTriggered: false
    };
    droneContexts.set(droneId, created);
    return created;
}

// Flight_com_maxAltitude is a height above the launch site. Zero disables the ceiling.
export function flightCeiling(drone: DroneState) {
    const height = getAutopilotRuntimeConfig(drone.id).mission.maxAltitude;
    const originZ = drone.liftoffZ ?? getAutopilotHomePosition(drone.id)?.z ?? 0;
    return height > 0 ? originZ + height : Infinity;
}

export function rememberAutopilotHomePosition(drone: DroneState) {
    const context = getDroneContext(drone.id);
    context.homePosition = { ...drone.pos };
}

export function rememberAutopilotLiftoff(drone: DroneState) {
    getDroneContext(drone.id).liftoffPosition = { ...drone.pos };
    drone.liftoffZ = drone.pos.z;
}

export function flightAreaCenter(droneId: string): Vector3 | null {
    const context = getDroneContext(droneId);
    return context.liftoffPosition ?? context.homePosition;
}

export function getAutopilotHomePosition(droneId: string) {
    return getDroneContext(droneId).homePosition;
}

export function activateAutopilotRtl(droneId: string, reason: string) {
    const context = getDroneContext(droneId);
    context.rtlActive = true;
    context.rtlReason = reason;
}

export function clearAutopilotRtl(droneId: string) {
    const context = getDroneContext(droneId);
    context.rtlActive = false;
    context.rtlReason = null;
}

export function getAutopilotRtlState(droneId: string) {
    const context = getDroneContext(droneId);
    return {
        active: context.rtlActive,
        reason: context.rtlReason
    };
}

export function markEmergencyLandingTriggered(droneId: string) {
    getDroneContext(droneId).emergencyLandingTriggered = true;
}

export function hasEmergencyLandingTriggered(droneId: string) {
    return getDroneContext(droneId).emergencyLandingTriggered;
}

export function clearEmergencyLandingTriggered(droneId: string) {
    getDroneContext(droneId).emergencyLandingTriggered = false;
}
