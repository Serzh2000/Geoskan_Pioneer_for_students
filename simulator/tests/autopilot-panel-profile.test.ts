import { setupLuaSim } from './helpers/lua-sim-harness.js';

await setupLuaSim();
const { createDroneState, drones, removeDroneState } = await import('../public/modules/core/state.js');
const { runLuaScript, stopLuaScript } = await import('../public/modules/lua/runtime.js');
const { updatePhysics } = await import('../public/modules/physics/index.js');
const { importAutopilotProperties, updateAutopilotParameter } = await import('../public/modules/ui/settings/autopilot-params-model.js');
const { setDroneAutopilotParameter, clearDroneAutopilotParameters, getDroneAutopilotParameter } = await import('../public/modules/autopilot/params-runtime.js');
const key = 'Copter_pos_vMax';

function step(seconds: number) {
    for (let tick = 0; tick < seconds * 60; tick++) updatePhysics(1 / 60);
}

function startRoute(drone: ReturnType<typeof createDroneState>) {
    drone.fsmState = 'FLYING_HOVER';
    drone.target_pos = { ...drone.pos };
    runLuaScript(drone.id, 'ap.goToLocalPoint(0, 45, 3)');
    expect(drone.fsmState).toBe('FLYING_MOVING');
}

afterEach(() => {
    for (const id of Object.keys(drones)) {
        stopLuaScript(id);
        removeDroneState(id);
    }
});

test('panel import and edits apply on a new program run only, separately for neighboring drones', () => {
    expect(importAutopilotProperties(`${key}=0.3`, 'slow.properties', 'QA').ok).toBe(true);
    const first = createDroneState('panel-first', 'First', 0, 0, 3);
    const second = createDroneState('panel-neighbor', 'Neighbor', 0, 0, 3);
    startRoute(first);
    startRoute(second);
    step(3);
    expect(first.vel.y).toBeCloseTo(0.3, 1);
    expect(second.vel.y).toBeCloseTo(0.3, 1);

    expect(updateAutopilotParameter(key, '1.2', 'QA').ok).toBe(true);
    step(2);
    expect(first.vel.y).toBeCloseTo(0.3, 1);
    expect(second.vel.y).toBeCloseTo(0.3, 1);

    stopLuaScript(first.id);
    step(1);
    expect(first.vel.y).toBeCloseTo(0.3, 1);
    startRoute(first);
    step(4);
    expect(first.vel.y).toBeCloseTo(1.2, 1);
    expect(second.vel.y).toBeCloseTo(0.3, 1);
});

test('programmatic writes and reset change only overrides atop the running profile', () => {
    expect(importAutopilotProperties(`${key}=0.3`, 'slow.properties', 'QA').ok).toBe(true);
    const drone = createDroneState('panel-api', 'API', 0, 0, 3);
    startRoute(drone);
    expect(updateAutopilotParameter(key, '1.2', 'QA').ok).toBe(true);
    expect(setDroneAutopilotParameter(drone.id, key, 0.7)).toBe(true);
    step(3);
    expect(drone.vel.y).toBeCloseTo(0.7, 1);
    clearDroneAutopilotParameters(drone.id);
    step(3);
    expect(drone.vel.y).toBeCloseTo(0.3, 1);
    stopLuaScript(drone.id);
    drone.fsmState = 'IDLE';
    step(1);
    expect(getDroneAutopilotParameter(drone.id, key)).toBe(1.2);
});
