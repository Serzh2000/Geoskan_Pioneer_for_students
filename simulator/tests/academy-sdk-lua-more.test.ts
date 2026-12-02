/**
 * Главы 14–20 (уроки 111–145): методы pioneer_sdk без уроков раньше (Python) и функции Lua API (датчики, таймеры, цвет,
 * GPS, камера, mailbox, периферия). Для каждого урока: эталонное решение проходит проверку, заготовка с пропуском нет,
 * типичная ошибка даёт замечание.
 */
import { getSdkPythonAcademyPractices } from '../public/modules/ui/mission-guide/academy/practices/sdk-python.js';
import { getLuaExtrasAcademyPractices } from '../public/modules/ui/mission-guide/academy/practices/lua-extras.js';
import { gradeSdkPythonAcademy } from '../public/modules/ui/mission-guide/academy/evaluation/sdk-python.js';
import { gradeLuaExtrasAcademy } from '../public/modules/ui/mission-guide/academy/evaluation/lua-extras.js';
import { executeAcademyLua, executeAcademyPython } from './academy-runtime-harness.js';
import * as THREE from 'three';
import { setupLuaSim } from './helpers/lua-sim-harness.js';
import { ACADEMY_GPS_LESSON, ACADEMY_GPS_OFFSET, ACADEMY_GPS_START } from '../public/modules/ui/mission-guide/academy/gps-lesson.js';

const pythonLessons = getSdkPythonAcademyPractices();
const luaLessons = getLuaExtrasAcademyPractices();
const LUA_FLIGHTS = [127, 128, 129, 130, 148];
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);

const runPython = (number: number, code: string) => {
    const outcome = executeAcademyPython(code);
    return { outcome, evaluation: gradeSdkPythonAcademy(number, outcome.samples, outcome.events) };
};
const runLua = (number: number, code: string) => {
    const outcome = number === ACADEMY_GPS_LESSON
        ? runRealGpsLesson(code) : executeAcademyLua(code, { flight: LUA_FLIGHTS.includes(number) });
    return { outcome, evaluation: gradeLuaExtrasAcademy(number, outcome.samples, outcome.events) };
};
const errors = (evaluation: { diagnostics: Array<{ kind: string; title: string }> }) => evaluation.diagnostics.filter(item => item.kind === 'error').map(item => item.title);

const sim = await setupLuaSim();
const environment = await import('../public/modules/environment/index.js');
const { prepareAcademyScene, restoreAcademyScene } = await import('../public/modules/ui/mission-guide/academy/scene.js');
const { beginLearningCapture, finishLearningCapture } = await import('../public/modules/core/learning-journal.js');
const { captureDroneSnapshot } = await import('../public/modules/ui/mission-guide/evaluation/text/snapshot.js');
const { syncAutopilotRuntimeFromValues } = await import('../public/modules/autopilot/params-runtime.js');
const luaHarnessId = 'lua_sim_harness';

function runRealGpsLesson(code: string, nav = 0, gnssBoard = 1) {
    Object.assign(document, {
        documentElement: { dataset: {}, getAttribute: () => null },
        body: { dataset: {}, classList: { contains: () => false } },
        createElement: () => ({ getContext: () => null, style: {}, append: () => {}, appendChild: () => {} }),
        createElementNS: () => new EventTarget()
    });
    Object.assign(window, { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true });
    environment.setupEnvironment(new THREE.Scene());
    expect(prepareAcademyScene(ACADEMY_GPS_LESSON, 1000 + ACADEMY_GPS_LESSON)).toBe(true);
    const terrain = environment.activeTrainingTerrain();
    const markers: THREE.Object3D[] = [];
    terrain?.traverse(object => { if (object.name === 'academy-gps-target') markers.push(object); });
    expect(markers.map(marker => [marker.position.x, marker.position.y])).toEqual([[1, 2]]);
    syncAutopilotRuntimeFromValues({ Flight_com_navSystem: nav, BoardPioneer_modules_gnss: gnssBoard });
    const token = beginLearningCapture(luaHarnessId);
    let error = null;
    try {
        sim.run(code, 20, { onStep(_time, { drone }) { error = drone.luaDiagnostics.lastFailureReason; } });
    } catch (failure) {
        error = String(failure);
    } finally {
        restoreAcademyScene();
        syncAutopilotRuntimeFromValues({});
    }
    const snapshot = captureDroneSnapshot(luaHarnessId);
    return { events: finishLearningCapture(luaHarnessId, token), error, samples: snapshot ? [{ elapsedMs: 20000, snapshot }] : [] };
}

test('в главах 14–16 уроки Python 111–124, в главах 17–21 уроки Lua 125–150', () => {
    expect(pythonLessons.map(lesson => lesson.academy!.number)).toEqual(range(111, 124));
    expect(luaLessons.map(lesson => lesson.academy!.number)).toEqual(range(125, 150));
});

