import { DEFAULT_ATMOSPHERE, sanitizeAtmosphere, type AtmosphereState } from './atmosphere-model.js';

const STORAGE_KEY = 'geoskan_atmosphere_v1';
function load() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) return sanitizeAtmosphere(JSON.parse(raw));
    } catch { /* Storage is optional in private windows and offscreen previews. */ }
    return { ...DEFAULT_ATMOSPHERE };
}

/** Shared simulation settings are available before the viewport and lights exist. */
export let atmosphereState: AtmosphereState = load();
export function replaceAtmosphere(next: AtmosphereState) { atmosphereState = next; }
export function persistAtmosphere() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(atmosphereState)); } catch { /* Storage is optional. */ }
}
