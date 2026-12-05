/**
 * Оркестрация проверки текстовых (Lua/Python) уроков практикума.
 *
 * Эта проверка НЕ запускает скрипт сама — вызывающая сторона (интегратор в
 * `interactions/`) должна была уже дёрнуть `restartAndRunSimulation()` (или
 * эквивалент кнопки «ЗАПУСТИТЬ») ДО вызова `runTextLessonCheck`. Здесь мы только
 * наблюдаем состояние каждые ~100 мс в течение заданного интервала, затем
 * проверяем конечное состояние и последовательность видимых изменений.
 *
 * В кодовой базе нет события «скрипт завершил выполнение» (проверено), поэтому
 * задержка — намеренно прагматичное решение: `waitMs` задаётся отдельно на каждый
 * вызов, а не хардкодится одним значением на все уроки (урок с `Timer.callLater(3, ...)`
 * требует заметно больше времени ожидания, чем урок с мгновенным включением светодиода).
 */
import type { GuideEvaluation } from '../../types.js';
import { captureDroneSnapshot } from './snapshot.js';
import { TEXT_LESSON_GRADERS } from './graders.js';
import { currentDroneId } from '../../../../core/state.js';
import { gradeWalkthroughTrace, type DroneSample } from './trace.js';
import { finishLearningCapture, hasLearningMessage, learningProgressCount } from '../../../../core/learning-journal.js';
import { gradeDroneAcademy, type DroneAcademyActivity } from '../../academy/evaluation/drone.js';
import { gradeSignalsCode } from '../../academy/evaluation/signals-code.js';
import { gradeTimeAcademy } from '../../academy/evaluation/time.js';
import { gradeFlightAcademy } from '../../academy/evaluation/flight.js';
import { gradeTelemetryAcademy } from '../../academy/evaluation/telemetry.js';
import { gradeSdkExtrasAcademy } from '../../academy/evaluation/sdk-extras.js';
import { gradeSdkPythonAcademy } from '../../academy/evaluation/sdk-python.js';
import { gradeLuaExtrasAcademy } from '../../academy/evaluation/lua-extras.js';
import { gradeVisionColorAcademy } from '../../academy/evaluation/vision-color.js';
import { gradeVisionAcademy } from '../../academy/evaluation/vision.js';
import { buildFlightTimeline } from './timeline.js';
import { gradeSdk2Mission, isSdk2Mission } from '../../mini2/sdk2-missions.js';
import { gradeBricksMission, isBricksMission } from '../../mini2/bricks-missions.js';
import { PIONEER_BY_TOPIC } from '../../lessons/pioneer/catalog.js';
import { gradePioneerLesson, isFlightFinished } from '../../lessons/pioneer/grade.js';

const DEFAULT_WAIT_MS = 2500;
/**
 * Урок Академии, где программа уже начала работу, а потом столько времени ничего не делает и дрон стоит на месте,
 * застрял: обычно он ждёт события, которое не придёт (вписана не та команда, и дрон висит вместо посадки). Без этого
 * проверка ждала бы до конца waitMs (у полётов 7 минут) и выглядела бы зависшей.
 */
export const ACADEMY_STALL_MS = 20000;
const STALL_MOVE_M = 0.2;   // висение слегка гуляет; настоящий полёт за 20 секунд уходит много дальше

const stages: Record<string, string> = {
    IDLE: 'На земле', PREFLIGHT: 'Подготовка к взлёту', TAKEOFF_PROCESS: 'Взлёт',
    FLYING_MOVING: 'Полёт к точке', FLYING_HOVER: 'Удержание позиции', LANDING_PROCESS: 'Посадка'
};
export function stalledRunDiagnostic(seconds: number, snapshot?: { fsmState: string; pos: { z: number } }) {
    const stage = snapshot && stages[snapshot.fsmState];
    const altitude = snapshot?.pos.z;
    const where = stage && Number.isFinite(altitude)
        ? ` · ${stage}, ${altitude!.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} м` : '';
    return {
        kind: 'error' as const,
        title: `Нет прогресса ${seconds} с${where}`,
        reason: 'Проверка не обнаружила движения дрона, новых команд или сообщений программы. Возможно, она ждёт события, которое ещё не наступило.',
        fix: 'Сверьте состояние дрона с условием ожидания. Если зависло готовое решение, повторите проверку в открытой вкладке. При повторном сбое передайте учителю этап полёта и высоту из сообщения.'
    };
}