describe.each(range(111, 124))('Python-урок %i', number => {
    const lesson = pythonLessons.find(item => item.academy!.number === number)!;
    test('эталонное решение проходит проверку', () => {
        const { outcome, evaluation } = runPython(number, lesson.solutionCode);
        expect({ error: outcome.error, errors: errors(evaluation) }).toEqual({ error: null, errors: [] });
        expect(evaluation.solved).toBe(true);
    });
    test('заготовка с пропуском не засчитывается', () => {
        expect(lesson.starterCode).toContain('___');
        expect(runPython(number, lesson.starterCode).evaluation.solved).toBe(false);
    });
});

describe.each(range(125, 150))('Lua-урок %i', number => {
    const lesson = luaLessons.find(item => item.academy!.number === number)!;
    test('эталонное решение проходит проверку', () => {
        const { outcome, evaluation } = runLua(number, lesson.solutionCode);
        expect({ error: outcome.error, errors: errors(evaluation) }).toEqual({ error: null, errors: [] });
        expect(evaluation.solved).toBe(true);
    });
    test('заготовка с пропуском не засчитывается', () => {
        expect(lesson.starterCode).toContain('___');
        expect(runLua(number, lesson.starterCode).evaluation.solved).toBe(false);
    });
});

// Типичные ошибки: подмена метода, неверный аргумент, пропуск шага. [номер, что заменить, на что]
const pythonMistakes: Array<[number, string, string]> = [
    [111, 'get_yaw', 'get_battery_status'],
    [112, 'go_to_local_point_body_fixed(1, 0, 0, 0)', 'go_to_local_point_body_fixed(0, 1, 0, 0)'],
    [112, 'go_to_local_point_body_fixed(1, 0, 0, 0)', 'go_to_local_point_body_fixed(3, 0, 0, 0)'],
    [113, 'set_manual_speed_body_fixed(0.5, 0, 0, 0)', 'set_manual_speed_body_fixed(0.05, 0, 0, 0)'],
    [113, 'set_manual_speed_body_fixed(0.5, 0, 0, 0)', 'set_manual_speed_body_fixed(0, 0.5, 0, 0)'],
    [114, 'pioneer.disarm()', 'pass'],
    [118, 'camera.get_frame()', 'b""'],
    [119, 'stream.stop()', 'pass'],
    [120, 'print("Каналы приняты:", ok)', 'print("Каналы приняты:", False)'],
    [121, 'pioneer.lua_script_upload(script)', 'pass'],
    [122, 'lua_script_control("Start")', 'lua_script_control("Stop")'],
    [123, 'try_get_ap_status', 'try_get_sta_status'],
    [124, 'pioneer.sta_disconnect()', 'pass']
];
test.each(pythonMistakes)('Python: ошибка в уроке %i («%s» → «%s») не засчитывается', (number, from, to) => {
    const lesson = pythonLessons.find(item => item.academy!.number === number)!;
    expect(lesson.solutionCode).toContain(from);
    const { evaluation } = runPython(number, lesson.solutionCode.replace(from, to));
    expect({ number, solved: evaluation.solved, hasMessage: evaluation.diagnostics.every(item => item.title && item.reason && item.fix) }).toEqual({ number, solved: false, hasMessage: true });
});

test('Python 116 и 117: чтение оптического датчика на земле даёт замечание, а не зачёт', () => {
    for (const number of [116, 117]) {
        const code = `from pioneer_sdk import Pioneer\nimport time\npioneer = Pioneer(simulator=True)\nflow_x, flow_y, quality = pioneer.get_optical_flow()\nprint("Поток:", flow_x, flow_y)\nprint("Расстояние:", 0.4)\nprint("Качество:", quality)\nprint("Опыт завершён")`;
        const { evaluation } = runPython(number, code);
        expect({ number, solved: evaluation.solved }).toEqual({ number, solved: false });
    }
});

test('Python 115: порядок и ответы команд захвата проверяются', () => {
    const lesson = pythonLessons.find(item => item.academy!.number === 115)!;
    const swapped = 'from pioneer_sdk import Pioneer\npioneer = Pioneer(simulator=True)\nprint("Отпускание:", pioneer.cargo_release())\nprint("Захват:", pioneer.cargo_grab())\nprint("Опыт завершён")';
    expect(runPython(115, swapped).evaluation.solved).toBe(false);
    expect(runPython(115, lesson.solutionCode).evaluation.solved).toBe(true);
});

