import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { LearningEvent } from '../public/modules/core/learning-journal.js';
import { miniBlockLibrary } from '../public/modules/ui/controls/mini-block-library.js';
import { compileBricksXml } from './helpers/bricks-fixtures.js';
import { runMini2Program, withMini2Python } from './helpers/mini2-runtime.js';

const root = path.resolve('examples-blocks-mini2');
const folders = ['08_measurements', '09_routes', '10_signals', '11_camera'];
const cases = folders.flatMap(folder => readdirSync(path.join(root, folder)).map(name => `${folder}/${name}`));
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
const landed = (events: LearningEvent[]) => expect(events.some(event =>
    event.kind === 'state' && event.from === 'LANDING_PROCESS' && event.state === 'IDLE')).toBe(true);
const cameraViews = (events: LearningEvent[]) => events.filter(event => event.kind === 'camera').map(event => event.view);
const displayed = (events: LearningEvent[]) => events.filter(event => event.kind === 'display').map(event => [event.width, event.height]);
const logs = (events: LearningEvent[]) => events.filter(event => event.kind === 'print').map(event => event.text ?? '');
const reading = (events: LearningEvent[], prefix: string) => {
    const line = logs(events).find(text => text.startsWith(prefix));
    if (!line) throw new Error(`Missing sensor log ${prefix}`);
    return Number(line.slice(prefix.length));
};
const arrivalCoordinates = (events: LearningEvent[]) => events
    .filter(event => event.kind === 'state' && event.from === 'FLYING_MOVING' && event.state === 'FLYING_HOVER')
    .map(event => [event.pos?.x ?? NaN, event.pos?.y ?? NaN, event.pos?.z ?? NaN]);
const route = (events: LearningEvent[], expected: number[][]) => {
    const received = arrivalCoordinates(events);
    expect(received).toHaveLength(expected.length);
    expected.forEach((point, index) => point.forEach((coordinate, axis) => {
        expect(received[index][axis]).toBeCloseTo(coordinate, 2);
    }));
    landed(events);
};
const led = (events: LearningEvent[], colour: { r: number; g: number; b: number }, index?: number) => events.filter(event =>
    event.kind === 'led' && (index === undefined || event.ledId === index)
    && event.color?.r === colour.r && event.color.g === colour.g && event.color.b === colour.b);
const green = { r: 0, g: 255, b: 0 };

