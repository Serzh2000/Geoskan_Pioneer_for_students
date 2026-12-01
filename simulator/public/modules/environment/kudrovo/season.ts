import { Color, Vector4 } from 'three';
import { seasonLook, SEASONS } from '../../world/atmosphere-model.js';
import { atmosphereState } from '../../world/atmosphere-settings.js';

function tint(rgb: number, mix: number) {
    const color = new Color(rgb);
    return new Vector4(color.r, color.g, color.b, mix);
}
const palette = new Map(SEASONS.map(season => {
    const look = seasonLook(season);
    return [season, { lawn: tint(look.ground, look.groundAmount), crown: tint(look.leaf, look.leafAmount),
        conifer: tint(0xe4eaec, look.firSnow) }] as const;
}));
export function cityTint(layer: 'lawn' | 'crown' | 'conifer') {
    return { get value() { return palette.get(atmosphereState.season)![layer]; } };
}