const luaMistakes: Array<[number, string, string]> = [
    [125, 'Sensors.accel()', 'Sensors.gyro()'],
    [126, 'Sensors.gyro()', 'Sensors.accel()'],
    [127, 'ap.updateYaw(math.pi / 2)', ''],
    [128, 'ap.updateYaw(math.pi / 2)', ''],
    [129, 'Sensors.altitude()', '99'],
    [130, 'ap.goToLocalPoint(2, 0, 1)', ''],
    [131, 'Sensors.rc()', 'Sensors.accel()'],
    [132, 'timer:stop()', 'count = count'],
    [133, 'started + 2', 'started + 5'],
    [134, 'globalNow + 2', 'globalNow + 5'],
    [136, 'boardNumber', '"x"'],
    [137, 'fromHSV(120, 100, 100)', 'fromHSV(240, 100, 100)'],
    [138, `${ACADEMY_GPS_START.latitude} + ${ACADEMY_GPS_OFFSET.latitude}`, `${ACADEMY_GPS_START.latitude} + 90`],
    [139, 'print("Результат: "..status)', 'print("Результат: 1")'],
    [140, 'camera.checkRequestRecord())', '1)'],
    [141, 'setHullNumber(7)', 'setHullNumber(8)'],
    [142, 'mailbox.send(me, "привет")', 'mailbox.send(me + 5, "привет")'],
    [143, 'pin:reset()', 'pin:set()'],
    [144, 'port:read(5)', 'port:bytesToRead()'],
    [145, 'bus:exchange("hello", 5)', 'bus:write("hello", 5)'],
    [146, 'mailbox.send(-1, "высота?")', 'mailbox.send(12, "высота?")'],
    [147, 'leader = from', 'leader = height'],
    [147, 'height > best', 'height < best'],
    [148, 'Ev.POINT_REACHED', 'Ev.TAKEOFF_COMPLETE'],
    [149, 'poll:stop()', 'polls = polls'],
    [150, 'cs:reset()', 'cs:set()'],
    [150, 'local answer = bus:read(2)', 'local answer = "xx"']
];
test.each(luaMistakes)('Lua: ошибка в уроке %i («%s» → «%s») не засчитывается', (number, from, to) => {
    const lesson = luaLessons.find(item => item.academy!.number === number)!;
    expect(lesson.solutionCode).toContain(from);
    const { evaluation } = runLua(number, lesson.solutionCode.replace(from, to));
    expect({ number, solved: evaluation.solved, hasMessage: evaluation.diagnostics.every(item => item.title && item.reason && item.fix) }).toEqual({ number, solved: false, hasMessage: true });
});

test('Lua 138: accepted GPS target is one meter east and two north, and arrival is observed by the Lua callback', () => {
    const solution = luaLessons.find(item => item.academy!.number === ACADEMY_GPS_LESSON)!.solutionCode;
    const { outcome, evaluation } = runLua(ACADEMY_GPS_LESSON, solution);
    const target = outcome.events.find(event => event.kind === 'gps-waypoint')?.target;
    expect(target?.x).toBeCloseTo(1, 2);
    expect(target?.y).toBeCloseTo(2, 2);
    expect(target?.z).toBeCloseTo(1, 2);
    const arrival = outcome.events.find(event => event.from === 'FLYING_MOVING' && event.state === 'FLYING_HOVER');
    expect(arrival?.pos).toBeDefined();
    expect(Math.hypot(arrival!.pos!.x - 1, arrival!.pos!.y - 2, arrival!.pos!.z - 1)).toBeLessThan(.18);
    expect(outcome.events).toContainEqual(expect.objectContaining({ kind: 'position', time: arrival?.time }));
    expect(evaluation.solved).toBe(true);

    const noGps = runRealGpsLesson(solution, 2);
    expect(noGps.events).not.toContainEqual(expect.objectContaining({ kind: 'gps-waypoint' }));
    expect(gradeLuaExtrasAcademy(ACADEMY_GPS_LESSON, noGps.samples, noGps.events).solved).toBe(false);
    const disabledBoard = runRealGpsLesson(solution, 0, 0);
    expect(disabledBoard.events).not.toContainEqual(expect.objectContaining({ kind: 'gps-waypoint' }));
    expect(gradeLuaExtrasAcademy(ACADEMY_GPS_LESSON, disabledBoard.samples, disabledBoard.events).solved).toBe(false);
    const localShortcut = solution.replace(/ap\.goToPoint\([^)]*\)/, 'ap.goToLocalPoint(1, 2, 1)');
    expect(runLua(ACADEMY_GPS_LESSON, localShortcut).evaluation.solved).toBe(false);
});

test('Lua 135: время запуска и номер борта в симуляторе читаются так, как описано в уроке', () => {
    const lesson = luaLessons.find(item => item.academy!.number === 135)!;
    const { outcome, evaluation } = runLua(135, lesson.solutionCode);
    expect(outcome.events.filter(event => event.kind === 'print').map(event => event.text).slice(0, 1)).toEqual(['Время запуска: 0']);
    expect(evaluation.solved).toBe(true);
});

