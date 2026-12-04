import { jest } from '@jest/globals';
import { beginLearningCapture, finishLearningCapture } from '../public/modules/core/learning-journal.js';
import { bodyPlanarToWorld, worldPlanarToBody } from '../public/modules/physics/frames.js';

describe('drone FSM validation', () => {
    let MCECommands: typeof import('../public/modules/autopilot/mce-events.js').MCECommands;
    let applyGoToLocalPointRequest: typeof import('../public/modules/autopilot/fsm.js').applyGoToLocalPointRequest;
    let beginEventCallbackPhase: typeof import('../public/modules/autopilot/fsm.js').beginEventCallbackPhase;
    let completeTakeoff: typeof import('../public/modules/autopilot/fsm.js').completeTakeoff;
    let enterLandingProcess: typeof import('../public/modules/autopilot/fsm.js').enterLandingProcess;
    let enterPreflight: typeof import('../public/modules/autopilot/fsm.js').enterPreflight;
    let enterTakeoffProcess: typeof import('../public/modules/autopilot/fsm.js').enterTakeoffProcess;
    let handlePreflightTimeout: typeof import('../public/modules/autopilot/fsm.js').handlePreflightTimeout;
    let queueMceCommand: typeof import('../public/modules/autopilot/fsm.js').queueMceCommand;
    let recordTickCommand: typeof import('../public/modules/autopilot/fsm.js').recordTickCommand;
    let setDroneFsmState: typeof import('../public/modules/autopilot/fsm.js').setDroneFsmState;
    let updateActiveFlight: typeof import('../public/modules/physics/flight-update.js').updateActiveFlight;
    let withCommandSource: typeof import('../public/modules/autopilot/fsm.js').withCommandSource;
    let createDroneState: typeof import('../public/modules/core/state.js').createDroneState;
    let resetState: typeof import('../public/modules/core/state.js').resetState;
    let simSettings: typeof import('../public/modules/core/state.js').simSettings;
    let processCommandQueue: typeof import('../public/modules/physics/commands.js').processCommandQueue;
    let syncAutopilotRuntimeFromValues: typeof import('../public/modules/autopilot/params-runtime.js').syncAutopilotRuntimeFromValues;
    let drone: ReturnType<typeof import('../public/modules/core/state.js').createDroneState>;
    const logLines: string[] = [];

    function captureLogLine(node: any): string {
        const metaChildren = Array.isArray(node?.children?.[0]?.children) ? node.children[0].children : [];
        const tag = String(metaChildren[1]?.textContent || '').trim();
        const message = String(node?.children?.[1]?.textContent || node?.textContent || node?.innerHTML || '').trim();
        return tag && message ? `${tag}: ${message}` : message;
    }

    beforeAll(async () => {
        const logsEl = {
            appendChild(node: { innerHTML?: string }) {
                logLines.push(captureLogLine(node));
            },
            querySelector: () => null,
            replaceChildren(node: any) {
                if (Array.isArray(node?.children)) {
                    node.children.forEach((child: any) => logLines.push(captureLogLine(child)));
                } else if (node) {
                    logLines.push(captureLogLine(node));
                }
            },
            scrollTop: 0,
            scrollHeight: 0
        };
        const fragment = {
            children: [] as any[],
            appendChild(node: any) {
                fragment.children.push(node);
            },
            append(...nodes: any[]) {
                fragment.children.push(...nodes);
            }
        };

        jest.unstable_mockModule('fengari-web', () => ({
            lua: {},
            lauxlib: {},
            lualib: {},
            to_luastring: (value: string) => value,
            to_jsstring: (value: unknown) => value
        }));
        (globalThis as any).window = {};
        (globalThis as any).document = {
            getElementById: (id: string) => (id === 'logs' ? logsEl : null),
            createDocumentFragment: () => fragment,
            createElement: () => {
                const node = {
                    className: '',
                    dataset: {},
                    innerHTML: '',
                    textContent: '',
                    children: [] as any[],
                    append(...parts: any[]) {
                        node.children.push(...parts);
                        node.textContent = node.children
                            .map((part) => String(part?.textContent || part?.innerHTML || ''))
                            .join('');
                    }
                };
                return node;
            }
        };

        await import('../public/modules/shared/logging/logger.js');
        ({ MCECommands } = await import('../public/modules/autopilot/mce-events.js'));
        ({
            applyGoToLocalPointRequest,
            beginEventCallbackPhase,
            completeTakeoff,
            enterLandingProcess,
            enterPreflight,
            enterTakeoffProcess,
            handlePreflightTimeout,
            queueMceCommand,
            recordTickCommand,
            setDroneFsmState,
            withCommandSource
        } = await import('../public/modules/autopilot/fsm.js'));
        ({ syncAutopilotRuntimeFromValues } = await import('../public/modules/autopilot/params-runtime.js'));
        ({ updateActiveFlight } = await import('../public/modules/physics/flight-update.js'));
        ({ createDroneState, resetState, simSettings } = await import('../public/modules/core/state.js'));
        ({ processCommandQueue } = await import('../public/modules/physics/commands.js'));
        drone = createDroneState('fsm_test_drone', 'FSM Test Drone');
    });

    beforeEach(() => {
        resetState(drone.id);
        drone.running = true;
        simSettings.gamepadConnected = false;
        syncAutopilotRuntimeFromValues({});
        logLines.length = 0;
    });

    test('learning journal records actual accepted and rejected preparations across FSM phases', () => {
        const token = beginLearningCapture(drone.id);
        expect(enterPreflight(drone)).toBe(true);
        beginEventCallbackPhase(drone);
        expect(() => enterPreflight(drone)).toThrow('invalid transition from PREFLIGHT');
        expect(finishLearningCapture(drone.id, token)).toEqual([
            { kind: 'arm', time: 0, state: 'IDLE', accepted: true },
            { kind: 'state', time: 0, from: 'IDLE', state: 'PREFLIGHT', pos: { x: 0, y: 0, z: 0 }, target: { x: 0, y: 0, z: 0 }, yaw: 0 },
            { kind: 'arm', time: 0, state: 'PREFLIGHT', accepted: false }
        ]);
    });

    test('allows SDK-compatible instantaneous TAKEOFF -> goToLocalPoint sequence', () => {
        queueMceCommand(drone, MCECommands.MCE_TAKEOFF, 'direct');
        expect(() => applyGoToLocalPointRequest(drone, { x: 1, y: 0, z: 1 })).not.toThrow();
        expect(drone.running).toBe(true);
    });

    test('allows next command from a new callback(event) phase in the same tick', () => {
        queueMceCommand(drone, MCECommands.MCE_PREFLIGHT, 'direct');

        expect(() => {
            beginEventCallbackPhase(drone);
            queueMceCommand(drone, MCECommands.MCE_TAKEOFF, 'direct');
        }).not.toThrow();

        expect(drone.command_queue.map((entry) => entry.commandId)).toEqual([
            MCECommands.MCE_PREFLIGHT,
            MCECommands.MCE_TAKEOFF
        ]);
    });

    test('ignores TAKEOFF outside PREFLIGHT', () => {
        expect(enterTakeoffProcess(drone)).toBe(false);
        expect(drone.fsmState).toBe('IDLE');
        expect(logLines.some((line) => line.includes('TAKEOFF command is ignored because the drone is not in PREFLIGHT.'))).toBe(true);
    });

    test('rejects goToLocalPoint on ground', () => {
        expect(applyGoToLocalPointRequest(drone, { x: 1, y: 2, z: 1 })).toBe(false);
        expect(drone.fsmState).toBe('IDLE');
        expect(logLines.some((line) => line.includes('goToLocalPoint is rejected on the ground.'))).toBe(true);
    });

    test('throws detailed FSM error for goToLocalPoint during PREFLIGHT', () => {
        setDroneFsmState(drone, 'PREFLIGHT');

        expect(() => applyGoToLocalPointRequest(drone, { x: 1, y: 0, z: 1 })).toThrow(
            'FSM error: invalid transition from PREFLIGHT by command GO_TO_LOCAL_POINT'
        );
    });

    test('returns to IDLE after PREFLIGHT timeout', () => {
        drone.current_time = 0;
        expect(enterPreflight(drone)).toBe(true);
        drone.current_time = 8.1;

        expect(handlePreflightTimeout(drone)).toBe(true);
        expect(drone.fsmState).toBe('IDLE');
        expect(logLines.some((line) => line.includes('Preflight timeout expired. The drone is returned to IDLE.'))).toBe(true);
    });

    test('blocks PREFLIGHT without RC when Copter_flyWithoutRc requires a radio link', () => {
        syncAutopilotRuntimeFromValues({
            Copter_flyWithoutRc: 0
        });

        expect(enterPreflight(drone)).toBe(false);
        expect(drone.fsmState).toBe('IDLE');
        expect(logLines.some((line) => line.includes('Copter_flyWithoutRc requires an active RC link.'))).toBe(true);
    });

    test('keeps manual RC arming latched without PREFLIGHT timeout while arm switch stays active', () => {
        simSettings.gamepadConnected = true;
        drone.rcChannels[4] = 1000;
        drone.rcChannels[5] = 2000;

        updateActiveFlight(drone, drone.id, 0.016, false, () => []);
        expect(drone.fsmState).toBe('PREFLIGHT');
        expect(drone.preflightDeadlineMs).toBeNull();

        drone.current_time = 10;
        expect(handlePreflightTimeout(drone)).toBe(false);
        expect(drone.fsmState).toBe('PREFLIGHT');
    });

    test('landing overwrites active movement without delay', () => {
        setDroneFsmState(drone, 'FLYING_HOVER');
        expect(applyGoToLocalPointRequest(drone, { x: 2, y: 0, z: 1 })).toBe(true);

        expect(enterLandingProcess(drone)).toBe(true);
        expect(drone.fsmState).toBe('LANDING_PROCESS');
        expect(logLines.some((line) => line.includes('LANDING overrides the active goToLocalPoint movement.'))).toBe(true);
    });

    test('an inactive RC arm switch does not cancel a script preflight', () => {
        simSettings.gamepadConnected = true;
        drone.rcChannels[5] = 1000;
        enterPreflight(drone);
        updateActiveFlight(drone, drone.id, 0.016, false, () => []);
        expect(drone.fsmState).toBe('PREFLIGHT');
    });

    test('an explicit RC disarm transition still stops an airborne mission', () => {
        simSettings.gamepadConnected = true;
        drone.pos.z = 1;
        drone.target_pos = { ...drone.pos };
        setDroneFsmState(drone, 'FLYING_HOVER');
        drone.rcChannels[5] = 2000;
        updateActiveFlight(drone, drone.id, 0.016, true, () => []);
        expect(drone.fsmState).toBe('FLYING_HOVER');
        drone.rcChannels[5] = 1000;
        updateActiveFlight(drone, drone.id, 0.016, true, () => []);
        expect(drone.status).toBe('DISARMED_FALL');
    });

    test('ignores late timer command when FSM is incompatible', () => {
        setDroneFsmState(drone, 'LANDING_PROCESS');
        const accepted = withCommandSource(drone, 'timer', () => applyGoToLocalPointRequest(drone, { x: 1, y: 0, z: 1 }));

        expect(accepted).toBe(false);
        expect(logLines.some((line) => line.includes('Delayed command was rejected because FSM state has already changed.'))).toBe(true);
    });

    test('accepts goToLocalPoint from timer when drone already hovers', () => {
        setDroneFsmState(drone, 'FLYING_HOVER');

        const accepted = withCommandSource(drone, 'timer', () => applyGoToLocalPointRequest(drone, { x: 1, y: 1, z: 1 }));

        expect(accepted).toBe(true);
        expect(drone.fsmState).toBe('FLYING_MOVING');
        expect(drone.target_pos).toEqual({ x: 1, y: 1, z: 1 });
    });

    test.each(['land', 'point'])('%s takes over from the last velocity command without losing its target', command => {
        setDroneFsmState(drone, 'FLYING_HOVER');
        drone.pos = { x: .6, y: .3, z: 3 };
        drone.target_pos = { ...drone.pos };
        drone.manualVelocity = { x: 0, y: 0, z: 0, expiresAt: performance.now() - 1 };
        const target = { ...drone.pos, z: command === 'land' ? 0 : 1.5 };
        if (command === 'land') enterLandingProcess(drone);
        else applyGoToLocalPointRequest(drone, target);
        for (let i = 0; i < 60; i++) updateActiveFlight(drone, drone.id, 1 / 60, true, () => []);
        expect(drone.manualVelocity).toBeNull();
        expect(drone.target_pos).toEqual(target);
        expect(drone.pos.z).toBeLessThan(2.9);
    });

    test('accepts goToLocalPoint from timer during takeoff and starts planar movement early', () => {
        setDroneFsmState(drone, 'TAKEOFF_PROCESS');
        drone.target_pos = { x: 0, y: 0, z: 1.5 };

        const accepted = withCommandSource(drone, 'timer', () => applyGoToLocalPointRequest(drone, { x: 1, y: 1, z: 1 }));

        expect(accepted).toBe(true);
        expect(drone.fsmState).toBe('TAKEOFF_PROCESS');
        expect(drone.target_pos).toEqual({ x: 1, y: 1, z: 1.5 });
        expect(drone.pendingLocalPoint).toBe(true);
        expect(drone.pendingLocalPointSource).toBe('timer');
        expect(drone.pendingLocalPointTarget).toEqual({ x: 1, y: 1, z: 1 });
    });

    test('accepts goToLocalPoint from python during takeoff for SDK-compatible missions', () => {
        setDroneFsmState(drone, 'TAKEOFF_PROCESS');
        drone.target_pos = { x: 0, y: 0, z: 1 };

        const accepted = withCommandSource(drone, 'python', () => applyGoToLocalPointRequest(drone, { x: 0, y: 0, z: 1 }));

        expect(accepted).toBe(true);
        expect(drone.fsmState).toBe('TAKEOFF_PROCESS');
        expect(drone.target_pos).toEqual({ x: 0, y: 0, z: 1 });
        expect(drone.pendingLocalPoint).toBe(true);
        expect(drone.pendingLocalPointSource).toBe('python');
        expect(drone.pendingLocalPointTarget).toEqual({ x: 0, y: 0, z: 1 });
    });

    test('continues pending timer route after takeoff completes', () => {
        setDroneFsmState(drone, 'TAKEOFF_PROCESS');
        drone.pos = { x: 0.2, y: 0.1, z: 1 };
        drone.target_pos = { x: 1, y: 1, z: 1 };
        drone.pendingLocalPoint = true;
        drone.pendingLocalPointSource = 'timer';
        drone.pendingLocalPointTarget = { x: 2, y: 2, z: 1 };

        expect(completeTakeoff(drone)).toBe(true);

        expect(drone.fsmState).toBe('FLYING_MOVING');
        expect(drone.target_pos).toEqual({ x: 2, y: 2, z: 1 });
        expect(drone.pendingLocalPoint).toBe(false);
        expect(drone.pendingLocalPointSource).toBeNull();
        expect(drone.pendingLocalPointTarget).toBeNull();
    });

    test('marks point reached when pending target is already satisfied at takeoff completion', () => {
        setDroneFsmState(drone, 'TAKEOFF_PROCESS');
        drone.pos = { x: 0, y: 0, z: 1 };
        drone.target_pos = { x: 0, y: 0, z: 1 };
        drone.pendingLocalPoint = true;
        drone.pendingLocalPointSource = 'python';
        drone.pendingLocalPointTarget = { x: 0, y: 0, z: 1 };
        drone.pointReachedFlag = false;

        expect(completeTakeoff(drone)).toBe(true);

        expect(drone.fsmState).toBe('FLYING_HOVER');
        expect(drone.pointReachedFlag).toBe(true);
        expect(drone.pendingLocalPoint).toBe(false);
        expect(drone.pendingLocalPointSource).toBeNull();
        expect(drone.pendingLocalPointTarget).toBeNull();
    });

    test('throws detailed FSM error for TAKEOFF from flying state', () => {
        setDroneFsmState(drone, 'FLYING_MOVING');

        expect(() => enterTakeoffProcess(drone)).toThrow(
            'FSM error: invalid transition from FLYING_MOVING by command MCE_TAKEOFF'
        );
    });

    test('processes PREFLIGHT then TAKEOFF through queued MCE commands', () => {
        const startingHeight = drone.pos.z;
        queueMceCommand(drone, MCECommands.MCE_PREFLIGHT, 'direct');
        beginEventCallbackPhase(drone);
        queueMceCommand(drone, MCECommands.MCE_TAKEOFF, 'direct');

        processCommandQueue(drone, drone.id);
        expect(drone.fsmState).toBe('PREFLIGHT');

        processCommandQueue(drone, drone.id);
        expect(drone.fsmState).toBe('TAKEOFF_PROCESS');
        expect(drone.target_pos.z).toBeCloseTo(startingHeight + 0.4);
    });

    test('uses the takeoff speed independently of the route climb limit', () => {
        syncAutopilotRuntimeFromValues({
            Copter_pos_vUp: 0.1,
            Copter_pos_vTakeoff: 0.2
        });
        drone.fsmState = 'TAKEOFF_PROCESS';
        drone.pos.z = 0;
        drone.target_pos.z = 2;
        drone.target_alt = 2;
        drone.vel.z = 0;

        updateActiveFlight(drone, drone.id, 1, true, () => []);

        expect(drone.vel.z).toBeCloseTo(0.2, 5);
        expect(drone.pos.z).toBeCloseTo(0.2, 5);
    });

    test('uses the final landing speed independently of the route descent limit', () => {
        syncAutopilotRuntimeFromValues({
            Copter_pos_vDown: 0.05,
            Copter_pos_vLanding: 0.1,
            Flight_com_landingAlt: 0.3
        });
        drone.fsmState = 'LANDING_PROCESS';
        drone.pos.z = 0.2;
        drone.target_pos.z = 0;
        drone.target_alt = 0;
        drone.vel.z = 0;

        updateActiveFlight(drone, drone.id, 1, true, () => []);

        expect(drone.vel.z).toBeCloseTo(-0.1, 5);
        expect(drone.pos.z).toBeCloseTo(0.1, 5);
    });

    test.each([
        ['Copter_pos_vUp', 2, 5, 1],
        ['Copter_pos_vDown', 5, 2, -1]
    ] as const)('%s changes measured velocity on an untimed waypoint', (key, from, to, direction) => {
        for (const speed of [0.2, 0.5]) {
            syncAutopilotRuntimeFromValues({ [key]: speed });
            drone.fsmState = 'FLYING_MOVING';
            drone.pos.z = from;
            drone.target_pos.z = to;
            drone.target_alt = to;
            drone.vel.z = 0;
            updateActiveFlight(drone, drone.id, 1, true, () => []);
            expect(drone.vel.z).toBeCloseTo(direction * speed, 5);
        }
    });

    test.each([
        { approach: 0.2, finalHeight: 0.3, expected: -0.3 },
        { approach: 0.4, finalHeight: 0.3, expected: -0.5 },
        { approach: 0.4, finalHeight: 2.1, expected: -0.1 }
    ])('Copter_pos_vDesc=$approach and Flight_com_landingAlt=$finalHeight determine the descent speed at 2 m', ({ approach, finalHeight, expected }) => {
        syncAutopilotRuntimeFromValues({
            Copter_pos_vDown: 0.05,
            Copter_pos_vLanding: 0.1,
            Copter_pos_vDesc: approach,
            Flight_com_landingAlt: finalHeight
        });
        drone.fsmState = 'LANDING_PROCESS';
        drone.pos.z = 2;
        drone.target_pos.z = 0;
        drone.vel.z = 0;

        updateActiveFlight(drone, drone.id, 1, true, () => []);

        expect(drone.vel.z).toBeCloseTo(expected);
    });

    test('a position tilt limit constrains both the attitude and the available acceleration in AUTO', () => {
        syncAutopilotRuntimeFromValues({
            Copter_pos_aMax: 10,
            Copter_pos_vMax: 5,
            Copter_pos_maxAttitude: 0.05
        });
        drone.fsmState = 'FLYING_MOVING';
        drone.pos = { x: 0, y: 0, z: 2 };
        drone.target_pos = { x: 20, y: 20, z: 2 };
        drone.vel = { x: 0, y: 0, z: 0 };

        for (let tick = 0; tick < 120; tick += 1) {
            updateActiveFlight(drone, drone.id, 1 / 120, true, () => []);
        }

        expect(Math.hypot(drone.vel.x, drone.vel.y)).toBeCloseTo(9.81 * Math.tan(0.05));
        expect(Math.hypot(drone.orientation.pitch, drone.orientation.roll)).toBeCloseTo(0.05);
    });

    test.each([
        ['Flight_com_navMaxRoll', 2, 20, 0],
        ['Flight_com_navMaxPitch', 2, 0, -20],
        ['Flight_com_navMinPitch', -2, 0, 20]
    ] as const)('%s limits acceleration and tilt in the body frame at a rotated heading', (key, limit, right, forward) => {
        const yaw = 0.73;
        const run = (angle: number) => {
            syncAutopilotRuntimeFromValues({ Copter_pos_aMax: 3, Copter_pos_vMax: 5, [key]: angle });
            drone.fsmState = 'FLYING_MOVING';
            drone.pos = { x: 0, y: 0, z: 2 };
            drone.target_pos = { ...bodyPlanarToWorld(right, forward, yaw), z: 2 };
            drone.vel = { x: 0, y: 0, z: 0 };
            drone.orientation = { roll: 0, pitch: 0, yaw };
            drone.target_yaw = yaw;
            for (let tick = 0; tick < 120; tick += 1) {
                updateActiveFlight(drone, drone.id, 1 / 120, true, () => []);
            }
            return {
                speed: worldPlanarToBody(drone.vel.x, drone.vel.y, yaw),
                tilt: right ? drone.orientation.roll : drone.orientation.pitch
            };
        };
        const constrained = run(limit);
        const nominal = run(Math.sign(limit) * 40);
        const movement = right ? 'right' : 'forward';
        const crossMovement = right ? 'forward' : 'right';
        expect(Math.abs(constrained.speed[movement])).toBeCloseTo(9.81 * Math.tan(2 * Math.PI / 180));
        expect(constrained.speed[crossMovement]).toBeCloseTo(0);
        expect(constrained.tilt).toBeCloseTo(limit * Math.PI / 180);
        expect(Math.abs(nominal.speed[movement])).toBeGreaterThan(2 * Math.abs(constrained.speed[movement]));
    });

    test('AUTO starts braking earlier when the opposite pitch limit reduces braking authority', () => {
        const yaw = 0.73;
        const run = (navMaxPitch: number) => {
            syncAutopilotRuntimeFromValues({ Copter_pos_aMax: 3, Copter_pos_vMax: 2, Flight_com_navMaxPitch: navMaxPitch });
            drone.fsmState = 'FLYING_MOVING';
            drone.pos = { x: 0, y: 0, z: 2 };
            drone.target_pos = { ...bodyPlanarToWorld(0, 2, yaw), z: 2 };
            drone.vel = { ...bodyPlanarToWorld(0, 1, yaw), z: 0 };
            drone.orientation = { roll: 0, pitch: 0, yaw };
            drone.target_yaw = yaw;

            for (let tick = 0; tick < 12; tick += 1) {
                updateActiveFlight(drone, drone.id, 1 / 120, true, () => []);
            }
            return worldPlanarToBody(drone.vel.x, drone.vel.y, yaw).forward;
        };
        expect(run(1)).toBeLessThan(1);
        expect(run(40)).toBeGreaterThan(1);
    });

    test('the position pole adjusts planar tracking without changing the route climb', () => {
        const run = (positionK: number) => {
            syncAutopilotRuntimeFromValues({ Copter_pos_k: positionK });
            drone.verticalController = undefined;
            drone.fsmState = 'FLYING_MOVING';
            drone.pos = { x: 0, y: 0, z: 2 };
            drone.target_pos = { x: 0.4, y: 0, z: 3 };
            drone.vel = { x: 0, y: 0, z: 0 };

            for (let tick = 0; tick < 60; tick += 1) {
                updateActiveFlight(drone, drone.id, 1 / 120, true, () => []);
            }
            return { ...drone.pos };
        };
        const slow = run(0.2);
        const nominal = run(1);

        expect(nominal.x).toBeGreaterThan(slow.x);
        expect(nominal.z).toBeCloseTo(slow.z);
    });

    test('vertical P and setpoint weighting change the first step, while I corrects a sustained velocity error', () => {
        const run = (p: number, i: number, b: number, ticks: number) => {
            syncAutopilotRuntimeFromValues({ Copter_alt_p: p, Copter_alt_i: i, Copter_alt_b: b, Copter_alt_maxDelta: 0, Copter_pos_vUp: 1 });
            drone.verticalController = undefined;
            drone.fsmState = 'FLYING_HOVER';
            drone.pos = { x: 0, y: 0, z: 2 };
            drone.target_pos = { ...drone.pos };
            drone.vel = { x: 0, y: 0, z: 0 };
            drone.manualVelocity = { x: 0, y: 0, z: 1, expiresAt: Infinity };

            for (let tick = 0; tick < ticks; tick += 1) {
                updateActiveFlight(drone, drone.id, 1 / 120, true, () => []);
            }
            return drone.vel.z;
        };
        expect(run(1, 0, 0.5, 1)).toBeGreaterThan(run(0.2, 0, 0.5, 1));
        expect(run(1, 0, 0.75, 1)).toBeGreaterThan(run(1, 0, 0.25, 1));
        expect(run(1, 5, 0.5, 120)).toBeGreaterThan(0.9);
        expect(run(1, 0, 0.5, 120)).toBeLessThan(0.5);
    });

    test('vertical I uses the reachable command and drops its climb correction on landing', () => {
        syncAutopilotRuntimeFromValues({ Copter_alt_p: 0, Copter_alt_i: 20, Copter_pos_vUp: 0.1 });
        drone.fsmState = 'FLYING_HOVER';
        drone.pos = { x: 0, y: 0, z: 2 };
        drone.target_pos = { ...drone.pos };
        drone.vel = { x: 0, y: 0, z: 0 };
        drone.manualVelocity = { x: 0, y: 0, z: 100, expiresAt: Infinity };

        for (let tick = 0; tick < 600; tick += 1) {
            updateActiveFlight(drone, drone.id, 1 / 120, true, () => []);
        }
        expect(drone.vel.z).toBeCloseTo(0.1);
        expect(drone.verticalController?.integral).toBeCloseTo(0.4);

        drone.fsmState = 'LANDING_PROCESS';
        drone.manualVelocity = null;
        updateActiveFlight(drone, drone.id, 1 / 120, true, () => []);
        expect(drone.verticalController?.phase).toBe('LANDING_APPROACH');
        expect(drone.verticalController?.integral).toBeLessThan(0);
    });

    test('rejects two conflicting MCE commands issued in the same tick (direct/Lua source)', () => {
        queueMceCommand(drone, MCECommands.MCE_PREFLIGHT, 'direct');

        expect(() => queueMceCommand(drone, MCECommands.MCE_LANDING, 'direct')).toThrow(
            'CRITICAL ERROR: Commands PREFLIGHT, LANDING run at the same time'
        );
        expect(drone.running).toBe(false);
        expect(drone.fsmState).toBe('IDLE');
    });

    // pioneer.arm()/takeoff()/land() call recordTickCommand exactly like queueMceCommand
    // does for Lua's ap.push(), so a Python script that fires two of these synchronously
    // (before its injected asyncio.sleep yield) must be stopped with the same
    // simultaneous-commands error Lua gets, instead of silently applying both.
    test('rejects Python arm() immediately followed by takeoff() in the same tick, mirroring Lua', () => {
        withCommandSource(drone, 'python', () => {
            recordTickCommand(drone, 'preflight');
            enterPreflight(drone);
        });

        expect(() => withCommandSource(drone, 'python', () => {
            recordTickCommand(drone, 'takeoff');
        })).toThrow('CRITICAL ERROR: Commands PREFLIGHT, TAKEOFF run at the same time');
        expect(drone.running).toBe(false);
        expect(drone.fsmState).toBe('IDLE');
    });
});
