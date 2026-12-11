import fs from 'node:fs';
import Clipper from 'clipper-lib';

test('packaged roofs meet at partition boundaries, including r7255245 and r12506809', () => {
    const { buildings } = JSON.parse(fs.readFileSync('public/assets/maps/kudrovo/kudrovo-plan.json', 'utf8'));
    const scale = 1000;
    const paths = rings => rings.map(ring => ring.slice(0, -1).map(([x, y]) => ({
        X: Math.round(x * scale), Y: Math.round(y * scale)
    })));
    const partitioned = buildings.filter(building => building.sections?.length);
    expect(partitioned.map(({ id }) => id)).toEqual(expect.arrayContaining(['r7255245', 'r12506809']));
    const gaps = [];
    for (const building of partitioned) {
        const clipper = new Clipper.Clipper();
        const missing = [];
        clipper.AddPaths(paths(building.rings), Clipper.PolyType.ptSubject, true);
        clipper.AddPaths(paths([...building.base, ...building.sections.flatMap(section => section.rings)]), Clipper.PolyType.ptClip, true);
        clipper.Execute(Clipper.ClipType.ctDifference, missing, Clipper.PolyFillType.pftEvenOdd, Clipper.PolyFillType.pftNonZero);
        const area = Math.abs(missing.reduce((sum, ring) => sum + Clipper.Clipper.Area(ring), 0)) / scale ** 2;
        if (area > 0.1) gaps.push({ id: building.id, area });
    }
    expect(gaps).toEqual([]);
});
