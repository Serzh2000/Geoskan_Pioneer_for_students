import type { Approach, PaintStripe } from './junctions.js';

/*
 * Traffic lights for the ambient traffic, pure logic (no THREE). Opposing arms of the same street share a
 * phase. Crossing streets take turns, even when their axes meet at a shallow angle:
 *   green  GREEN_S  ->  yellow YELLOW_S  ->  all red ALL_RED_S  ->  the other group's green ...
 * The all-red gap lets cars that entered on yellow leave the junction before the crossing stream starts. Each junction
 * runs at its own offset, so neighbouring lights do not change in step. The cars (traffic.ts) stop at the stop line on
 * red, and on yellow when they can still brake comfortably; the lights are drawn by signal-lights.ts from `heads`.
 */

export type SignalState = 'green' | 'yellow' | 'red';

export const GREEN_S = 14;
export const YELLOW_S = 3;
export const ALL_RED_S = 2;
const SLOT_S = GREEN_S + YELLOW_S + ALL_RED_S;

/** What the signals need to know about an incoming lane (traffic.ts lanes satisfy this structurally). */
export interface SignalLane {
    laneIndex: number;
    xs: Float64Array; ys: Float64Array; n: number; length: number;
    /** Distance before the end of the lane where a waiting car stops: the stop line. */
    stopBack: number;
    width: number; roadId: string;
    approach?: Approach;
}
export interface SignalNode { x: number; y: number; degree: number; controlled: boolean; inLanes: SignalLane[] }

/** One lamp head on the approach sidewalk, facing arriving traffic. */
export interface SignalHead {
    x: number; y: number;
    /** Direction of travel of the lane (rad, +X is 0): the lamps face the opposite way. */
    heading: number;
    lane: number; group: number; node: number; roadId: string;
    /** The stop line: the lane's own line at the place where a waiting car stops, and the width of the lane. */
    stop: { x: number; y: number }; laneWidth: number; stopBack: number;
    approachId: string;
    paint: PaintStripe;
}
/** The same approach controls the pedestrian graph and carries its crossing sign. */
export function crossingSignalHead(crossing: { approachId?: string }, heads: ReadonlyArray<SignalHead>): SignalHead | undefined {
    return crossing.approachId === undefined ? undefined : heads.find(head => head.approachId === crossing.approachId);
}

export interface Signal { node: number; x: number; y: number; groups: number; offset: number; cycle: number; heads: SignalHead[] }

export interface Signals {
    signals: Signal[];
    heads: SignalHead[];
    update(dt: number): void;
    /** State for the cars on this lane, or null when the junction at its end has no signal. */
    stateOfLane(lane: number): SignalState | null;
    stateOfGroup(signal: Signal, group: number): SignalState;
    /** What the group will show `seconds` from now (the cycle is fixed, so this is exact). */
    stateAfter(signal: Signal, group: number, seconds: number): SignalState;
}

/** State of group `group` at time `t` (seconds into the cycle of `groups` slots). */
export function stateAt(t: number, group: number, groups: number): SignalState {
    const cycle = groups * SLOT_S;
    const local = (((t % cycle) + cycle) % cycle) - group * SLOT_S;
    const into = ((local % cycle) + cycle) % cycle;
    if (into < GREEN_S) return 'green';
    if (into < GREEN_S + YELLOW_S) return 'yellow';
    return 'red';
}

/** Lights for a junction whose approaches all have room for a safe stop and signal. */
export function createSignals(nodes: ReadonlyArray<SignalNode>): Signals {
    const signals: Signal[] = [];
    const heads: SignalHead[] = [];
    const laneSignal = new Map<number, { signal: Signal; group: number }>();

    nodes.forEach((node, index) => {
        if (!node.controlled || node.degree < 3 || node.inLanes.some(lane => !lane.approach?.control)) return;
        const remaining = new Set(node.inLanes);
        const phases: SignalLane[][] = [];
        for (const lane of remaining) {
            remaining.delete(lane);
            const a = lane.approach!;
            const opposite = [...remaining].find(other => other.approach!.road === a.road && other.approach!.side !== a.side);
            if (opposite) remaining.delete(opposite);
            phases.push(opposite ? [lane, opposite] : [lane]);
        }
        // Independently stored roads may meet end-to-end. Pair only nearly opposite singleton arms.
        for (let i = 0; i < phases.length; i++) {
            if (phases[i].length !== 1) continue;
            const a = phases[i][0].approach!;
            const j = phases.findIndex((p, k) => k > i && p.length === 1 && Math.cos(a.angle - p[0].approach!.angle) < -.97);
            if (j >= 0) phases[i].push(...phases.splice(j, 1)[0]);
        }
        if (phases.length < 2) return;
        const cycle = phases.length * SLOT_S;
        const signal: Signal = { node: index, x: node.x, y: node.y, groups: phases.length, offset: index * 7.3 % cycle, cycle, heads: [] };
        phases.forEach((phase, group) => phase.forEach(lane => {
            const a = lane.approach!, control = a.control!;
            const head: SignalHead = {
                ...control.pole, heading: control.heading, lane: lane.laneIndex, group, node: index, roadId: lane.roadId,
                stop: control.bumper, paint: control.stop, approachId: a.id, laneWidth: lane.width, stopBack: lane.stopBack
            };
            signal.heads.push(head); heads.push(head);
            laneSignal.set(lane.laneIndex, { signal, group });
        }));
        signals.push(signal);
    });

    let clock = 0;
    const states = new Map<Signal, SignalState[]>();
    const refresh = () => {
        for (const signal of signals) {
            const t = clock + signal.offset;
            states.set(signal, Array.from({ length: signal.groups }, (_, group) => stateAt(t, group, signal.groups)));
        }
    };
    refresh();

    return {
        signals, heads,
        update(dt) { clock += dt; refresh(); },
        stateOfLane(lane) {
            const entry = laneSignal.get(lane);
            return entry ? states.get(entry.signal)![entry.group] : null;
        },
        stateOfGroup(signal, group) { return states.get(signal)![group]; },
        stateAfter(signal, group, seconds) { return stateAt(clock + signal.offset + seconds, group, signal.groups); }
    };
}
