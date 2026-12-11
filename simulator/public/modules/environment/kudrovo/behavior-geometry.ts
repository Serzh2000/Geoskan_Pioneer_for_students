import { distanceToPath, segmentCrossing, type Point2 } from '../training/geography.js';
import type { PilotRoute } from './behavior-site.js';
import type { XY } from './spatial.js';

export const EPSILON = 1e-6;
export const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value));
export const towards = (from: number, to: number, distance: number) => from + clamp(to - from, -distance, distance);

export type Motion = Point2 & { nextX: number; nextY: number; radius: number };
export type Track = ReturnType<typeof prepareTrack>;
export type Station = { s: number; offset: number };

export function prepareTrack(route: PilotRoute) {
    const points: Point2[] = [];
    for (const [x, y] of route.points) {
        const prior = points[points.length - 1];
        if (!prior || Math.hypot(x - prior.x, y - prior.y) > EPSILON) points.push({ x, y });
    }
    if (points.length < 2 || route.width <= 0) throw new Error(`Непроходимая линия ${route.id}`);
    const metres = [0], bearings: number[] = [], normals: Point2[] = [];
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i], dx = b.x - a.x, dy = b.y - a.y;
        const length = Math.hypot(dx, dy);
        metres.push(metres[i - 1] + length);
        bearings.push(Math.atan2(dy, dx));
        normals.push({ x: -dy / length, y: dx / length });
    }
    // Blend the normals across each corner so an offset is continuous through every node.
    const offsets = points.map((_, i) => {
        const a = normals[Math.max(0, i - 1)], b = normals[Math.min(i, normals.length - 1)];
        return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    });
    const length = metres[metres.length - 1];
    return { id: route.id, width: route.width, points, metres, bearings, normals, offsets, length };
}

export function segmentAt(track: Track, s: number, direction = 1) {
    let i = 0;
    while (i + 1 < track.bearings.length && track.metres[i + 1] <= s + direction * EPSILON) i++;
    return i;
}

export function trackPoint(track: Track, s: number, offset = 0, i = segmentAt(track, s)) {
    const a = track.points[i], b = track.points[i + 1], left = track.offsets[i], right = track.offsets[i + 1];
    const t = clamp((s - track.metres[i]) / (track.metres[i + 1] - track.metres[i]), 0, 1);
    return {
        x: a.x + (b.x - a.x) * t + offset * (left.x + (right.x - left.x) * t),
        y: a.y + (b.y - a.y) * t + offset * (left.y + (right.y - left.y) * t),
    };
}

/** Limit each swept segment to a single convex piece of the pavement. */
export function advanceStation(track: Track, from: number, to: number, distance: number) {
    const direction = Math.sign(to - from);
    if (!direction) return from;
    const segment = segmentAt(track, from, direction);
    const joint = track.metres[segment + (direction > 0 ? 1 : 0)];
    return towards(from, to, Math.min(Math.abs(joint - from), distance));
}

export function nearestStation(track: Track, [x, y]: XY) {
    let best = { s: 0, distance: Infinity, side: 0 };
    for (let i = 0; i < track.bearings.length; i++) {
        const a = track.points[i], b = track.points[i + 1], dx = b.x - a.x, dy = b.y - a.y;
        const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy), 0, 1);
        const ex = x - (a.x + t * dx), ey = y - (a.y + t * dy), distance = Math.hypot(ex, ey);
        if (distance < best.distance) best = {
            s: track.metres[i] + t * (track.metres[i + 1] - track.metres[i]), distance,
            side: ex * track.normals[i].x + ey * track.normals[i].y,
        };
    }
    return best;
}

export function findCrossingConflict(lane: Track, crossing: Track, radius: number) {
    const hit = lane.points.slice(1).some((b, i) => crossing.points.slice(1).some((d, j) =>
        segmentCrossing(lane.points[i], b, crossing.points[j], d))) ||
        lane.points.some(point => distanceToPath(point, crossing.points) < EPSILON) ||
        crossing.points.some(point => distanceToPath(point, lane.points) < EPSILON);
    if (!hit) throw new Error('Полоса машин не пересекает учебный переход');
    let stop = Infinity, clear = 0;
    const samples = Math.ceil(lane.length / .15);
    for (let i = 0; i <= samples; i++) {
        const s = i / samples * lane.length;
        if (distanceToPath(trackPoint(lane, s), crossing.points) > radius + crossing.width / 2 + .35) continue;
        stop = Math.min(stop, s - .65);
        clear = Math.max(clear, s + .65);
    }
    if (stop < 2 || clear > lane.length - 2) throw new Error('Полоса машин обрезана рядом с переходом');
    return { stop, clear };
}

/** Minimum squared separation of two discs moving linearly over the same tick. */
export function sweepDistanceSquared(a: Point2, end: Point2, b: Motion) {
    const x = a.x - b.x, y = a.y - b.y;
    const dx = end.x - a.x - (b.nextX - b.x), dy = end.y - a.y - (b.nextY - b.y);
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared > EPSILON ** 2 ? clamp(-(x * dx + y * dy) / lengthSquared, 0, 1) : 0;
    return (x + dx * t) ** 2 + (y + dy * t) ** 2;
}

export function overlapsSweep(a: Point2 & { radius: number }, end: Point2, b: Motion) {
    const gap = a.radius + b.radius + .025;
    return Math.abs(a.x - b.x) < gap + .5 && Math.abs(a.y - b.y) < gap + .5 && sweepDistanceSquared(a, end, b) < gap * gap;
}
