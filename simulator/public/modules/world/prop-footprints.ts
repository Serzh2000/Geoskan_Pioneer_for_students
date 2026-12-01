import civicKit from '../../assets/models/props/civic-ru-v1.mesh.json';
import housingKit from '../../assets/models/props/housing-ru-v1.mesh.json';
import { HOUSE_SPECS } from '../environment/obstacles/buildings/city-specs.js';
import { streetKit } from '../environment/obstacles/street-ru.js';
import type { Point2 } from '../environment/training/geography.js';
import type { TrainingProp } from '../environment/training/layout.js';
import { blockEntrancePoints } from '../environment/training/town-frontage.js';

const civicModels: Partial<Record<TrainingProp['type'], keyof typeof civicKit.assets>> = {
    school: 'School', hospital: 'Hospital', station: 'Station', warehouse: 'Warehouse', barn: 'Barn',
    'fire-station': 'FireStation', 'police-station': 'PoliceStation', restaurant: 'Restaurant',
    mall: 'Mall', office: 'Office', 'gas-station': 'GasStation'
};

function boundsOf(parts: readonly { position: readonly number[] }[]) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const { position } of parts) for (let i = 0; i < position.length; i += 3) {
        x0 = Math.min(x0, position[i]); x1 = Math.max(x1, position[i]);
        y0 = Math.min(y0, position[i + 1]); y1 = Math.max(y1, position[i + 1]);
    }
    return { x0, x1, y0, y1 };
}

const civicBounds = new Map(Object.entries(civicModels).map(([type, asset]) => [type, boundsOf(civicKit.assets[asset])]));
const busShelter = boundsOf(streetKit.assets.BusStop);
const busSign = boundsOf(streetKit.assets.SignBusStop);
// The landscape asset adds this sign beside the shelter, rotated 90 degrees.
const busSignBounds = { x0: 2.3 - busSign.y1, x1: 2.3 - busSign.y0, y0: -1.15 + busSign.x0, y1: -1.15 + busSign.x1 };
const houseModels = {
    gable: ['Gable_A', 'Gable_B'], hip: ['Hip_A', 'Hip_B'], 'two-storey': ['TwoStorey_A', 'TwoStorey_B'], flat: ['Flat_A', 'Flat_B']
} as const;
const houseBounds = new Map(Object.values(houseModels).flatMap(names => names.map(name => [name, boundsOf(housingKit.assets[name])] as const)));
// Centre of the front entry panel (the door material at Z .45–2.64) in housing-ru-v1.
// The B variants mirror the entry along X.
const houseDoorX = { gable: 1.45, hip: 1.45, 'two-storey': 1.35, flat: 1.5 } as const;

function houseStyle(prop: TrainingProp) {
    return HOUSE_SPECS[Math.abs(Math.trunc(prop.variant ?? 0)) % HOUSE_SPECS.length].style;
}

export function propLocalPoint(prop: Pick<TrainingProp, 'x' | 'y' | 'rotation' | 'scale'>, x: number, y: number): Point2 {
    const angle = prop.rotation ?? 0, c = Math.cos(angle), s = Math.sin(angle);
    return { x: prop.x + (x * c - y * s) * prop.scale, y: prop.y + (x * s + y * c) * prop.scale };
}

export function civicFront(type: 'fire-station' | 'police-station' | 'school' | 'mall' | 'gas-station'): number {
    return civicBounds.get(type)!.y0;
}

export function civicEntrance(type: 'school' | 'mall' | 'gas-station'): Point2 {
    const door = civicKit.assets[civicModels[type]!].find(part => part.material === 'door');
    if (!door) return { x: 0, y: civicFront(type) };
    const front = boundsOf([door]).y0;
    let left = Infinity, right = -Infinity;
    for (let i = 0; i < door.position.length; i += 3) if (door.position[i + 1] < front + .12) {
        left = Math.min(left, door.position[i]); right = Math.max(right, door.position[i]);
    }
    return { x: (left + right) / 2, y: front };
}

export function busStopApproach(prop: TrainingProp): Point2 {
    return propLocalPoint(prop, 0, busShelter.y0 - .5 / prop.scale);
}

/** Model-space bounds, transformed to the same footprint as the rendered prop. */
export function propFootprints(prop: TrainingProp, variantSeed = 0): Point2[][] {
    const civic = civicBounds.get(prop.type);
    const house = prop.type === 'house' ? houseBounds.get(houseModels[houseStyle(prop)][variantSeed % 2]) : undefined;
    const bounds = civic ? [civic] : house ? [house] : prop.type === 'bus-stop' ? [busShelter, busSignBounds] : [];
    return bounds.map(({ x0, x1, y0, y1 }) => [
        propLocalPoint(prop, x0, y0), propLocalPoint(prop, x1, y0),
        propLocalPoint(prop, x1, y1), propLocalPoint(prop, x0, y1)
    ]);
}

export function homeApproach(prop: TrainingProp, variantSeed: number): Point2 {
    const doors = blockEntrancePoints(prop);
    // For multi-section blocks pick a real entrance, including when the midpoint falls between two sections.
    const porch = doors[Math.floor(doors.length / 2)];
    if (porch) return { x: prop.x + (porch.x - prop.x) * prop.scale, y: prop.y + (porch.y - prop.y) * prop.scale };
    if (prop.type === 'house') {
        const style = houseStyle(prop), side = variantSeed % 2;
        const { y0 } = houseBounds.get(houseModels[style][side])!;
        return propLocalPoint(prop, (side ? -1 : 1) * houseDoorX[style], y0 - .3 / prop.scale);
    }
    return propLocalPoint(prop, 0, -(prop.radius + .3) / prop.scale);
}
