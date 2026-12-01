import * as THREE from 'three';
import { BUILDING_SCALE, type BuildingWindowIncident, type BuildingWindowSlot } from './shared.js';
import { createIncidentAsset, type IncidentAsset } from '../mission-assets.js';

const INCIDENT_ASSET: Record<BuildingWindowIncident['kind'], IncidentAsset> = {
    smoke: 'Smoke', fire: 'Fire', thief: 'Thief'
};

/** Authored at window centre, facing +Y. Both facades keep Z upright. */
export function addIncidentEffect(group: THREE.Group, slot: BuildingWindowSlot, incident: BuildingWindowIncident) {
    const effect = createIncidentAsset(INCIDENT_ASSET[incident.kind]);
    effect.name = `incident-${incident.kind}-${incident.floor}-${incident.face}-${incident.window}`;
    effect.userData = { keepSeparate: true, isIncidentEffect: true, incident: { ...incident } };
    effect.position.copy(slot.position);
    effect.scale.setScalar(BUILDING_SCALE);   // эффект нарисован под окно прежнего размера
    effect.rotation.z = slot.outward < 0 ? Math.PI : 0;
    if (incident.kind === 'fire') {
        const smoke = createIncidentAsset('Smoke');
        smoke.position.set(0, .05, .35);
        smoke.scale.setScalar(.65);
        effect.add(smoke);
        const glow = new THREE.PointLight(0xff7a18, 1.5, 2.5 * BUILDING_SCALE, 2);   // дальность света не масштабируется родителем
        glow.position.set(0, .3, .15);
        effect.add(glow);
    }
    group.add(effect);
}