function wait(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Only compare inactivity between sufficiently close observations. Chrome can
 * suspend the whole tab; the wall clock keeps ticking while Python and physics
 * both stop. Keep the separate per-lesson deadline bounded by wall time. */
export function inactivityClock(start: number): (timestamp: number) => number {
    let previous = start;
    let observedMs = 0;
    return timestamp => {
        const gap = timestamp - previous;
        // Normal polling is 100 ms, and throttled background timers can take 1 s.
        if (gap > 0 && gap <= 2000) observedMs += gap;
        previous = timestamp;
        return observedMs;
    };
}

export async function runTextLessonCheck(
    topicId: string,
    options?: { waitMs?: number; language?: 'lua' | 'python'; capture?: { droneId: string; token: number }; activity?: DroneAcademyActivity; doneMessage?: string; isCurrent?: () => boolean }
): Promise<GuideEvaluation> {
    const timelineHolder: { samples: DroneSample[]; stalledMs?: number } = { samples: [] };
    let evaluation = await evaluateTextLesson(topicId, options, timelineHolder);
    if (timelineHolder.stalledMs) {
        const diagnostic = stalledRunDiagnostic(Math.round(timelineHolder.stalledMs / 1000), timelineHolder.samples.at(-1)?.snapshot);
        evaluation = { ...evaluation, solved: false, diagnostics: [diagnostic, ...evaluation.diagnostics.filter((item) => item.kind !== 'success')] };
    }
    const timeline = buildFlightTimeline(timelineHolder.samples);
    return timeline ? { ...evaluation, timeline } : evaluation;
}

async function evaluateTextLesson(
    topicId: string,
    options: { waitMs?: number; language?: 'lua' | 'python'; capture?: { droneId: string; token: number }; activity?: DroneAcademyActivity; doneMessage?: string; isCurrent?: () => boolean } | undefined,
    timelineHolder: { samples: DroneSample[]; stalledMs?: number }
): Promise<GuideEvaluation> {
    const waitMs = options?.waitMs ?? DEFAULT_WAIT_MS;
    const startedAt = performance.now();
    const droneId = currentDroneId;
    // Урок на блоках pioneer_*: наблюдение кончается, когда дрон сел (плюс короткая пауза), а не по таймеру.
    const pioneer = PIONEER_BY_TOPIC[topicId];
    let finishedAt: number | null = null;
    const samples: DroneSample[] = timelineHolder.samples;
    // Застревание следим только в уроках Академии и только после первого действия программы: до него может идти загрузка Python.
    const watchStall = Boolean(options?.activity && options.capture);
    let progress = 0;
    const observationTime = inactivityClock(startedAt);
    let calmSince = 0;
    let calmPos: { x: number; y: number; z: number } | null = null;
    let calmStatus = '';
    do {
        if (options?.isCurrent && !options.isCurrent()) break;
        const current = captureDroneSnapshot(droneId);
        if (current) samples.push({ elapsedMs: performance.now() - startedAt, snapshot: current });
        if (current && /ОШИБКА|CRASHED|DISARMED_FALL/.test(current.status || '')) break;
        if (options?.capture && options.doneMessage && hasLearningMessage(options.capture.droneId, options.capture.token, options.doneMessage)) break;
        if (watchStall && current) {
            const now = observationTime(performance.now());
            const count = learningProgressCount(options!.capture!.droneId, options!.capture!.token);
            const status = `${current.status || ''}|${current.fsmState}`;
            const moved = !calmPos || Math.hypot(current.pos.x - calmPos.x, current.pos.y - calmPos.y, current.pos.z - calmPos.z) > STALL_MOVE_M;
            if (count !== progress || moved || status !== calmStatus) {
                progress = count;
                calmSince = now;
                calmPos = { ...current.pos };
                calmStatus = status;
            } else if (progress > 0 && now - calmSince >= ACADEMY_STALL_MS) {
                timelineHolder.stalledMs = now - calmSince;
                break;
            }
        }
        if (pioneer && isFlightFinished(pioneer.expect, samples)) {
            finishedAt ??= performance.now();
            if (performance.now() - finishedAt > 800) break;
        }
        const remaining = waitMs - (performance.now() - startedAt);
        if (remaining <= 0) break;
        await wait(Math.min(100, remaining));
    // Выход - только по break выше: дрон закончил, разбился или вышло время.
    // eslint-disable-next-line no-constant-condition
    } while (true);
    const snapshot = samples[samples.length - 1]?.snapshot || null;

    // Миссии трека «Мини 2 · SDK2»: проверка сверяет журнал запуска с ожиданием миссии.
    if (isSdk2Mission(topicId)) {
        const events = options?.capture ? finishLearningCapture(options.capture.droneId, options.capture.token) : [];
        return gradeSdk2Mission(topicId, samples, events);
    }

    // Миссии трека «Мини 2 · Bricks»: блоки собираются в Python, проверка сверяет журнал запуска.
    if (isBricksMission(topicId)) {
        const events = options?.capture ? finishLearningCapture(options.capture.droneId, options.capture.token) : [];
        return gradeBricksMission(topicId, samples, events);
    }

    if (/^academy-\d{3}$/.test(topicId)) {
        const events = options?.capture ? finishLearningCapture(options.capture.droneId, options.capture.token) : [];
        const number = Number(topicId.slice(-3));
        if (number <= 9) return gradeDroneAcademy(number, samples, events, options?.activity || { code: '' });
        if (number <= 27) return gradeSignalsCode(number, samples, events, options?.activity || { code: '' });
        if (number <= 36) return gradeTimeAcademy(number, samples, events);
        if (number <= 63) return gradeFlightAcademy(number, samples, events, options?.activity || { code: '' });
        if (number <= 72) return gradeTelemetryAcademy(number, samples, events, options?.activity || { code: '' });
        if (number <= 108) return gradeVisionAcademy(number, samples, events, options?.activity || { code: '' });
        if (number <= 110) return gradeSdkExtrasAcademy(number, samples, events);
        if (number <= 124) return gradeSdkPythonAcademy(number, samples, events);
        if (number <= 150) return gradeLuaExtrasAcademy(number, samples, events);
        if (number <= 154) return gradeVisionColorAcademy(number, samples, events);
    }

    if (pioneer) {
        const diagnostics = gradePioneerLesson(pioneer.expect, samples);
        return { solved: !diagnostics.some((diagnostic) => diagnostic.kind === 'error'), complete: true, diagnostics };
    }

    const grader = TEXT_LESSON_GRADERS[topicId];
    if (!grader) {
        return {
            solved: false,
            complete: snapshot !== null,
            diagnostics: [{
                kind: 'error',
                title: 'Проверка для этой темы ещё не реализована',
                reason: `Не найден грейдер для topic-id "${topicId}".`,
                fix: 'Сообщите об этом разработчикам урока — нужен грейдер в TEXT_LESSON_GRADERS.'
            }]
        };
    }

    if (!snapshot) {
        return {
            solved: false,
            complete: false,
            diagnostics: [{
                kind: 'error',
                title: 'Не удалось прочитать состояние дрона',
                reason: 'В симуляторе нет дрона с текущим currentDroneId — возможно, симуляция ещё не инициализирована.',
                fix: 'Убедитесь, что симуляция запущена, и повторите проверку.'
            }]
        };
    }

    // Lua's delayed exercise intentionally controls the second LED.
    let gradingSnapshot = topicId === 'led-delayed' && options?.language === 'lua'
        ? { ...snapshot, leds: [snapshot.leds[1]] } : snapshot;
    if (topicId === 'route' && samples[0]) {
        gradingSnapshot = { ...snapshot, pos: { ...snapshot.pos,
            x: snapshot.pos.x - samples[0].snapshot.pos.x,
            y: snapshot.pos.y - samples[0].snapshot.pos.y } };
    }
    let diagnostics = grader(gradingSnapshot);
    if (options?.language) {
        diagnostics = diagnostics.filter(item => !(item.kind === 'info' && ['led-sequence', 'led-confirm', 'led-delayed'].includes(topicId)));
        if (topicId === 'route') diagnostics = diagnostics.filter(item => item.kind !== 'info');
        diagnostics.push(...gradeWalkthroughTrace(topicId, samples, options.language));
    }
    const solved = !diagnostics.some((diagnostic) => diagnostic.kind === 'error');

    return {
        solved,
        complete: true,
        diagnostics
    };
}
