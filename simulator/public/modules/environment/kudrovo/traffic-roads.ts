import { cumulativeLengths, filletPolyline, type Junction, type RoadPlan } from '../../world/roads.js';
import type { Road } from './plan.js';
import type { XY } from './spatial.js';

// Coordinates in the distributed plan are quantized to decimetres.
const nodeKey = ([x, y]: XY) => Math.round(x * 10) + ',' + Math.round(y * 10);

/** Split the visible streets at shared map nodes; neighbouring parallel roads stay separate. */
export function trafficRoads(input: readonly Road[]): RoadPlan {
    const ways: { street: Road; line: XY[] }[] = [];
    const uses = new Map<string, number>();
    for (const street of input) {
        if (!street.carTraffic || street.path || street.bridge || street.layer || street.covered || street.surfaceLines || street.width < 5.2) continue;
        for (const points of street.lines) {
            const line = points.filter(([x, y], i) => i === 0 || x !== points[i - 1][0] || y !== points[i - 1][1]);
            if (line.length < 2) continue;
            ways.push({ street, line });
            for (const point of line) {
                const key = nodeKey(point);
                uses.set(key, (uses.get(key) ?? 0) + 1);
            }
        }
    }

    const roads: RoadPlan['roads'] = [];
    const nodes = new Map<string, Junction>();
    for (const { street, line } of ways) {
        let start = 0;
        for (let end = 1; end < line.length; end++) {
            if (end !== line.length - 1 && uses.get(nodeKey(line[end])) === 1) continue;
            const section = line.slice(start, end + 1).map(([x, y]) => ({ x, y }));
            const points = filletPolyline(section, Math.min(3, street.width / 3));
            const lengths = cumulativeLengths(points), length = lengths[lengths.length - 1];
            if (length >= 2) {
                const index = roads.length, width = Math.min(11, street.width);
                roads.push({
                    id: street.id + '-' + index, index, width, points, lengths, length, closed: false,
                    hierarchy: street.kind === 'living_street' ? 'lane' : undefined
                });
                for (const endpoint of [0, 1] as const) {
                    const point = line[endpoint === 0 ? start : end], key = nodeKey(point);
                    let node = nodes.get(key);
                    if (!node) {
                        node = { x: point[0], y: point[1], arms: [], degree: 0, radius: 0 };
                        nodes.set(key, node);
                    }
                    node.arms.push({ road: index, s: endpoint === 0 ? 0 : length, end: endpoint });
                    node.degree++;
                    node.radius = Math.max(node.radius, width * .625 + .3);
                }
            }
            start = end;
        }
    }
    return { roads, junctions: [...nodes.values()].filter(node => node.degree >= 2) };
}
