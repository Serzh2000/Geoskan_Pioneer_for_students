import type { DroneModelId, ExamplesSet } from '../core/drone-models.js';
import { describeExample } from '../ui/controls/example-metadata.js';
import type { SceneExportEntry, SceneExportFile } from '../ui/scene-manager/scene-file-format.js';

const vector = (x = 0, y = 0, z = 0) => ({ x, y, z });
const object = (sceneType: string, x = 0, y = 0, z = 0): SceneExportEntry => ({
    sceneType, position: vector(x, y, z), rotation: vector(), scale: vector(1, 1, 1)
});

function marker(dictionary: string, id: number, x: number, y: number, height = .035, printedSide = .84, vertical = false) {
    const prop = object(dictionary.includes('APRILTAG') ? 'apriltag' : 'aruco', x, y, height);
    // The default 1.05 m sheet includes a white margin. Pose solvers take the black square's side.
    const scale = printedSide / .84;
    return { ...prop, markerDictionary: dictionary, value: String(id), scale: vector(scale, scale, scale),
        rotation: vector(vertical ? Math.PI / 2 : 0) };
}

function markerField(dictionary: string): SceneExportEntry[] {
    return Array.from({ length: 12 }, (_, i) => marker(dictionary, i, (i % 4 - 1) * 1.6, (Math.floor(i / 4) - 1) * 1.6));
}

function railway(): SceneExportEntry[] {
    const rail = { ...object('rail'), closed: true,
        points: [vector(-7, 7), vector(10, 7), vector(16, 16), vector(10, 24), vector(-7, 24), vector(-14, 16)] };
    const train: SceneExportEntry = { ...object('train'), vehicle: {
        kind: 'train', name: 'Поезд 1', routeIndex: 0, speed: .3, accel: 1, mode: 'loop', direction: 1,
        startOffset: 0, autoStart: false, wagons: 1, marker: { enabled: true, kind: 'ArUco', dictionary: 'DICT_6X6_250', id: '12', size: 1 }
    } };
    return [rail, train];
}

/** Returns a fresh, serializable working scene. Coordinates are local metres, +Y is the forward camera at yaw zero. */
export function sceneForLibraryExample(path: string, set: ExamplesSet, model: DroneModelId): SceneExportFile {
    const { modules, topic } = describeExample(set, path, model);
    const name = path.replace(/\\/g, '/').toLowerCase();
    const objects: SceneExportEntry[] = [];
    if (modules.includes('gnss') || /kudrovo|gnss/.test(name)) {
        objects.push({ ...object('map-kudrovo'), mapVersion: '2026-11-29T14:57:51Z' });
    } else if (name.includes('train_tracking')) {
        objects.push(...railway());
    } else if (modules.includes('grab') || /cargo|grab_sequence/.test(name)) {
        objects.push(object('cargo', 0, 0), object('pad-h', 1.5, .5));
        if (name.includes('two_cargo')) objects.push(object('cargo', .22, 0));
    } else if (/apriltag_field|marker_field|marker_led_on/.test(name)) {
        objects.push(...markerField(name.includes('apriltag') ? 'DICT_APRILTAG_36h11' : 'DICT_6X6_250'));
        if (name.includes('marker_led_on')) objects.push(marker('DICT_APRILTAG_36h11', 12, 5, 0));
    } else if (/aruco_distance|aruco_follow|follow_aruco|aruco_basics/.test(name)) {
        const basics = name.includes('aruco_basics');
        const airborne = /follow|example3/.test(name);
        objects.push(marker(basics ? 'DICT_6X6_50' : 'DICT_4X4_50', 12, 0, airborne ? 1.3 : .8,
            airborne ? 1.25 : .18, basics ? .05 : .10, true));
    } else if (/marker|aruco|precision_landing/.test(name)) {
        objects.push(marker('DICT_6X6_250', 12, .6, .3), marker('DICT_6X6_250', 10, -1.5, 1.5),
            marker('DICT_6X6_250', 11, 1.5, -1.5));
    } else if (/color_tracking/.test(name)) {
        objects.push({ ...object('building', .4, 3), floors: 1, scale: vector(.30, .25, .65),
            building: { bodyColor: 0xf20c13, roofMarker: { enabled: false, kind: 'ArUco', id: '0', size: 1 } } });
    } else if (/ocr/.test(name)) {
        objects.push({ ...object('heliport', 0, 3, 1), rotation: vector(Math.PI / 2), scale: vector(.45, .45, .45) });
    } else if (modules.includes('npu') || /human|person|yolo|pose_signal/.test(name)) {
        objects.push({ ...object('example-person', -.85, 3.6), rotation: vector(0, 0, -Math.PI / 2) },
            { ...object('example-person', .65, 3.1), value: 'handsUp', rotation: vector(0, 0, -Math.PI / 2) });
    } else if (modules.includes('ranger') || /ranger/.test(name)) {
        for (const [x, y] of [[0, 2.2], [2.8, 0], [0, -3.2], [-2.5, 0]]) {
            objects.push({ ...object('building', x, y), floors: 1, scale: vector(.24, .24, .7) });
        }
    } else if (modules.includes('camera') || modules.includes('servo')) {
        objects.push(object('heliport', 0, 4), object('flag', -2.5, 5), object('transport', 3, 7));
    } else if (topic === 'Полёт и маршруты' || modules.includes('swarm')) {
        objects.push(object('flag', -3, 4), object('flag', 4, 4), object('pad-h', 3, -2));
    } else {
        objects.push(object('flag', -2.5, 4));
    }
    // A map has its own geographic start. Other examples use unobstructed local coordinates at the origin.
    if (!objects.some(item => item.sceneType === 'map-kudrovo')) objects.push(object('start-position'));
    return { format: 'pioneer-scene', version: 3, objects };
}