test('у каждого нового урока есть объяснение, шаги, подсказка и два варианта ответа', () => {
    for (const lesson of [...pythonLessons, ...luaLessons]) {
        const number = lesson.academy!.number;
        expect({ number, summary: lesson.summary.length > 200 }).toEqual({ number, summary: true });
        expect({ number, steps: (lesson.taskSteps?.length ?? 0) >= 3 }).toEqual({ number, steps: true });
        expect(lesson.academy!.teaching.choices).toHaveLength(2);
        expect(lesson.academy!.hints[0].length).toBeGreaterThan(10);
        expect(lesson.academy!.doneMessage).toBe('Опыт завершён');
    }
});

test('тексты уроков не смешивают языки', () => {
    const joined = (lesson: (typeof luaLessons)[number]) => [lesson.goal, lesson.builderHint, lesson.expectedOutcome, lesson.academy!.experiment, lesson.academy!.teaching.question,
        ...lesson.academy!.teaching.choices.map(choice => choice.text), ...(lesson.taskSteps || [])].join('\n');
    for (const lesson of luaLessons) expect({ n: lesson.academy!.number, bad: /pioneer\.|time\.sleep|Python|import |\bNone\b/.test(joined(lesson)) }).toEqual({ n: lesson.academy!.number, bad: false });
    for (const lesson of pythonLessons) {
        // Уроки 121 и 122 про скрипты Lua на борту: слово Lua в них по делу.
        const pattern = [121, 122].includes(lesson.academy!.number) ? /\bap\.|Timer\.|Sensors\.|Ledbar|\bnil\b|Ev\./ : /\bap\.|Timer\.|Sensors\.|Ledbar|\bLua\b|\bnil\b|Ev\./;
        expect({ n: lesson.academy!.number, bad: pattern.test(joined(lesson)) }).toEqual({ n: lesson.academy!.number, bad: false });
    }
});

describe('нумерация миссий и id уроков', () => {
    // Импорт внутри теста: quests.ts тянет за собой интерфейс, и ему нужен общий загрузчик модулей Jest.
    const load = async () => (await import('../public/modules/learning/quests.js')).buildAcademyQuests;
    test('id уроков 1–110 не сдвинулись, новые идут в конце', async () => {
        const build = await load();
        const python = build('python');
        expect(python).toHaveLength(128);
        expect(python.slice(0, 124).map(quest => quest.id)).toEqual(Array.from({ length: 124 }, (_, i) => `academy-${String(i + 1).padStart(3, '0')}`));
        // Глава 22 (Python, уроки 151–154) идёт после Lua-главы 21: номера 125–150 в линии Python пропущены.
        expect(python.slice(124).map(quest => quest.id)).toEqual(['academy-151', 'academy-152', 'academy-153', 'academy-154']);
        expect(python[108].lesson!.academy!.number).toBe(109);
        expect(python[123].lesson!.academy!.number).toBe(124);
    });
    test('в линии Lua миссии 1–72 прежние, затем уроки 125–150 подряд с номерами миссий 73–98', async () => {
        const build = await load();
        const lua = build('lua');
        expect(lua).toHaveLength(98);
        expect(lua.map(quest => quest.number)).toEqual(Array.from({ length: 98 }, (_, i) => i + 1));
        expect(lua.slice(0, 72).map(quest => quest.id)).toEqual(Array.from({ length: 72 }, (_, i) => `academy-${String(i + 1).padStart(3, '0')}`));
        expect(lua[72].id).toBe('academy-125');
        expect(lua[92].id).toBe('academy-145');
        expect(lua[97].id).toBe('academy-150');
        expect(lua.some(quest => quest.lesson!.academy!.number > 72 && quest.lesson!.academy!.number < 125)).toBe(false);
    });
    test('isAcademyPracticeReady следует каталогу, а не числу 72', async () => {
        const { isAcademyPracticeReady } = await import('../public/modules/ui/mission-guide/academy/practices/index.js');
        expect([1, 72].map(n => [isAcademyPracticeReady(n, 'lua'), isAcademyPracticeReady(n, 'python')])).toEqual([[true, true], [true, true]]);
        expect([73, 110, 111, 124].map(n => [isAcademyPracticeReady(n, 'lua'), isAcademyPracticeReady(n, 'python')])).toEqual([[false, true], [false, true], [false, true], [false, true]]);
        expect([125, 145, 150].map(n => [isAcademyPracticeReady(n, 'lua'), isAcademyPracticeReady(n, 'python')])).toEqual([[true, false], [true, false], [true, false]]);
    });
});
