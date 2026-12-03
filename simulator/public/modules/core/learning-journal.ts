/** Bounded evidence captured only during a guided experiment, never persisted. */
export type LearningEvent = {
    time: number;
    kind: 'arm' | 'print' | 'led' | 'state' | 'position' | 'range' | 'camera' | 'detect' | 'display' | 'annotation' | 'velocity' | 'param-read' | 'param-write' | 'gps-waypoint' | 'gps-position';
    gps?: readonly [latitude: number, longitude: number, altitude: number] | null;
    paramSource?: 'sdk2' | 'ros2';
    frameId?: number;
    width?: number;
    height?: number;
    view?: string;
    dictionary?: string;
    /** Метки детектора ArUco; у нейросети (dictionary 'yolo') id — класс COCO, corners — два угла рамки, score — уверенность. */
    markers?: Array<{ id: number; corners: Array<[number, number]>; score?: number }>;
    velocity?: { x: number; y: number; z: number };
    point?: { x: number; y: number };
    value?: number;
    text?: string;
    accepted?: boolean;
    state?: string;
    from?: string;
    pos?: { x: number; y: number; z: number };
    target?: { x: number; y: number; z: number };
    yaw?: number;
    ledId?: number;
    color?: { r: number; g: number; b: number };
};
function copyEvent(event: LearningEvent): LearningEvent {
    return { ...event, ...(event.color ? { color: { ...event.color } } : {}), ...(event.pos ? { pos: { ...event.pos } } : {}), ...(event.target ? { target: { ...event.target } } : {}), ...(event.markers ? { markers: event.markers.map(marker => ({ ...marker, corners: marker.corners.map(point => [...point] as [number, number]) })) } : {}), ...(event.velocity ? { velocity: { ...event.velocity } } : {}), ...(event.point ? { point: { ...event.point } } : {}) };
}
/** Сколько последних событий хранит запуск; миссиям Мини 2 нужно больше (подсветка пишет событие на каждый светодиод платы). */
const DEFAULT_MAX_EVENTS = 512;
const captures = new Map<string, { token: number; events: LearningEvent[]; origin?: number; limit: number; progress: number }>();
/** Чтения датчиков (положение, дальномер, скорость) не считаются ходом программы: цикл ожидания опрашивает их без конца. */
const READ_KINDS = new Set<LearningEvent['kind']>(['position', 'range', 'velocity', 'param-read', 'gps-position']);
let serial = 0;

export function beginLearningCapture(droneId: string, limit: number = DEFAULT_MAX_EVENTS): number {
    const token = ++serial;
    captures.set(droneId, { token, events: [], limit, progress: 0 });
    return token;
}

export function recordLearningEvent(droneId: string, event: LearningEvent): void {
    const capture = captures.get(droneId);
    if (!capture) return;
    capture.events.push(copyEvent({ ...event, time: event.time - (capture.origin || 0) }));
    if (!READ_KINDS.has(event.kind)) capture.progress++;
    if (capture.events.length > capture.limit) capture.events.splice(0, capture.events.length - capture.limit);
}

export function markLearningRunStarted(droneId: string, simulationTime: number): void {
    const capture = captures.get(droneId);
    if (capture) capture.origin = simulationTime;
}

export function finishLearningCapture(droneId: string, token: number): LearningEvent[] {
    const capture = captures.get(droneId);
    if (!capture || capture.token !== token) return [];
    captures.delete(droneId);
    return capture.events.map(copyEvent);
}

/**
 * Сколько действий программы (вывод, команды, смены состояния, кадры) записано за запуск. Число только растёт:
 * пока оно не меняется и дрон стоит на месте, программа ничего не делает, например ждёт события, которое не придёт.
 */
export function learningProgressCount(droneId: string, token: number): number {
    const capture = captures.get(droneId);
    return capture?.token === token ? capture.progress : 0;
}

export function hasLearningMessage(droneId: string, token: number, text: string): boolean {
    const capture = captures.get(droneId);
    return capture?.token === token && capture.events.some(event => event.kind === 'print' && event.text === text);
}
