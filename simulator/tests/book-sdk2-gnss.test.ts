import { readFileSync } from 'node:fs';
import { runMini2Program, withMini2Python } from './helpers/mini2-runtime.js';

const listing = 'python-onboard/pioneer_sdk2/sdk2_10_gnss_route.py';
const chapter = '../book/tex/chapters/python-onboard/01a_sdk2_flight.tex';
const source = () => readFileSync(`../examples/${listing}`, 'utf8');

test('книга подключает тот же файл, который исполняет проверка', () => {
    expect(readFileSync(chapter, 'utf8')).toContain(`\\begin{codefile}[python]{${listing}}`);
});

test('автономное развёртывание содержит тот же листинг', () => {
    expect(readFileSync('examples-python-sdk2/sdk2_10_gnss_route.py', 'utf8')).toBe(source());
});

withMini2Python('листинг из книги летит по ГНСС выше 4 м, читает координаты и садится', () => {
    const { error, events, samples } = runMini2Program(source(), {
        seconds: 45, parameters: { Flight_com_navSystem: 0 }
    });
    expect(error).toBeNull();
    const target = events.find((event) => event.kind === 'gps-waypoint');
    expect(target).toMatchObject({ gps: [0.000018, 0.0000179, 5], text: 'relative' });
    const arrived = events.find((event) => event.kind === 'state' && event.from === 'FLYING_MOVING' && event.state === 'FLYING_HOVER');
    expect(arrived?.pos).toEqual(target?.target);
    expect(arrived!.pos!.z).toBeGreaterThan(4);
    expect(arrived!.pos!.x).toBeCloseTo(1, 1);
    expect(arrived!.pos!.y).toBeCloseTo(2, 1);
    const reading = events.find((event) => event.kind === 'gps-position');
    const print = events.find((event) => event.kind === 'print' && event.text?.startsWith('ГНСС:'));
    expect(reading!.time).toBeGreaterThanOrEqual(arrived!.time);
    expect(print?.text).toBe('ГНСС: 59.9022198, 30.5012524, 5.40 м');
    const landed = events.find((event) => event.kind === 'state' && event.from === 'LANDING_PROCESS' && event.state === 'IDLE');
    expect(landed!.time).toBeGreaterThan(print!.time);
    expect(samples.at(-1)?.snapshot).toMatchObject({ fsmState: 'IDLE', pos: { z: 0 } });
});

withMini2Python('тот же листинг останавливается перед запуском моторов без GPS', () => {
    const { error, events } = runMini2Program(source(), { parameters: { Flight_com_navSystem: 2 } });
    expect(error).toBe('SystemExit: Выберите режим GPS');
    expect(events.some((event) => event.kind === 'arm' || event.kind === 'gps-waypoint')).toBe(false);
});
