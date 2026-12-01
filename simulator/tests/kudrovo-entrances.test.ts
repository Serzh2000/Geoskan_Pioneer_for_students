import { entranceLayout } from '../public/modules/environment/kudrovo/entrance-layout.js';
import { resolveHeights, type ShopFront } from '../public/modules/environment/kudrovo/plan.js';
import { extent, SpatialGrid, type Rings, type Solid } from '../public/modules/environment/kudrovo/spatial.js';

const box = (x: number, y: number, w: number, d: number): Rings => [[[x,y],[x+w,y],[x+w,y+d],[x,y+d],[x,y]]];
const fixture = (width = 3.6, depth = 8, count = 1) => {
    const [house] = resolveHeights([{ id: 'illustration', kind: 'apartments', levels: 8, height: null,
        rings: box(0,0,width,depth), residentialEntrances: count }]);
    const grid = new SpatialGrid<Solid>(12);
    grid.add(house, extent(house.rings));
    const front: Rings = [[[0,0],[width,0]]];
    return { house, grid, front };
};

test('a thin rendered plinth supports a portal, including when its facade edge is stored in reverse', () => {
    const { house, grid, front } = fixture(12,.035);
    for (const ring of [front, [[...front[0]].reverse()]]) {
        const [door] = entranceLayout(house, ring, grid, []);
        expect(door.y).toBeLessThan(0);
        expect(Math.cos(door.angle)).toBeCloseTo(1);
    }
});

test('a narrow pier in the steps or a neighbouring angled shop sign blocks the whole illustrative opening', () => {
    const { house, grid, front } = fixture();
    const shop: ShopFront = { osm:'demo', building:'adjoining', kind:'shop', point:[2.3,-2.5], angle:Math.PI/2, width:4 };
    expect(entranceLayout(house, front, grid, [])).toHaveLength(1);
    expect(entranceLayout(house, front, grid, [shop])).toHaveLength(0);
    const pier = { rings:box(2.48,-.77,.09,.13), bottom:0, top:1 };
    grid.add(pier, extent(pier.rings));
    expect(entranceLayout(house, front, grid, [])).toHaveLength(0);
});

test('several mapped-count portals remain spaced apart on an unobstructed facade', () => {
    const { house, grid, front } = fixture(55,12,8);
    const doors = entranceLayout(house, front, grid, []);
    expect(doors).toHaveLength(8);
    const xs = doors.map(d => d.x).sort((a,b) => a-b);
    expect(xs.slice(1).every((x,i) => x-xs[i] >= 5)).toBe(true);
});

test('only typed residential entrances override the geometric estimate, including on legacy maps', () => {
    const { house, grid, front } = fixture(60,12);
    house.entrances = 8;
    delete house.residentialEntrances;
    expect(entranceLayout(house, front, grid, [])).toHaveLength(3);
    house.residentialEntrances = 2;
    expect(entranceLayout(house, front, grid, [])).toHaveLength(2);
});
