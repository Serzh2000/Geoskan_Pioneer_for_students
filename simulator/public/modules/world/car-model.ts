import * as THREE from 'three';
import { mergeStreetColors, streetGeometry, streetKit, streetMaterial, streetPivots } from '../environment/obstacles/street-ru.js';
import { VEHICLES, type VehicleKind } from './vehicle-kinds.js';

const ASSETS = { hatchback: 'Hatchback', sedan: 'Sedan', suv: 'Suv', van: 'Van', truck: 'Truck', bus: 'Bus' } as const;

export const BODY_PARTS = ['paint', 'glass', 'trim', 'headlight', 'taillight', 'routeDisplay'] as const;
type BodyPart = (typeof BODY_PARTS)[number];
type Wheel = { position: THREE.Vector3; orientation: THREE.Quaternion };
type VehicleParts = Record<Exclude<BodyPart, 'routeDisplay'>, THREE.BufferGeometry> & {
    routeDisplay?: THREE.BufferGeometry;
    wheel: THREE.BufferGeometry;
    wheelRadius: number;
    wheelAxis: THREE.Vector3;
    wheels: Wheel[];
    axles: readonly [number, number];
};

const cache = new Map<VehicleKind, VehicleParts>();

/** One set of buffers per kind. Identical front/rear wheels and a half-turn for the opposite side share one batch. */
export function vehicleParts(kind: VehicleKind): VehicleParts {
    const cached = cache.get(kind);
    if (cached) return cached;
    const asset = ASSETS[kind], parts = streetKit.assets[asset];
    const wheelParts = parts.filter(part => part.name.endsWith('_Wheel_FL'));
    const frontWheel = streetPivots[wheelParts[0].name];
    const wheels = [...new Set(parts.map(part => part.name))]
        .filter(name => streetPivots[name]?.axis)
        .map(name => {
            const position = new THREE.Vector3().fromArray(streetPivots[name].position);
            const orientation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), position.y < 0 ? Math.PI : 0);
            return { position, orientation };
        })
        .sort((a, b) => a.position.x - b.position.x);
    const shell = parts.filter(part => !streetPivots[part.name]);
    const byMaterial = (name: string) => shell.find(part => part.material === name);
    const display = byMaterial('route_led');
    const result: VehicleParts = {
        paint: streetGeometry(byMaterial('body')!),
        glass: streetGeometry(byMaterial('glass')!),
        trim: mergeStreetColors(shell.filter(part => ['trim', 'tyre', 'rim', 'plate', 'galvanized'].includes(part.material))),
        headlight: streetGeometry(byMaterial('lights_front')!),
        taillight: streetGeometry(byMaterial('lights_rear')!),
        routeDisplay: display && streetGeometry(display),
        wheel: mergeStreetColors(wheelParts),
        wheelRadius: frontWheel.position[2],
        wheelAxis: new THREE.Vector3().fromArray(frontWheel.axis!),
        wheels,
        axles: [wheels[0].position.x, wheels[wheels.length - 1].position.x]
    };
    cache.set(kind, result);
    return result;
}

export const VEHICLE_MATERIALS: Record<BodyPart | 'wheel', THREE.MeshStandardMaterial> = {
    paint: Object.assign(streetMaterial('body'), { color: new THREE.Color(0xffffff) }),
    glass: streetMaterial('glass'),
    trim: Object.assign(streetMaterial('trim'), { color: new THREE.Color(0xffffff), vertexColors: true }),
    headlight: streetMaterial('lights_front'),
    taillight: streetMaterial('lights_rear'),
    routeDisplay: streetMaterial('route_led'),
    wheel: Object.assign(streetMaterial('tyre'), { color: new THREE.Color(0xffffff), vertexColors: true })
};
const paints = new Map<number, THREE.MeshStandardMaterial>();

/** The fleet switches the self-lit rear lenses between running and braking colours per car. */
export const BRAKE_LIT = 0xff2a22, BRAKE_DIM = 0x8a1218;

export function createCar(color: number, kind: VehicleKind = 'hatchback'): THREE.Group {
    const parts = vehicleParts(kind), car = new THREE.Group();
    let paint = paints.get(color);
    if (!paint) {
        paint = VEHICLE_MATERIALS.paint.clone();
        paint.color.setHex(color);
        paints.set(color, paint);
    }
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D) => {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.castShadow = material !== VEHICLE_MATERIALS.glass;
        mesh.userData.sharedGeometry = true;
        parent.add(mesh);
        return mesh;
    };
    for (const name of BODY_PARTS) {
        const geometry = parts[name];
        if (geometry) add(geometry, name === 'paint' ? paint : VEHICLE_MATERIALS[name], car);
    }
    const wheels = parts.wheels.map(wheel => {
        const pivot = new THREE.Group();
        pivot.position.copy(wheel.position);
        add(parts.wheel, VEHICLE_MATERIALS.wheel, pivot).quaternion.copy(wheel.orientation);
        car.add(pivot);
        return pivot;
    });
    car.userData.collidable = false;
    car.userData.wheels = wheels;
    car.userData.wheelRadius = parts.wheelRadius;
    return car;
}

/** White car with a blue stripe and a light bar on the roof. */
export function createPoliceCar(): THREE.Group {
    const car = createCar(0xf2f4f6, 'sedan');
    const blue = new THREE.MeshStandardMaterial({ name: 'PoliceBlue', color: 0x1e4fb8, roughness: .5 });
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(4.5, VEHICLES.sedan.width + .02, .16).translate(0, 0, .7), blue);
    const barBlue = new THREE.Mesh(new THREE.BoxGeometry(.28, .5, .12).translate(-.1, -.3, 1.5), new THREE.MeshStandardMaterial({ name: 'PoliceLightBlue', color: 0x2f6bff, emissive: 0x1235a0, roughness: .4 }));
    const barRed = new THREE.Mesh(new THREE.BoxGeometry(.28, .5, .12).translate(-.1, .3, 1.5), new THREE.MeshStandardMaterial({ name: 'PoliceLightRed', color: 0xff3030, emissive: 0x7a1010, roughness: .4 }));
    car.add(stripe, barBlue, barRed);
    return car;
}
