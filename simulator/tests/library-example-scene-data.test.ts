import { sceneForLibraryExample } from '../public/modules/app/library-example-scene-data.js';
import { parseSceneImport } from '../public/modules/ui/scene-manager/scene-file-format.js';

test('сцены для двух API камеры совпадают со словарём, размером и положением цели в программе', () => {
    const bottom = sceneForLibraryExample('aruco_examples/11_02_marker_distance.py', 'python', 'pioneer-basic');
    expect(bottom.objects.find(x => x.value === '12')).toMatchObject({ sceneType: 'aruco', markerDictionary: 'DICT_6X6_250',
        position: { x: .6, y: .3 }, rotation: { x: 0 }, scale: { x: 1 } });
    const front = sceneForLibraryExample('19_aruco_distance.py', 'python-sdk2', 'pioneer-mini2');
    const target = front.objects.find(x => x.sceneType === 'aruco')!;
    expect(target.markerDictionary).toBe('DICT_4X4_50');
    expect(target.scale.x * .84).toBeCloseTo(.10);
    expect(target.rotation.x).toBeCloseTo(Math.PI / 2);
    expect(target.position.y).toBeGreaterThan(0);
    const block = sceneForLibraryExample('11_camera/05_aruco_gate.xml', 'blocks-bricks', 'pioneer-mini2');
    expect(block.objects).toContainEqual(expect.objectContaining({ value: '12', markerDictionary: 'DICT_6X6_250' }));
});

test('объекты упражнения переживают реальный формат обмена сценами', () => {
    const train = sceneForLibraryExample('mission_examples/train_tracking_optical_flow.py', 'python', 'pioneer-basic');
    const restored = parseSceneImport(JSON.stringify(train));
    const vehicle = restored.objects.find(obj => obj.sceneType === 'train')!.vehicle!;
    expect(restored.objects[vehicle.routeIndex!]).toMatchObject({ sceneType: 'rail', closed: true });
    expect(vehicle).toMatchObject({ name: 'Поезд 1', marker: { enabled: true, dictionary: 'DICT_6X6_250' } });
    const vision = sceneForLibraryExample('rknn_03_pose_signal.py', 'python-sdk2', 'pioneer-mini2');
    expect(parseSceneImport(JSON.stringify(vision)).objects).toContainEqual(expect.objectContaining({ sceneType: 'example-person', value: 'handsUp' }));
    const gps = sceneForLibraryExample('@tutorial/gnss.lua', 'lua', 'pioneer-basic');
    expect(parseSceneImport(JSON.stringify(gps)).objects).toContainEqual(expect.objectContaining({ sceneType: 'map-kudrovo' }));
});

test('смена примера не переносит сцепленные объекты и изменения из предыдущей сцены', () => {
    const cargo = sceneForLibraryExample('07_projects/05_two_cargo_runs.json', 'blocks', 'pioneer-basic');
    expect(cargo.objects.filter(x => x.sceneType === 'cargo')).toHaveLength(2);
    cargo.objects[0].position.x = 100;
    const next = sceneForLibraryExample('07_projects/05_two_cargo_runs.json', 'blocks', 'pioneer-basic');
    expect(next.objects[0].position.x).toBe(0);
    const ordinary = sceneForLibraryExample('04_takeoff_hover_land.py', 'python-sdk2', 'pioneer-mini2');
    expect(ordinary.objects.some(x => x.sceneType === 'cargo')).toBe(false);
    expect(ordinary.objects.some(x => x.sceneType === 'start-position')).toBe(true);
});
