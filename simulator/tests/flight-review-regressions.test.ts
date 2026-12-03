import * as THREE from 'three';
import { jest } from '@jest/globals';
import { setupLuaSim } from './helpers/lua-sim-harness.js';

const sim = await setupLuaSim();
Object.assign(document, {
    documentElement: { dataset: {}, getAttribute: () => null },
    body: { dataset: {}, classList: { contains: () => false } },
    createElement: () => ({ getContext: () => null, style: {}, append: () => {}, appendChild: () => {} }),
    createElementNS: () => new EventTarget()
});
Object.assign(window, { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true });

const state = await import('../public/modules/core/state.js');
const fsm = await import('../public/modules/autopilot/fsm.js');
const { runLuaScript, stopLuaScript } = await import('../public/modules/lua/runtime.js');
const { writeVirtualRcFrame } = await import('../public/modules/autopilot/rc-input.js');
const { syncAutopilotRuntimeFromValues } = await import('../public/modules/autopilot/params-runtime.js');
const environment = await import('../public/modules/environment/index.js');
const { solidMaps, SpatialGrid } = await import('../public/modules/environment/kudrovo/spatial.js');
const { IndexedLandscape } = await import('../public/modules/environment/kudrovo/tiles.js');
const { obstacleHasCollision } = await import('../public/modules/physics/collisions.js');
const { updatePhysics } = await import('../public/modules/physics/index.js');
const { advanceSimClock } = await import('../public/modules/physics/sim-clock.js');
const navigation = await import('../public/modules/sensors/teaching-navigation.js');
const { loadAutopilotState } = await import('../public/modules/ui/settings/autopilot-params-model/storage.js');
const { installJsRuntimeAPI } = await import('../public/modules/python/pioneer-js-bridge.js');
installJsRuntimeAPI();
const { setExternalBridgeEnabled, isExternalBridgeEnabled } = await import('../public/modules/python/external-bridge.js');
const sdk = window as unknown as {
    pioneer_go_to_local_point(id: string, x: number, y: number, z: number, yaw: number): boolean;
    pioneer_point_reached(id: string): boolean;
    pioneer_disarm(id: string): boolean;
};

const step = (seconds: number) => {
    for (let tick = 0; tick < seconds * 120; tick++) updatePhysics(1 / 120);
};
const hover = (z = 1) => {
    const drone = state.createDroneState('review', 'Review', 0, 0, z);
    fsm.setDroneFsmState(drone, 'FLYING_HOVER');
    return drone;
};
function addGnssMap() {
    const map = new THREE.Group();
    map.userData = { presetName: 'map-kudrovo', worldBounds: [-100, -100, 100, 100] };
    environment.envGroup.add(map);
    return map;
}

beforeEach(() => {
    environment.setupEnvironment(new THREE.Scene());
    syncAutopilotRuntimeFromValues({});
});

afterEach(() => {
    state.simSettings.gamepadConnected = false;
    stopLuaScript('review');
    state.removeDroneState('review');
});

test('a rejected external Python connection does not leave the simulated drone enabled', async () => {
    const drone = hover();
    const request = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(
        { ok: false, error: 'Мост доступен только при локальном запуске.' }, { status: 403 }
    ));
    try {
        await expect(setExternalBridgeEnabled(drone.id, true)).rejects.toThrow('локальном');
        expect(isExternalBridgeEnabled(drone.id)).toBe(false);
        expect(request).toHaveBeenCalledTimes(1);
    } finally { request.mockRestore(); }
});

test('disabling the bridge while the local server is responding cancels the pending connection', async () => {
    const drone = hover();
    let resolve!: (value: Response) => void;
    const request = jest.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
        new Promise<Response>(done => { resolve = done; })
    ).mockResolvedValue(Response.json({ ok: true }));
    try {
        const enable = setExternalBridgeEnabled(drone.id, true);
        await setExternalBridgeEnabled(drone.id, false);
        resolve(Response.json({ ok: true, latestId: 15 }));
        await enable;
        expect(isExternalBridgeEnabled(drone.id)).toBe(false);
    } finally { request.mockRestore(); }
});

