import ClipperLib from 'clipper-lib';
import { assignSections } from '../tools/kudrovo/sections.mjs';

function rectangle(x1, y1, x2, y2) {
    return [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]];
}

function contains(rings, x, y) {
    const point = { X: x * 1000, Y: y * 1000 };
    return rings.filter(ring => ClipperLib.Clipper.PointInPolygon(point,
        ring.map(([X, Y]) => ({ X: X * 1000, Y: Y * 1000 }))) > 0).length % 2 === 1;
}

function supported(house, x, y, z) {
    return (house.supports ?? []).some(support =>
        support.bottom <= z && support.top >= z && contains(support.rings, x, y));
}

test('lower mapped volumes survive vertically overlapping house parts', () => {
    const house = { id: 'w1', kind: 'apartments', height: 81, rings: [rectangle(0, 0, 40, 20)] };
    const parts = [
        { id: 'w2', kind: 'yes', minHeight: 12, height: 81, rings: house.rings },
        { id: 'w3', kind: 'yes', minHeight: 3, height: 12, rings: [rectangle(3, 0, 40, 20)] },
        { id: 'w4', kind: 'yes', height: 3, rings: house.rings }
    ];
    assignSections({ buildings: [house], parts, roads: [] });
    expect(house.sections.map(section => section.part)).toEqual(['w2']);
    expect(house.supports.map(({ bottom, top }) => [bottom, top])).toEqual([[0, 3], [3, 12]]);
    expect(supported(house, 10, 10, 1)).toBe(true);
    expect(supported(house, 10, 10, 8)).toBe(true);
    expect(supported(house, 1, 10, 8)).toBe(false);
});

test('inferred support leaves a mapped covered passage and a courtyard open', () => {
    const courtyard = rectangle(27, 5, 36, 15).reverse();
    const house = { id: 'w1', kind: 'apartments', height: 18, rings: [rectangle(0, 0, 40, 20), courtyard] };
    const parts = [{ id: 'w2', kind: 'yes', minHeight: 6, height: 19, rings: house.rings }];
    const roads = [{ covered: true, width: 4, lines: [[[15, -8], [15, 28]]] }];
    assignSections({ buildings: [house], parts, roads });
    expect(supported(house, 9, 10, 3)).toBe(true);
    expect(supported(house, 15, 10, 3)).toBe(false);
    expect(supported(house, 31, 10, 3)).toBe(false);
    expect(contains(house.sections[0].rings, 15, 10)).toBe(true);
    expect(contains(house.sections[0].rings, 31, 10)).toBe(false);
});

test('a raised roof part keeps its explicitly open footprint', () => {
    const house = { id: 'w1', kind: 'retail', height: 12, rings: [rectangle(0, 0, 40, 20)] };
    const parts = [{ id: 'w2', kind: 'roof', minHeight: 3, height: 4, rings: house.rings }];
    assignSections({ buildings: [house], parts });
    expect(house.sections.map(section => section.part)).toEqual(['w2']);
    expect(house.supports).toBeUndefined();
});
