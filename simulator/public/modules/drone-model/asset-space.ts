import { Group, type Object3D } from 'three';

const assetGroups = new WeakMap<Object3D, Group>();
const EXPORT_TO_METRES = 0.5;

/** Shared mount for the airframe and add-ons authored at two units per metre. */
export function pioneerAssetSpace(drone: Object3D): Group {
    let group = assetGroups.get(drone);
    if (!group) {
        group = new Group();
        group.name = 'pioneer_asset_space';
        group.scale.setScalar(EXPORT_TO_METRES);
        drone.add(group);
        assetGroups.set(drone, group);
    }
    return group;
}
