import { barometerPythonExample, gnssPythonExample } from '../public/modules/docs/altitude-examples.js';
import { runMini2Program, withMini2Python } from './helpers/mini2-runtime.js';

// Exercises the browser's Python transformer and SDK2 with the CPython flight fixture.
function checkFlight(source: string, navSystem: number, targetHeight: number, expectedOutput: string) {
    const { error, events, samples } = runMini2Program(source, {
        seconds: 45,
        parameters: { Flight_com_navSystem: navSystem, Flight_com_takeoffAlt: 0.4 }
    });
    expect(error).toBeNull();
    expect(events).toContainEqual(expect.objectContaining({ kind: 'arm', accepted: true }));
    const transitions = events.filter((event) => event.kind === 'state');
    expect(transitions.map((event) => event.state)).toEqual([
        'PREFLIGHT', 'TAKEOFF_PROCESS', 'FLYING_HOVER', 'FLYING_MOVING', 'FLYING_HOVER', 'LANDING_PROCESS', 'IDLE'
    ]);
    expect(transitions[3].target).toEqual({ x: 0, y: 0, z: targetHeight });
    expect(transitions[4].pos).toEqual({ x: 0, y: 0, z: targetHeight });
    expect(samples.some(({ snapshot }) => snapshot.fsmState === 'FLYING_MOVING'
        && snapshot.pos!.z > 4 && snapshot.pos!.z < targetHeight)).toBe(true);

    const output = events.filter((event) => event.kind === 'print');
    expect(output.map((event) => event.text)).toEqual([expectedOutput]);
    expect(output[0].time).toBeGreaterThanOrEqual(transitions[4].time);
    expect(output[0].time).toBeLessThanOrEqual(transitions[5].time);
    expect(samples.at(-1)?.snapshot).toMatchObject({ fsmState: 'IDLE', pos: { x: 0, y: 0, z: 0 } });
}

withMini2Python('пример барометра SDK2 достигает локальной точки, читает высоту и садится', () => {
    checkFlight(barometerPythonExample, 2, 6, 'Барометр, м 6.0');
});

withMini2Python('пример ГНСС SDK2 достигает относительной точки, читает координаты и садится', () => {
    checkFlight(gnssPythonExample, 0, 6.4, 'Координаты ГНСС (59.9022018, 30.5012345, 6.4)');
});
