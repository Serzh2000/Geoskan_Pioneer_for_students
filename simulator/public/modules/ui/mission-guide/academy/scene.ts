import * as THREE from 'three';
import { createSceneObjectByType, envGroup } from '../../../environment/index.js';
import { createCityHouseMesh } from '../../../environment/obstacles/buildings/city-blocks.js';
import { disposeObject3D } from '../../../environment/obstacles/utils.js';
import type { TrainingProfile } from '../../../environment/training/layout.js';
import { OBJECT_TYPE } from '../../../shared/object-types.js';
import { APRILTAG_32, COLOR_PAD } from './evaluation/vision-color.js';
import { createPerson, placePerson, poseNow } from '../../../world/actors.js';
import { MAP_TYPE } from '../../../environment/kudrovo/plan.js';
import { ACADEMY_GPS_LESSON, ACADEMY_GPS_TARGET } from './gps-lesson.js';

export type AcademySceneEvidence = { number: number; profile: string; seed: number; sameSeedRepeats: number; differentSeeds: number; intact: boolean };
let owned: THREE.Object3D | null = null;
let parked: THREE.Object3D[] = [];
let evidence: AcademySceneEvidence | undefined;
const seedsByLesson = new Map<number, number[]>();

function disposeTerrain(root: THREE.Object3D): void {
    const textures = new Set<THREE.Texture>();
    root.traverse(node => {
        const material = (node as THREE.Mesh).material;
        for (const entry of material ? Array.isArray(material) ? material : [material] : []) {
            for (const value of Object.values(entry)) if (value instanceof THREE.Texture) textures.add(value);
        }
    });
    textures.forEach(texture => texture.dispose());
    disposeObject3D(root);
}

export function academySceneProfile(number: number): TrainingProfile | 'race-track' | 'residential' | 'geoskan-arena' {
    if (number === 61) return 'race-track';
    if (number === 103) return 'residential';
    if (number === 104) return 'geoskan-arena';
    if ([42, 58].includes(number)) return 'hills';
    if ([57, 62, 102].includes(number)) return 'forest';
    if ([59, 103].includes(number)) return 'urban';
    if ([60, 105].includes(number)) return 'industrial';
    if ([55, 63, 107, 108].includes(number)) return 'mixed';
    // Уроки 109 и далее — команды SDK и датчики без меток: ровное поле.
    return number >= 73 && number <= 108 ? 'markers' : 'field';
}

/** Люди собраны из общих геометрий (world/actors.ts, кэш деталей): их убирают со сцены, но не освобождают. */
function detachPeople(root: THREE.Object3D): void {
    root.children.filter(child => child.userData.person).forEach(child => root.remove(child));
}

export function restoreAcademyScene(): void {
    if (owned) { owned.removeFromParent(); detachPeople(owned); disposeTerrain(owned); owned = null; }
    if (envGroup) parked.forEach(object => envGroup.add(object));
    parked = [];
    evidence = undefined;
}

/** Park original objects by identity, never delete/serialize the student's work. */
export function prepareAcademyScene(number: number, seed: number): boolean {
    if (!envGroup) return false;
    const profile = academySceneProfile(number);
    const builtin = ['race-track', 'residential', 'geoskan-arena'].includes(profile);
    const terrain = createSceneObjectByType(builtin ? `preset-${profile}` : `training-${profile}`, { trainingSeed: seed });
    if (!terrain) return false;
    if (owned) { owned.removeFromParent(); detachPeople(owned); disposeTerrain(owned); owned = null; }
    const original = envGroup.children.filter(object => object.userData.type !== OBJECT_TYPE.GROUND);
    original.forEach(object => { envGroup.remove(object); parked.push(object); });
    terrain.userData.academyLesson = number;
    if (number === 42) terrain.userData.teachingRangefinderLoss = true;
    if (number === ACADEMY_GPS_LESSON) {
        terrain.userData.teachingGnssDatum = MAP_TYPE;
        const marker = new THREE.Mesh(
            new THREE.RingGeometry(.24, .36, 40),
            new THREE.MeshBasicMaterial({ color: '#fbbf24', side: THREE.DoubleSide })
        );
        marker.name = 'academy-gps-target';
        marker.position.set(ACADEMY_GPS_TARGET.x, ACADEMY_GPS_TARGET.y, .015);
        marker.raycast = () => {}; // Ground paint has no physical or rangefinder surface.
        terrain.add(marker);
    }
    terrain.userData.label = `Учебная сцена · урок ${number} · seed ${seed}`;
    if (number === 42 || number === 59) {
        // Урок 59: частный двухэтажный дом реального размера (5.4×5.2 м), а не уменьшенная многоэтажка.
        const prop = number === 42 ? createSceneObjectByType('hill', {}) : createCityHouseMesh({ variant: 2 });
        if (prop) {
            prop.position.set(number === 42 ? 6 : 0, number === 42 ? 0 : 6, 0);
            terrain.add(prop);
        }
    }
    if (number >= 73 && number <= 108 && !builtin) {
        terrain.children.filter(child => child.userData.markerDictionary).forEach(marker => { terrain.remove(marker); disposeTerrain(marker); });
        const far = [101, 102, 105].includes(number);
        const targetX = number >= 107 ? .4 + seed % 7 * .1 : .6;
        const targetY = number >= 107 ? .2 + seed % 5 * .1 : .3;
        const markers = far ? [[12, 0, 8], [13, 0, 16]] : [[10, -1, 1], [11, 1, -1], [12, targetX, targetY]];
        for (const [id, x, y] of markers) {
            const marker = createSceneObjectByType('aruco', { value: String(id), markerDictionary: 'DICT_6X6_250' });
            if (marker) { marker.position.set(x, y, .03); terrain.add(marker); }
        }
    }
    if (number >= 151 && number <= 154) addColorLessonTargets(terrain);
    envGroup.add(terrain);
    owned = terrain;
    const previous = seedsByLesson.get(number) || [];
    const seeds = [...previous, seed].slice(-16);
    seedsByLesson.set(number, seeds);
    evidence = { number, profile, seed, sameSeedRepeats: seeds.filter(value => value === seed).length, differentSeeds: new Set(seeds).size, intact: true };
    return true;
}

