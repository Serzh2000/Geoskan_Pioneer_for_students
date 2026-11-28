import * as THREE from 'three';
import { createApartmentBuildingMesh } from '../buildings.js';
import { createArenaControlStationMesh, createArenaHeliportMesh, createCargoMesh, createChargeStationMesh, createForestPatchMesh } from '../arena.js';
import { createAprilTagMarkerMesh, createArucoMarkerMesh } from '../markers.js';
import { createRoadMesh, createRailwayMesh } from '../linear.js';
import { createParkPatch, createTreeMesh } from '../nature.js';
import { applyShadows, setCommonMeta } from '../utils.js';

/*
 * Спальный район в реальном масштабе: этаж 3 м, дом 20×15 м (см. BUILDING_SCALE). Деревья арены нарисованы по 2 м,
 * поэтому во дворе их растят ×4 (около 8 м), как настоящие. Дома стоят по краям, посередине свободный двор и проезд.
 */
const TREE_SCALE = 4;
export const RESIDENTIAL_HOUSES = [
    { x: -22, y: -17, floors: 5, color: 0xd8c29b, id: '101', incident: '3:front:2=smoke' },
    { x: 22, y: -17, floors: 6, color: 0xb4664b, id: '102', incident: '5:back:1=fire' },
    { x: -22, y: 17, floors: 6, color: 0xa8c2d4, id: '103', incident: '2:front:3=thief' },
    { x: 22, y: 17, floors: 5, color: 0xece8e1, id: '104', incident: '' }
];

export function createResidentialPreset() {
    const group = setCommonMeta(new THREE.Group(), 'Пресет: спальный район', {
        collidableRadius: 47, presetName: 'residential'
    });
    const place = (object: THREE.Object3D, x: number, y: number, z = 0) => {
        object.position.set(x, y, z); group.add(object); return object;
    };
    const avenue = createRoadMesh({ points: [{x:-46,y:0,z:0},{x:46,y:0,z:0}], roadWidth: 7 });
    avenue.userData.label = 'Главная улица';
    group.add(avenue);
    const accessRoad = createRoadMesh({ points: [{x:0,y:-36,z:0},{x:0,y:0,z:0}], roadWidth: 5 });
    accessRoad.userData.label = 'Служебный проезд';
    group.add(accessRoad);
    const railway = createRailwayMesh({ points: [{x:-46,y:40,z:0},{x:46,y:40,z:0}] });
    railway.userData.label = 'Северные пути';
    group.add(railway);
    for (const [index, { x, y, floors, color, id, incident }] of RESIDENTIAL_HOUSES.entries()) {
        const block = place(createApartmentBuildingMesh({
            floors,
            value: incident,
            building: {
                bodyColor: color,
                roofMarker: { enabled: true, kind: 'ArUco', id, size: 2.5 }
            }
        }), x, y);
        block.rotation.z = y > 0 ? Math.PI : 0;
        block.userData.label = `Дом ${index + 1}`;
    }
    const park = place(createParkPatch(14, 12), 0, 20);
    park.userData.label = 'Центральный парк';
    for (const [x, y, scale] of [[-4,18,1],[4,18,.9],[-4,23,1.1],[4,23,1]]) {
        place(createTreeMesh(scale * TREE_SCALE), x, y, 0.07);
    }
    const forestWest = place(createForestPatchMesh(), -40, 22); forestWest.scale.setScalar(3.5);
    const forestEast = place(createForestPatchMesh(), 40, 22); forestEast.scale.setScalar(3.5);
    const loadingPad = place(createArenaHeliportMesh(), -5, -13, 0.025);
    loadingPad.userData.label = 'Площадка погрузки';
    const deliveryPad = place(createArenaHeliportMesh(), 5, -13, 0.025);
    deliveryPad.userData.label = 'Площадка доставки';
    const cargo = place(createCargoMesh(), -5, -11, 0);
    cargo.userData.label = 'Груз для доставки';
    place(createChargeStationMesh(), 9, -20, 0.025);
    place(createArenaControlStationMesh(), 9, -26);
    const aruco = place(createArucoMarkerMesh('7'), -22, -4.5, 0.02);
    aruco.userData.label = 'Метка двора 7';
    const aprilTag = place(createAprilTagMarkerMesh('18'), 22, 4.5, 0.02);
    aprilTag.userData.label = 'Метка двора 18';
    applyShadows(group);
    return group;
}