test('a saved legacy teaching profile still allows the Lua takeoff without RC', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const load = (sourceFileName: string, auditLog: unknown[] = [], importedAt: string | null = null) => {
        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true, value: {
                getItem: () => JSON.stringify({
                    values: { Copter_flyWithoutRc: 0 }, sourceFileName, importedAt, auditLog,
                    updatedAt: '2025-01-01T00:00:00.000Z'
                })
            }
        });
        return loadAutopilotState({
            maxAuditEntries: 100, storageKey: 'geoskan_autopilot_parameters_v1',
            safeAuthor: author => author ?? 'QA', templateDefaultValues: { Copter_flyWithoutRc: 1 },
            templateSourceFileName: 'Встроенный учебный профиль'
        }).values;
    };
    try {
        const values = load('Встроенный шаблон');
        syncAutopilotRuntimeFromValues(values);
        const events = sim.run(`
            function callback(event)
                if event == Ev.ENGINES_STARTED then ap.push(Ev.MCE_TAKEOFF) end
            end
            ap.push(Ev.MCE_PREFLIGHT)
        `, 3);
        expect(events.map(event => event.what)).toContain('fsm FLYING_HOVER');
        expect(load('own.properties', [], '2025-01-01T00:00:00.000Z').Copter_flyWithoutRc).toBe(0);
        expect(load('Встроенный учебный профиль').Copter_flyWithoutRc).toBe(0);
        const change = { parameterKey: 'Copter_flyWithoutRc', status: 'applied', nextValue: 0 };
        expect(load('Встроенный шаблон', [{ ...change, source: 'edit' }]).Copter_flyWithoutRc).toBe(0);
        expect(load('Встроенный шаблон', [{ ...change, source: 'reset' }]).Copter_flyWithoutRc).toBe(1);
    } finally {
        if (original) Object.defineProperty(globalThis, 'localStorage', original);
        else Reflect.deleteProperty(globalThis, 'localStorage');
    }
});

test('the SDK route used by lesson 103 reaches 26 m without a sensor read', () => {
    const drone = hover(0.4);
    expect(sdk.pioneer_go_to_local_point(drone.id, 0, 0, 26, 0)).toBe(true);
    step(75);
    expect(drone.pos.z).toBeCloseTo(26, 1);
    expect(sdk.pioneer_point_reached(drone.id)).toBe(true);
});

test('RC handover to a low CH6 frame preserves flight, then a real switch edge disarms', () => {
    const drone = hover();
    drone.running = true;
    drone.rcChannels[5] = 2000;
    state.simSettings.gamepadConnected = true;
    step(0.1);
    const frame = (arm: number) => writeVirtualRcFrame(drone, [1500, 1500, 1500, 1500, 1000, arm]);
    frame(1000);
    state.simSettings.gamepadConnected = false;
    step(0.1);
    expect(drone.fsmState).toBe('FLYING_HOVER');
    frame(2000);
    step(0.1);
    frame(1000);
    updatePhysics(1 / 120);
    expect(drone.status).toBe('DISARMED_FALL');
});

function addIndexedRoof() {
    const city = new IndexedLandscape();
    city.userData.type = 'map-kudrovo';
    const shell = new THREE.Mesh(new THREE.BoxGeometry(8, 8, 8), new THREE.MeshBasicMaterial());
    shell.userData.kudrovoShell = true;
    shell.position.z = 4;
    city.addSurface(shell, [-4, -4, 4, 4]);
    environment.envGroup.add(city);
    city.updateWorldMatrix(true, true);
    const index = new SpatialGrid<import('../public/modules/environment/kudrovo/spatial.js').Solid>(10);
    index.add({ rings: [[[-4, -4], [4, -4], [4, 4], [-4, 4], [-4, -4]]], top: 8, bottom: 0 }, [-4, -4, 4, 4]);
    solidMaps.set(city, index);
}

test('the drone takes off from and lands on the same indexed roof', () => {
    addIndexedRoof();
    const drone = state.createDroneState('review', 'Roof landing', 0, 0, 8);
    expect(fsm.enterPreflight(drone)).toBe(true);
    expect(fsm.enterTakeoffProcess(drone)).toBe(true);
    step(3);
    expect(drone.fsmState).toBe('FLYING_HOVER');
    expect(fsm.enterLandingProcess(drone)).toBe(true);
    step(3);
    expect(drone.status).toBe('IDLE');
    expect(drone.pos.z).toBeCloseTo(8, 6);
});

test.each(['Lua', 'SDK', 'RC'])('%s disarms on a roof without dropping through it', (input) => {
    addIndexedRoof();
    const drone = state.createDroneState('review', 'Roof disarm', 0, 0, 8);
    expect(fsm.enterPreflight(drone)).toBe(true);
    if (input === 'Lua') runLuaScript(drone.id, 'ap.push(Ev.ENGINES_DISARM)');
    if (input === 'SDK') expect(sdk.pioneer_disarm(drone.id)).toBe(true);
    if (input === 'RC') {
        state.simSettings.gamepadConnected = true;
        drone.rcChannels[5] = 2000;
        updatePhysics(1 / 120);
        drone.rcChannels[5] = 1000;
    }
    step(2);
    expect(drone.status).toBe('IDLE');
    expect(drone.pos.z).toBeCloseTo(8);
    expect(drone.target_alt).toBeCloseTo(8);
});