/** Глава 22: красная площадка (цель по цвету) и метка AprilTag 36h11 №32; координаты совпадают с evaluation/vision-color.ts. */
function addColorLessonTargets(terrain: THREE.Object3D): void {
    const pad = new THREE.Mesh(new THREE.CircleGeometry(COLOR_PAD.radius, 48), new THREE.MeshStandardMaterial({ color: 0xd8261c, roughness: .85 }));
    pad.position.set(COLOR_PAD.x, COLOR_PAD.y, .02);
    pad.name = 'Красная площадка';
    pad.userData = { label: 'Красная площадка · урок', collidable: false };
    pad.receiveShadow = true;
    terrain.add(pad);
    const tag = createSceneObjectByType('apriltag', { value: '32', markerDictionary: 'DICT_APRILTAG_36h11' });
    if (tag) { tag.position.set(APRILTAG_32.x, APRILTAG_32.y, .03); terrain.add(tag); }
}

/** Люди перед стартом для миссий «Нейросети на борту» (Мини 2): нос дрона смотрит по +Y, передняя камера видит всех троих. */
export const MINI2_PEOPLE: ReadonlyArray<readonly [x: number, y: number]> = [[-1.6, 5], [.4, 6.2], [2, 4.4]];

/** Кто из людей сцены поднял обе руки (номер в MINI2_PEOPLE): его ищет миссия с YoloPose. */
export const MINI2_HANDS_UP = 1;
/** Вертолётная площадка с надписью «ПОСАДКА» позади старта: её читает миссия с PaddleOCR нижней камерой. */
export const MINI2_TEXT_PAD: readonly [x: number, y: number] = [0, -2.5];

/** Ровное поле, трое людей перед стартом (один поднял руки) и площадка с надписью позади. Люди стоят: живого мира на поле нет. */
export function prepareMini2PeopleScene(seed: number): boolean {
    if (!prepareAcademyScene(109, seed) || !owned) return false;
    MINI2_PEOPLE.forEach(([x, y], index) => {
        const person = createPerson('civilian', seed + index);
        placePerson(person, x, y, 0, -Math.PI / 2);
        // Поза меняется плавно, по времени; init = false ставит её сразу, без перехода из «стоит».
        if (index === MINI2_HANDS_UP) { person.motion.init = false; poseNow(person, 'handsUp', 0); }
        person.root.name = `Человек ${index + 1}`;
        owned!.add(person.root);
    });
    const pad = createSceneObjectByType('heliport', {});
    if (pad) { pad.position.set(MINI2_TEXT_PAD[0], MINI2_TEXT_PAD[1], .01); owned.add(pad); }
    return true;
}

export function getAcademySceneEvidence(): AcademySceneEvidence | undefined {
    if (!evidence) return undefined;
    return { ...evidence, intact: owned?.parent === envGroup && owned.position.length() < .001 && owned.rotation.x === 0 && owned.rotation.y === 0 && owned.rotation.z === 0 && owned.scale.distanceTo(new THREE.Vector3(1, 1, 1)) < .001 };
}