const observed: Record<string, (events: LearningEvent[]) => void> = {
    '08_measurements/01_axes_at_start.xml': events => {
        for (const axis of ['X', 'Y', 'Z']) expect(reading(events, `${axis}: `)).toBe(0);
        expect(events.some(event => event.kind === 'arm')).toBe(false);
    },
    '08_measurements/02_elapsed_time.xml': events => expect(logs(events)).toContain('Прошла секунда: True'),
    '08_measurements/03_range_vs_position.xml': events => {
        expect(reading(events, 'Локальная Z: ')).toBeCloseTo(1.4);
        expect(reading(events, 'Просвет: ')).toBeCloseTo(1.4);
        landed(events);
    },
    '08_measurements/04_ranger_room.xml': events => expect(logs(events)).toContain('Вокруг свободно: True'),
    '08_measurements/05_compare_down_sensors.xml': events => {
        expect(reading(events, 'Разница отсчётов: ')).toBeCloseTo(0);
        expect(events.some(event => event.kind === 'range' && (event.value ?? 0) > 1)).toBe(true);
        landed(events);
    },
    '08_measurements/06_gnss_availability.xml': events => expect(logs(events)).toContain('ГНСС: позиции пока нет'),
    '08_measurements/07_commanded_velocity.xml': events => {
        expect(reading(events, 'Vx при движении: ')).toBeCloseTo(.6);
        expect(reading(events, 'Vx после остановки: ')).toBeCloseTo(0);
        landed(events);
    },
    '08_measurements/08_yaw_check.xml': events => {
        expect(reading(events, 'Угол рысканья: ')).toBeCloseTo(45, 0);
        landed(events);
    },
    '09_routes/01_parameter_rectangle.xml': events => route(events, [[0, 0, .8], [1.8, 0, .8], [1.8, .6, .8], [0, .6, .8], [0, 0, .8]]),
    '09_routes/02_arc_by_angles.xml': events => route(events, [[1, 0, .8], [Math.SQRT1_2, Math.SQRT1_2, .8], [0, 1, .8], [-Math.SQRT1_2, Math.SQRT1_2, .8], [-1, 0, .8]]),
    '09_routes/03_climbing_spiral.xml': events => route(events, [[1, 0, .6], [0, 1, .75], [-1, 0, .9], [0, -1, 1.05], [1, 0, 1.2]]),
    '09_routes/04_survey_rows.xml': events => route(events, [[0, 0, .8], [2, 0, .8], [2, .5, .8], [0, .5, .8], [0, 1, .8], [2, 1, .8]]),
    '09_routes/05_body_frame_course.xml': events => {
        route(events, [[0, 0, .8], [1, 0, .8], [1, 1, .8]]);
        expect(logs(events)).toContain('Конец маршрута: (1.0, 1.0, 0.8)');
    },
    '09_routes/06_timed_ascent.xml': events => {
        expect(reading(events, 'Второй участок: ')).toBeGreaterThan(reading(events, 'Первый участок: ') + .2);
        route(events, [[.5, 0, 1], [2.5, 0, 1]]);
    },
    '09_routes/07_cross_section.xml': events => route(events, [[0, -1, .7], [0, 0, 1.6], [0, 1, .7]]),
    '09_routes/08_widening_triangles.xml': events => route(events, [
        [1, 0, .8], [0, 1, .8], [-1, 0, .8], [1, 0, .8], [2, 0, .8], [0, 2, .8], [-2, 0, .8], [2, 0, .8]
    ]),
    '10_signals/01_sensor_toggle.xml': events => {
        expect(led(events, green, 0)).toHaveLength(1);
        expect(led(events, green, 1)).toHaveLength(1);
        expect(events.findIndex(event => event.kind === 'range' && (event.value ?? 0) > .8))
            .toBeLessThan(events.findIndex(event => event.kind === 'led'));
        landed(events);
    },
    '10_signals/02_arrival_log.xml': events => {
        expect(logs(events)).toContain('Точка подтверждена');
        route(events, [[1, 0, .9]]);
    },
    '10_signals/03_flight_branch.xml': events => {
        expect(logs(events)).toContain('Высокий заход');
        expect(logs(events)).not.toContain('Низкий заход');
        route(events, [[0, 0, 1.4], [.75, 0, 1.4]]);
    },
    '10_signals/04_led_checklist.xml': events => {
        const [armed] = led(events, { r: 255, g: 128, b: 0 }, 0);
        const [arrived] = led(events, { r: 0, g: 0, b: 255 }, 1);
        const [dark] = led(events, { r: 0, g: 0, b: 0 });
        expect(armed.time).toBeLessThan(arrived.time);
        expect(arrived.time).toBeLessThan(dark.time);
        landed(events);
    },
    '10_signals/05_grab_sequence.xml': events => {
        expect(logs(events).filter(text => text.startsWith('Grab '))).toEqual(['Grab False', 'Grab True', 'Grab False']);
        expect(logs(events)).toContain('Захват оставлен открытым');
    },
    '10_signals/06_collect_maximum.xml': events => {
        const readings = events.filter(event => event.kind === 'range').map(event => event.value ?? 0);
        expect(readings).toHaveLength(10);
        expect(reading(events, 'Максимальный просвет: ')).toBeCloseTo(Math.max(...readings));
        expect(Math.max(...readings) - Math.min(...readings)).toBeGreaterThan(.6);
        landed(events);
    },
    '11_camera/01_camera_resolution.xml': events => {
        expect(reading(events, 'Ширина: ')).toBe(640);
        expect(reading(events, 'Высота: ')).toBe(360);
        expect(cameraViews(events)).toHaveLength(1);
    },
    '11_camera/02_dual_camera_compare.xml': events => {
        expect(cameraViews(events)).toEqual(['front', 'bottom']);
        expect(displayed(events)).toEqual([[640, 360], [640, 360]]);
    },
    '11_camera/03_resize_preview.xml': events => expect(displayed(events)).toEqual([[640, 360], [160, 90]]),
    '11_camera/04_center_crop.xml': events => expect(displayed(events)).toEqual([[240, 160]]),
    '11_camera/05_aruco_gate.xml': events => {
        expect(events.some(event => event.kind === 'detect' && event.markers?.some(marker => marker.id === 12))).toBe(true);
        expect(led(events, green, 0)).toHaveLength(1);
        expect(led(events, green, 1)).toHaveLength(1);
        landed(events);
    },
    '11_camera/06_servo_image_pair.xml': events => {
        expect(logs(events).filter(text => /^(?:Servo|Photo) /.test(text))).toEqual([
            'Servo 0.0', 'Photo /mnt/media/photos/view_level.jpg', 'Servo -45.0', 'Photo /mnt/media/photos/view_down.jpg', 'Servo 0.0'
        ]);
        expect(cameraViews(events)).toEqual(['front', 'front']);
    }
};

const bridgeObservers = `
import js
import cv2
_grab = js.pioneer2_grab
_servo = js.pioneer2_camera_tilt
_photo = cv2.imwrite
def watch_grab(drone, closed):
    print("Grab", closed)
    return _grab(drone, closed)
def watch_servo(drone, angle):
    print("Servo", angle)
    return _servo(drone, angle)
def watch_photo(filename, frame):
    saved = _photo(filename, frame)
    if saved:
        print("Photo", filename)
    return saved
js.pioneer2_grab = watch_grab
js.pioneer2_camera_tilt = watch_servo
cv2.imwrite = watch_photo
`;

test('every XML project has library metadata and an observable behavioral assertion', () => {
    expect(Object.keys(miniBlockLibrary).sort()).toEqual([...cases].sort());
    expect(Object.keys(observed).sort()).toEqual([...cases].sort());
    expect(new Set(Object.values(miniBlockLibrary).map(entry => entry?.title)).size).toBe(cases.length);
    for (const file of cases) {
        const example = miniBlockLibrary[file];
        expect(example?.title).toMatch(/[А-Яа-я]/);
        expect(example?.description).toMatch(/[А-Яа-я]/);
        expect(example?.topic).toMatch(/[А-Яа-я]/);
    }
});

for (const file of cases) {
    withMini2Python(`${file}: its Bricks-generated Python produces the expected result`, () => {
        const result = runMini2Program(bridgeObservers + compileBricksXml(read(file)), { seconds: 50, markers: true });
        expect(result.error).toBeNull();
        observed[file](result.events);
    }, 60_000);
}

withMini2Python('the GNSS availability project distinguishes a real simulated fix from no fix', () => {
    const file = '08_measurements/06_gnss_availability.xml';
    const result = runMini2Program(compileBricksXml(read(file)), { seconds: 10, gnssConnected: true });
    expect(result.error).toBeNull();
    expect(logs(result.events)).toContain('ГНСС: позиция доступна');
    expect(result.events).toContainEqual(expect.objectContaining({ kind: 'gps-position' }));
});