test.each([[0.3, 'IDLE'], [3, 'CRASHED']] as const)('a disarmed fall from %s m stops on the roof', (height, status) => {
    addIndexedRoof();
    const drone = hover(8 + height);
    runLuaScript(drone.id, 'ap.push(Ev.ENGINES_DISARM)');
    updatePhysics(1 / 120);
    expect(drone.status).toBe('DISARMED_FALL');
    step(3);
    expect(drone.status).toBe(status);
    expect(drone.pos.z).toBeCloseTo(8);
});

test('a GNSS waypoint falls back to the barometer observed by Lua when GPS loses its fix', () => {
    const map = addGnssMap();
    map.userData.teachingRangefinderLoss = true;
    syncAutopilotRuntimeFromValues({ Flight_com_navSystem: 0, BoardPioneer_modules_gnss: 1 });
    const drone = hover();
    runLuaScript(drone.id, 'function callback(event) end; Sensors.altitude(); assert(ap.goToPoint(599022018, 305012345, 6))');
    expect(drone.fsmState).toBe('FLYING_MOVING');
    expect(navigation.teachingAltitudeSource(drone)).toBe('gnss');
    map.visible = false;
    step(14);
    expect(drone.pos.z).toBeCloseTo(6, 1);
    expect(navigation.teachingAltitudeSource(drone)).toBe('barometer');
});

test('takeoff rejects an enabled stall threshold incompatible with spinup', () => {
    syncAutopilotRuntimeFromValues({ Copter_stallRpm: 2500 });
    const drone = state.createDroneState('review', 'Stall');
    expect(fsm.enterPreflight(drone)).toBe(true);
    expect(fsm.enterTakeoffProcess(drone)).toBe(false);
    expect(drone.fsmState).toBe('PREFLIGHT');
});

test('a depth-compressed gate clears its rotated opening and still hits its rim', async () => {
    const { createGateMesh } = await import('../public/modules/environment/obstacles/competition.js');
    const gate = createGateMesh();
    gate.scale.x = 0.2;
    gate.rotation.z = Math.PI / 3;
    const { GATE_RING_CENTER_HEIGHT, GATE_RING_RADIUS } = await import('../public/modules/shared/gate-geometry.js');
    const point = (y: number) => gate.localToWorld(new THREE.Vector3(0, y, GATE_RING_CENTER_HEIGHT));
    expect(obstacleHasCollision(gate, [point(0)])).toBe(false);
    expect(obstacleHasCollision(gate, [point(GATE_RING_RADIUS)])).toBe(true);
    gate.scale.y = 0.2;
    expect(obstacleHasCollision(gate, [point(0)])).toBe(true);
});

test.each([[100, 100], [200, 120]])('GNSS at %i Hz samples %i times per second at 120 Hz physics', (rate, expected) => {
    addGnssMap();
    syncAutopilotRuntimeFromValues({ Sensors_rates_gps: rate });
    const drone = hover();
    navigation.enableTeachingGnss(drone);
    let previous = navigation.updateTeachingGnss(drone);
    expect(previous).not.toBeNull();
    let count = 0;
    for (let tick = 0; tick < 120; tick++) {
        advanceSimClock(1 / 120);
        const sample = navigation.updateTeachingGnss(drone);
        if (sample !== previous) count++;
        expect(navigation.updateTeachingGnss(drone)).toBe(sample);
        previous = sample;
    }
    expect(count).toBe(expected);
});

test('a tiny timed Lua command in the current point keeps coordinates finite and completes', () => {
    let position = { x: 0, y: 0, z: 0 };
    let reached = false;
    sim.run(`
        Timer.callLater(0.1, function() ap.goToLocalPoint(0, 0, 1, 1e-200) end)
    `, 1, { onStep(time, { drone }) {
        if (time === 0) {
            drone.pos.z = 1;
            drone.target_pos = { ...drone.pos };
            fsm.setDroneFsmState(drone, 'FLYING_HOVER');
        }
        position = { ...drone.pos };
        reached ||= drone.pointReachedFlag === true;
    } });
    expect(position).toEqual({ x: 0, y: 0, z: 1 });
    expect(reached).toBe(true);
});
