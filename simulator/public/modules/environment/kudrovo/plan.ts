import { extent, type Rings, type XY } from './spatial.js';
import type { FacadeStyle } from './facade-atlas.js';

export const MAP_TYPE = 'map-kudrovo';
export const START: XY = [-612, -383];
export interface Area {
    fence?:boolean;
    surface?:string;
    id: string;
    kind: string;
    rings: Rings;
    name?: string;
}
export interface Building extends Area {
    style?: string;
    parentId?: string;
    shop?: boolean;
    levels: number | null;
    height: number | null;
    entrances?: number;
    /** Confirmed staircase/home tags attached to this residential building. Other entrance tags are counted only in entrances. */
    residentialEntrances?: number;
    minHeight?: number;
    roofShape?: string;
    roofHeight?: number;
    base?: Rings;
    sections?: { part: string; rings: Rings }[];
    /** Volumes underneath raised parts, including lower overlapping OSM parts. */
    supports?: { rings: Rings; bottom: number; top: number }[];
}
export interface Road {
    street?: number;
    surface?:string;
    crossing?:boolean;
    id: string;
    kind: string;
    path: boolean;
    /** Ground-level public streets on which the snapshot permits ordinary two-way car traffic. */
    carTraffic?: boolean;
    noFootTraffic?: boolean;
    covered?: boolean;
    width: number;
    lines: Rings;
    surfaceLines?: Rings;
    lanes?: number;
    layer?: number;
    bridge?: boolean;
}
export interface ShopFront {
    osm: string; building: string; point: XY; kind: string; name?: string; angle: number; width: number;
    brand?: string; source?: string; address?: string; display?: 'plaque';
}
export interface PublicPlace {
    osm: string; name: string; kind: string; point: XY;
    category: 'retail' | 'pickup' | 'food' | 'pharmacy' | 'services' | 'sport' | 'culture' | 'park' | 'transport' | 'civic';
    origin: 'osm' | 'operator';
    venue?: string;
    brand?: 'pyaterochka' | 'wildberries' | 'ozon';
    street?: string; streetSource?: 'place' | 'building' | 'operator'; address?: string; source?: string;
}
export interface Plan {
    residentialEntranceSummary?: { total: number; tags: Record<string, number> };
    horizon?:{polygons:{kind:'building'|'wood'|'field';height:number;rings:Rings}[];roads:{line:XY[];width:number}[]};
    shops?: ShopFront[];
    places?: PublicPlace[];
    streetItems?:{point:XY;kind:'lamp'|'signal'|'stop'|'bench'|'bin'|'bike'|'bollard'}[];
    kerbs?:Rings;
    roadMarks?:{point:XY;kind:string;angle:number;width:number}[];
    facadeStyles?: FacadeStyle[];
    version: number;
    snapshot: string;
    extent: Rings;
    boundary: Rings;
    buildings: Building[];
    parts: Building[];
    roads: Road[];
    zones: Area[];
    trees: XY[];
    treeRows?:Rings;
    streets: string[];
    water: { id: string; kind: string; name?: string; rings?: Rings; lines?: Rings; width?: number }[];
}
export type HeightSource = 'height' | 'levels' | 'neighbours' | 'type';

export function resolveHeights(buildings: Building[]) {
    const listed = buildings.map((b) => {
        const bounds = extent(b.rings),
            [x0, y0, x1, y1] = bounds;
        return { ...b, bounds, x: (x0 + x1) / 2, y: (y0 + y1) / 2, area: (x1 - x0) * (y1 - y0) };
    });
    const known = listed.filter((b) => b.levels !== null);
    return listed.map((b) => {
        let source: HeightSource = 'height';
        let height = b.height;
        if (!height) {
            let floors = b.levels;
            source = 'levels';
            if (!floors) {
                const similar = known
                    .filter((o) => o.kind === b.kind && o.area >= b.area / 3 && o.area <= b.area * 3)
                    .map((o) => ({ floors: o.levels!, distance: Math.hypot(o.x - b.x, o.y - b.y) }))
                    .sort((a, c) => a.distance - c.distance);
                const nearby = similar.filter((o) => o.distance <= 250);
                const sample = (nearby.length ? nearby : similar)
                    .slice(0, 5)
                    .map((o) => o.floors)
                    .sort((a, c) => a - c);
                source = sample.length ? 'neighbours' : 'type';
                floors = sample.length
                    ? sample[Math.floor((sample.length - 1) / 2)]
                    : ['apartments', 'residential', 'dormitory'].includes(b.kind)
                      ? 9
                      : ['school', 'kindergarten', 'commercial'].includes(b.kind)
                        ? 3
                        : ['industrial', 'retail', 'church'].includes(b.kind)
                          ? 2
                          : 1;
            }
            height = 3 * floors;
        }
        return { ...b, top: height, bottom: 0, source };
    });
}
