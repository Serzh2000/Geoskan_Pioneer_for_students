import { FPV_CUBE_MAX_HEIGHT, FPV_CUBE_MIN_HEIGHT } from './fpv-cube-geometry.js';

/** Older scenes enlarged the FPV cube by the ratio of the original model width to the nominal aircraft width. */
const LEGACY_FPV_CUBE_SCALE = 0.56854 / 0.29;

/** Preserve the world-space opening of an existing course. New exports always include the height in metres. */
export function restoreFpvCubeSize(height: number | undefined, scale: { x: number; y: number; z: number }) {
    // The original exporter omitted the adjustment. Later files could store the enlarged height (2.06–2.84 m).
    if (height !== undefined && (height < FPV_CUBE_MIN_HEIGHT * LEGACY_FPV_CUBE_SCALE || height > FPV_CUBE_MAX_HEIGHT * LEGACY_FPV_CUBE_SCALE)) {
        return { height, scale };
    }
    return {
        height: height === undefined ? FPV_CUBE_MIN_HEIGHT : height / LEGACY_FPV_CUBE_SCALE,
        scale: { x: scale.x * LEGACY_FPV_CUBE_SCALE, y: scale.y * LEGACY_FPV_CUBE_SCALE, z: scale.z * LEGACY_FPV_CUBE_SCALE }
    };
}
