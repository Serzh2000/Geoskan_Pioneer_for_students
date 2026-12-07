/**
 * Проверки взлёта на высоте реального автопилота.
 *
 * Высота взлёта — параметр Flight_com_takeoffAlt (по умолчанию 0,4 м). Когда её сделали параметром, грейдеры с порогом
 * «выше 0,5 м» перестали засчитывать верную программу: первая миссия практикума на блоках стала непроходимой на рабочем сайте.
 * Полёт здесь строится на высоте из схемы параметров, чтобы новое расхождение порога и параметра ловилось тестом.
 */
import { parameterRules } from '../public/modules/autopilot/parameter-schema.js';
import { FLIGHT_BASICS } from '../public/modules/ui/mission-guide/lessons/pioneer/flight-basics.js';
import { gradePioneerLesson, isFlightFinished } from '../public/modules/ui/mission-guide/lessons/pioneer/grade.js';
import { TEXT_LESSON_GRADERS } from '../public/modules/ui/mission-guide/evaluation/text/graders.js';
import type { DroneSample } from '../public/modules/ui/mission-guide/evaluation/text/trace.js';
import type { DroneSnapshot } from '../public/modules/ui/mission-guide/evaluation/text/snapshot.js';

const TAKEOFF_ALT = parameterRules.get('Flight_com_takeoffAlt')!.initial;
const TAKEOFF_SECONDS = 3, LANDING_SECONDS = 3;
const titles = (samples: DroneSample[]) => gradePioneerLesson(FLIGHT_BASICS[0].expect, samples).filter((item) => item.kind === 'error').map((item) => item.title);

function snapshot(fsmState: string, z: number): DroneSnapshot {
    return { fsmState, pos: { x: 12, y: -7, z }, leds: [{ r: 0, g: 0, b: 0, w: 0 }], flightMode: '', pointReachedFlag: false, recentApiCalls: [], fsmTransitions: [] };
}

/** «Запустить моторы, взлететь, повисеть, приземлиться»: состояние аппарата каждые 100 мс, как его читает проверка. */
function flight(hoverSeconds: number, base = 0, alt = TAKEOFF_ALT): DroneSample[] {
    const samples: DroneSample[] = [];
    let t = 0;
    const add = (seconds: number, state: string, height: (part: number) => number) => {
        for (let i = 0; i < Math.round(seconds * 10); i++, t += 0.1) samples.push({ elapsedMs: Math.round(t * 1000), snapshot: snapshot(state, base + height(i / Math.round(seconds * 10))) });
    };
    add(0.5, 'IDLE', () => 0);
    add(0.5, 'PREFLIGHT', () => 0);
    add(TAKEOFF_SECONDS, 'TAKEOFF_PROCESS', (part) => alt * part);
    add(hoverSeconds, 'FLYING_HOVER', () => alt);
    add(LANDING_SECONDS, 'LANDING_PROCESS', (part) => alt * (1 - part));
    add(1, 'IDLE', () => 0);
    return samples;
}

test('первая миссия на блоках засчитывается на высоте взлёта по умолчанию', () => {
    const samples = flight(4);
    expect(titles(samples)).toEqual([]);
    expect(gradePioneerLesson(FLIGHT_BASICS[0].expect, samples).some((item) => item.kind === 'success')).toBe(true);
});

test('высота считается от места старта: старт с площадки на крыше засчитывается', () => {
    expect(titles(flight(4, 12.3))).toEqual([]);
});

test('низкий взлёт из настроек автопилота тоже взлёт: удержание ниже 0,5 м засчитывается', () => {
    expect(TAKEOFF_ALT).toBeGreaterThan(0);
    expect(titles(flight(4, 0, 0.3))).toEqual([]);
});

test('наблюдение заканчивается, когда дрон сел после взлёта, и не заканчивается в полёте', () => {
    const samples = flight(4);
    const landed = samples.findIndex((sample, index) => index > TAKEOFF_SECONDS * 10 && sample.snapshot.fsmState === 'IDLE');
    expect(isFlightFinished(FLIGHT_BASICS[0].expect, samples.slice(0, landed - 5))).toBe(false);
    expect(isFlightFinished(FLIGHT_BASICS[0].expect, samples)).toBe(true);
});

test('дрон, который не поднялся, не взлетел', () => {
    // Моторы запустили, а взлёт не пошёл: аппарат остаётся на земле.
    const grounded = flight(4).filter((sample) => ['IDLE', 'PREFLIGHT'].includes(sample.snapshot.fsmState));
    expect(titles(grounded)).toEqual(['Дрон не взлетел']);
    expect(isFlightFinished(FLIGHT_BASICS[0].expect, grounded)).toBe(false);
});

test('взлёт, который не дошёл до удержания, не засчитывается', () => {
    // Моторы раскрутились, автопилот начал взлёт, но аппарат остался у земли.
    const stuck = flight(4).filter((sample) => ['IDLE', 'PREFLIGHT', 'TAKEOFF_PROCESS'].includes(sample.snapshot.fsmState))
        .map((sample) => ({ ...sample, snapshot: { ...sample.snapshot, pos: { ...sample.snapshot.pos, z: 0.1 } } }));
    expect(stuck.length).toBeGreaterThan(10);
    expect(titles(stuck)).toEqual(['Дрон не взлетел']);
});

test('без посадки проверка не проходит', () => {
    const airborne = flight(4).filter((sample) => sample.snapshot.fsmState !== 'IDLE' || sample.elapsedMs === 0);
    expect(titles(airborne)).toEqual(['Посадка не завершена']);
});

test('текстовый урок взлёта засчитывает удержание на высоте параметра и не засчитывает недолёт', () => {
    const grade = TEXT_LESSON_GRADERS.takeoff;
    const result = (state: string, z: number) => grade({ ...snapshot(state, z), fsmTransitions: [{ from: 'PREFLIGHT', to: 'TAKEOFF_PROCESS', reason: '' }] });
    expect(result('FLYING_HOVER', TAKEOFF_ALT).map((item) => item.kind)).toEqual(['success']);
    expect(result('TAKEOFF_PROCESS', 0.2).map((item) => item.title)).toEqual(['Высота дрона недостаточна для взлёта']);
    expect(grade(snapshot('IDLE', 0)).map((item) => item.title)).toEqual(['Дрон не начал взлёт']);
});
