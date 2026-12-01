import type { Point2 } from './geography.js';

export const LESSON_HALF_WIDTH = 14;

/** The occupied x interval must stay on one side of the lesson reserve. */
export function inLessonReserve(xMin: number, xMax: number): boolean {
    return xMin < LESSON_HALF_WIDTH && xMax > -LESSON_HALF_WIDTH;
}

export function contourInLessonReserve(points: readonly Point2[]): boolean {
    return inLessonReserve(Math.min(...points.map(p => p.x)), Math.max(...points.map(p => p.x)));
}
