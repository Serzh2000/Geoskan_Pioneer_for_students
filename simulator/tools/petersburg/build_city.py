"""Build offline Saint Petersburg tiles from a local regional OpenStreetMap PBF."""
import argparse
import gzip
import hashlib
import json
import math
import re
from collections import Counter, defaultdict
from pathlib import Path

import osmium
from PIL import Image, ImageDraw
from shapely import LineString, MultiPolygon, Point, Polygon, STRtree, box
from shapely import intersection, make_valid, polygonize, polygonize_full, prepare, set_precision, union_all
from shapely.geometry.polygon import orient

from build_plan import ATTRIBUTION, LAT, LICENSE, LON, enu, parts, points


CITY_RELATION = 337422
DISTRICTS = {
    1114193, 1114252, 1114354, 1114806, 1114809, 337424, 1114895, 363103, 1115082,
    1115366, 338636, 368287, 1114905, 367375, 1115367, 338635, 369514, 1114902,
}
SOURCE = "https://www.osmlab.ru/regions/RU-SPE.pbf"
ARCHIVED_NEVA = Path(__file__).with_name("source.osm.json.gz")
NEVA_RELATION = 2599821
PALACE_PLAN = Path(__file__).parents[2] / "public/assets/maps/petersburg/district.json"
TILE_SIZE = 1000
GRID = .01
LAYERS = ("buildings", "roads", "zones", "water", "trees")
WALKS = {"footway", "path", "steps", "cycleway", "pedestrian", "bridleway", "corridor"}
NON_ROADS = {"construction", "proposed", "platform", "bus_stop", "rest_area", "traffic_island", "services", "abandoned"}
ROAD_WIDTH = {"motorway": 10.5, "trunk": 9, "primary": 8, "secondary": 7, "tertiary": 6,
              "unclassified": 5.5, "residential": 5.5, "living_street": 5, "service": 4, "track": 3}
CHANNEL_WIDTH = {"river": 10, "canal": 4, "stream": 1.6, "drain": 1, "ditch": .8}
OPEN_TERRAIN = {"grass", "forest", "meadow", "flowerbed", "village_green", "recreation_ground",
                "orchard", "allotments"}
NATURAL_GREEN = {"wood", "scrub", "heath", "grassland", "wetland"}
LEISURE_GREEN = {"park", "garden", "pitch", "playground", "nature_reserve"}
OVERVIEW_WIDTH = 3072


def metres(value):
    """Return a stated length in metres. Approximate and compound values remain unknown."""
    value = (value or "").strip().lower().replace(",", ".")
    match = re.fullmatch(r"([+-]?\d+(?:\.\d+)?)\s*(m|metres|meters|cm|km|ft|feet)?", value)
    if match:
        return float(match[1]) * {"cm": .01, "km": 1000, "ft": .3048, "feet": .3048}.get(match[2], 1)
    feet = re.fullmatch(r"(\d+)\s*'\s*(?:(\d+(?:\.\d+)?)\s*\x22)?", value)
    return float(feet[1]) * .3048 + float(feet[2] or 0) * .0254 if feet else None


def positive(value):
    parsed = metres(value)
    return parsed if parsed is not None and parsed > 0 and math.isfinite(parsed) else None


def name_of(tags):
    return tags.get("name:ru") or tags.get("name")


def area_layer(tags):
    if tags.get("building") not in {None, "no"}:
        return "buildings", tags["building"]
    if tags.get("natural") == "water" or tags.get("waterway") in {"riverbank", "dock"} or tags.get("landuse") in {"reservoir", "basin"}:
        return "water", tags.get("water") or ("river" if tags.get("waterway") == "riverbank" else tags.get("landuse") or "water")
    if tags.get("leisure") in LEISURE_GREEN:
        return "zones", tags["leisure"]
    if tags.get("landuse") in OPEN_TERRAIN:
        return "zones", tags["landuse"]
    if tags.get("natural") in NATURAL_GREEN:
        return "zones", tags["natural"]
    if tags.get("highway") == "pedestrian" and tags.get("area") == "yes":
        return "zones", "pedestrian"
    return None


def coords(references):
    if all(node.location.valid() for node in references):
        return [enu(node.lat, node.lon) for node in references]
    return []


def area_geometry(area):
    polygons = []
    for outline in area.outer_rings():
        exterior = coords(outline)
        interiors = [coords(hole) for hole in area.inner_rings(outline)]
        if len(exterior) >= 4 and all(len(hole) >= 4 for hole in interiors):
            polygons.append(Polygon(exterior, interiors))
    if not polygons:
        return Polygon()
    result = polygons[0] if len(polygons) == 1 else MultiPolygon(polygons)
    return result if result.is_valid else make_valid(result)


class Extract(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.areas = defaultdict(dict)
        self.roadways = {}
        self.channels = {}
        self.trees = {}
        self.coast = {}
        self.incomplete_coast = []
        self.admin = {}
        self.relation_outers = {}

    def node(self, node):
        if node.tags.get("natural") == "tree":
            self.trees[node.id] = Point(enu(node.location.lat, node.location.lon))

    def relation(self, relation):
        layer = area_layer(relation.tags)
        if layer and relation.tags.get("type") == "multipolygon":
            self.relation_outers[(layer[0], relation.id)] = [
                member.ref for member in relation.members if member.type == "w" and member.role in {"outer", ""}]

    def area(self, area):
        osm_id = area.orig_id()
        tags = area.tags
        if not area.from_way() and (osm_id == CITY_RELATION or osm_id in DISTRICTS):
            self.admin[osm_id] = name_of(tags), area_geometry(area)
            return
        selection = area_layer(tags)
        if not selection:
            return
        layer, kind = selection
        geometry = area_geometry(area)
        if geometry.is_empty:
            return
        key = f"w{osm_id}" if area.from_way() else f"r{osm_id}"
        row = {"id": key, "kind": kind}
        if name := name_of(tags):
            row["name"] = name
        if layer == "buildings":
            row.update(height=positive(tags.get("height")), levels=positive(tags.get("building:levels")))
            if tags.get("access") in {"private", "no"} or tags.get("military"):
                row["access"] = "private"
            if roof := tags.get("roof:shape"):
                row["roofShape"] = roof
            for tag, key in (("roof:height", "roofHeight"), ("min_height", "minHeight")):
                if value := positive(tags.get(tag)):
                    row[key] = value
        if layer == "zones":
            row["surface"] = tags.get("surface") or ("paving_stones" if kind == "pedestrian" else "grass")
        self.areas[layer][row["id"]] = geometry, row

    def way(self, way):
        tags = way.tags
        highway = tags.get("highway")
        road = highway and highway not in NON_ROADS and tags.get("area") != "yes"
        channel = tags.get("waterway")
        coast = tags.get("natural") == "coastline"
        if not (road or coast or channel in CHANNEL_WIDTH):
            return
        line_points = coords(way.nodes)
        if len(line_points) < 2:
            if coast:
                self.incomplete_coast.append(way.id)
            return
        geometry = LineString(line_points)
        if geometry.length <= GRID:
            return
        if coast:
            self.coast[way.id] = geometry
        if channel in CHANNEL_WIDTH:
            width = positive(tags.get("width")) or CHANNEL_WIDTH[channel]
            self.channels[way.id] = geometry, min(width, 100), channel, name_of(tags)
        if not road:
            return
        foot = highway in WALKS
        lanes = positive(tags.get("lanes"))
        category = highway.removesuffix("_link")
        default_width = 2 if foot else ROAD_WIDTH.get(category, 5)
        width = positive(tags.get("width")) or (3.25 * lanes if lanes and not foot else default_width)
        bridge = tags.get("bridge", "no") != "no"
        tunnel = tags.get("tunnel", "no") != "no"
        row = {"id": f"w{way.id}", "kind": highway, "path": foot, "width": round(min(width, 50), 2),
               "bridge": bridge}
        layer = metres(tags.get("layer"))
        if layer or bridge or tunnel:
            row["layer"] = layer or (1 if bridge else -1 if tunnel else 0)
        if tunnel:
            row["tunnel"] = True
        if name := name_of(tags):
            row["name"] = name
        if surface := tags.get("surface"):
            row["surface"] = surface
        if lanes:
            row["lanes"] = lanes
        self.roadways[way.id] = geometry, row

    def remove_covered_outers(self):
        for (layer, osm_id), outer in self.relation_outers.items():
            rows = self.areas[layer]
            if f"r{osm_id}" in rows:
                for way_id in outer:
                    rows.pop(f"w{way_id}", None)


def directed_sea(city, coastlines):
    """Polygonize the boundary and coast. Directed coast edges mark land left, sea right."""
    coastlines = [line for source in coastlines if city.intersects(source)
                  for line in parts(intersection(source, city, grid_size=GRID), "LineString")]
    linework = union_all([city.boundary, *coastlines], grid_size=GRID)
    faces, _, dangles, _ = polygonize_full(list(parts(linework, "LineString")))
    faces = [p for p in parts(faces, "Polygon") if city.covers(p.representative_point())]
    tree = STRtree(faces)
    votes = defaultdict(float)
    for line in coastlines:
        segment = list(line.coords)
        for (x, y), (sx, sy) in zip(segment[:-1], segment[1:]):
            dx, dy = sx - x, sy - y
            length = math.hypot(dx, dy)
            if length <= GRID * 2:
                continue
            x, y = (x + sx) / 2, (y + sy) / 2
            normal_x, normal_y = -dy / length, dx / length
            offset = min(.16, length * .2)
            left = tree.query(Point(x + normal_x * offset, y + normal_y * offset), predicate="within")
            right = tree.query(Point(x - normal_x * offset, y - normal_y * offset), predicate="within")
            left = int(left[0]) if len(left) else None
            right = int(right[0]) if len(right) else None
            if left == right:
                continue
            if left is not None:
                votes[left] -= length
            if right is not None:
                votes[right] += length
    sea = union_all([p for i, p in enumerate(faces) if votes[i] > 0], grid_size=GRID)
    return sea, {"coastWays": len(coastlines), "unclosedMetres": round(dangles.length, 1),
                 "seaKm2": round(sea.area / 1_000_000, 3)}


def full_neva():
    """Reassemble the full OSM relation when the regional PBF omits its upstream members."""
    encoded = ARCHIVED_NEVA.read_bytes()
    data = json.loads(gzip.decompress(encoded))["elements"]
    relation = next(e for e in data if e["type"] == "relation" and e["id"] == NEVA_RELATION)
    ways = {e["id"]: e["nodes"] for e in data if e["type"] == "way"}
    nodes = {e["id"]: enu(e["lat"], e["lon"]) for e in data if e["type"] == "node"}
    lines = defaultdict(list)
    for member in relation["members"]:
        if member["type"] == "way":
            lines[member["role"] or "outer"].append(LineString([nodes[n] for n in ways[member["ref"]]]))
    outer = union_all(list(parts(polygonize(lines["outer"]), "Polygon")))
    inner = union_all(list(parts(polygonize(lines["inner"]), "Polygon")))
    neva = outer.difference(inner)
    if neva.is_empty:
        raise ValueError("The archived full Neva relation is empty")
    provenance = {"url": f"https://api.openstreetmap.org/api/0.6/relation/{NEVA_RELATION}/full.json",
                  "file": "tools/petersburg/source.osm.json.gz", "sha256": hashlib.sha256(encoded).hexdigest()}
    return neva, provenance


def polygon_rings(poly):
    poly = orient(poly, sign=1)
    return [points(poly.exterior.coords), *(points(hole.coords) for hole in poly.interiors)]


def rounded_polygons(poly):
    """Repair point contacts caused by centimetre quantization before serializing rings."""
    rings = polygon_rings(poly)
    rounded = Polygon(rings[0], rings[1:])
    if rounded.is_valid:
        return [rounded]
    return [fixed for piece in parts(make_valid(rounded), "Polygon")
            for fixed in parts(set_precision(piece, GRID), "Polygon")]


def multipolygon_rings(geometry):
    return [polygon_rings(poly) for poly in parts(geometry, "Polygon")]


CAMERA_BUILDINGS = {"apartments", "residential", "retail", "commercial", "office", "public", "supermarket", "yes"}


def add_district_points(districts, buildings, sea):
    """Use an ordinary mapped building close to the representative point of each district's land."""
    shapes = [MultiPolygon([Polygon(rings[0], rings[1:]) for rings in row["rings"]]) for row in districts]
    targets = [max(parts(shape.difference(sea), "Polygon"), key=lambda p: p.area).representative_point()
               for shape in shapes]
    tree = STRtree(shapes)
    prepare(sea)
    best = {}
    for row in buildings:
        if row["kind"] not in CAMERA_BUILDINGS or row.get("access") == "private":
            continue
        poly = Polygon(row["rings"][0], row["rings"][1:])
        if poly.area < 100:
            continue
        center = poly.representative_point()
        for raw in tree.query(center, predicate="within"):
            index = int(raw)
            score = (center.distance(targets[index]), row["id"])
            if (index not in best or score < best[index][0]) and not sea.covers(center):
                best[index] = score, center
    for i, district in enumerate(districts):
        if i not in best:
            raise ValueError(f'No ordinary building on land in {district["name"]}')
        district["point"] = points([best[i][1].coords[0]])[0]
        district["pointBuilding"] = best[i][0][1]


def osm_base_id(value):
    return value.partition("-")[0]


def palace_border(buildings):
    palace = json.loads(PALACE_PLAN.read_bytes())
    edge = Polygon(palace["extent"][0]).boundary.buffer(.015)
    cut = [row for row in palace["buildings"] if edge.intersects(Polygon(row["rings"][0], row["rings"][1:]))]
    ids = {osm_base_id(row["id"]) for row in cut}
    full = defaultdict(list)
    for row in buildings:
        if osm_base_id(row["id"]) in ids:
            full[osm_base_id(row["id"])].append(row)
    for osm_id in sorted(ids - full.keys()):
        print(f"No current footprint for palace border {osm_id}", flush=True)
    result = {key: sorted(full[key], key=lambda row: row["id"]) for key in sorted(full)}
    return result, {"file": "palace-border.json", "clippedRows": len(cut),
                    "sourceIds": len(ids), "restored": len(result)}


def tile_key(x, y):
    return math.floor(x / TILE_SIZE), math.floor(y / TILE_SIZE)


def tile_land(city):
    """The part of the administrative area covered by each grid square."""
    low = tile_key(*city.bounds[:2])
    high = tile_key(*city.bounds[2:])
    prepare(city)
    for ix in range(low[0], high[0] + 1):
        for iy in range(low[1], high[1] + 1):
            x, y = ix * TILE_SIZE, iy * TILE_SIZE
            square = box(x, y, x + TILE_SIZE, y + TILE_SIZE)
            if not city.intersects(square):
                continue
            covered = square if city.covers(square) else intersection(city, square, grid_size=GRID)
            rings = multipolygon_rings(covered)
            if rings:
                yield (ix, iy), rings


class CityTiles:
    def __init__(self, city, neighborhoods):
        self.city = city
        prepare(city)
        self.districts = neighborhoods
        self.district_tree = STRtree([p for _, _, p in neighborhoods])
        self.per_district = [Counter() for _ in neighborhoods]
        self.totals = Counter()
        self.rows = defaultdict(lambda: defaultdict(list))
        self.boxes = {}
        self.map_shapes = defaultdict(list)

    def count(self, layer, geometry):
        self.totals[layer] += 1
        point = geometry.representative_point()
        for index in self.district_tree.query(point, predicate="intersects"):
            self.per_district[int(index)][layer] += 1

    def add_building(self, geometry, row):
        polygons = sorted((fixed for poly in parts(geometry, "Polygon") for fixed in rounded_polygons(poly)),
                          key=lambda part: (-part.area, part.bounds))
        for index, poly in enumerate(polygons):
            if poly.area < 1:
                continue
            center = poly.centroid
            if not self.city.covers(center) and not self.city.covers(poly.representative_point()):
                continue
            rings = polygon_rings(poly)
            record = {**row, "rings": rings}
            if index:
                record["id"] = f'{row["id"]}-{index}'
            key = tile_key(center.x, center.y)
            self.rows[key]["buildings"].append(record)
            self.count("buildings", poly)
            if poly.interiors:
                self.count("courtyards", poly)
            if row["height"] is not None:
                self.count("heightTags", poly)
            elif row["levels"] is not None:
                self.count("levelsTags", poly)
            if poly.area >= 550:
                self.map_shapes["buildings"].append((poly, row))

    def add_tree(self, tree):
        if self.city.covers(tree):
            self.rows[tile_key(tree.x, tree.y)]["trees"].append(points([(tree.x, tree.y)])[0])
            self.count("trees", tree)

    def tile_fragments(self, feature, part_type):
        start = tile_key(*feature.bounds[:2])
        end = tile_key(*feature.bounds[2:])
        for ix in range(start[0], end[0] + 1):
            for iy in range(start[1], end[1] + 1):
                key = ix, iy
                if key not in self.boxes:
                    x, y = ix * TILE_SIZE, iy * TILE_SIZE
                    self.boxes[key] = box(x, y, x + TILE_SIZE, y + TILE_SIZE)
                clip = self.boxes[key]
                if clip.covers(feature):
                    yield key, feature
                elif clip.intersects(feature):
                    for fragment in parts(intersection(feature, clip, grid_size=GRID), part_type):
                        yield key, fragment

    def add_clipped(self, layer, geometry, row):
        if geometry.is_empty or not self.city.intersects(geometry):
            return
        geometry = geometry if self.city.covers(geometry) else intersection(geometry, self.city, grid_size=GRID)
        is_road = layer == "roads"
        part_type = "LineString" if is_road else "Polygon"
        tile_lines = defaultdict(list)
        for part in parts(geometry, part_type):
            measure = part.length if is_road else part.area
            if measure <= .5:
                continue
            self.count(layer, part)
            if not is_road or row["kind"] in OVERVIEW_ROADS:
                self.map_shapes[layer].append((part, row))
            for key, fragment in self.tile_fragments(part, part_type):
                if is_road and fragment.length > .05:
                    tile_lines[key].append(points(fragment.coords))
                elif not is_road and fragment.area > .02:
                    self.rows[key][layer].extend({**row, "rings": polygon_rings(fixed)}
                                                 for fixed in rounded_polygons(fragment) if fixed.area > .02)
        for key, lines in tile_lines.items():
            self.rows[key]["roads"].append({**row, "lines": lines})

    def district_index(self):
        return [{"id": f"r{osm_id}", "name": name, "rings": multipolygon_rings(polygon),
                 "counts": dict(count)} for (osm_id, name, polygon), count in zip(self.districts, self.per_district)]

    def write(self, directory):
        tiles = directory / "tiles"
        tiles.mkdir(parents=True, exist_ok=True)
        existing = {path.name for path in tiles.glob("*.json.gz")}
        land = dict(tile_land(self.city))
        keys = sorted(land.keys() | self.rows.keys())
        for ix, iy in keys:
            data = self.rows[ix, iy]
            roads, streets = data["roads"], {}
            for row in roads:
                if name := row.pop("name", None):
                    row["street"] = streets.setdefault(name, len(streets))
            record = {layer: data[layer] for layer in LAYERS}
            if streets:
                record["streets"] = list(streets)
            if outline := land.get((ix, iy)):
                record["land"] = outline
            name = f"{ix}_{iy}.json.gz"
            (tiles / name).write_bytes(gzip.compress(encode(record), compresslevel=6, mtime=0))
            existing.discard(name)
        for name in existing:
            if re.fullmatch(r"-?\d+_-?\d+\.json\.gz", name):
                (tiles / name).unlink()
        return keys


OVERVIEW_ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "motorway_link", "trunk_link"}


def overview(directory, tiles, bounds):
    x0, y0, x1, y1 = bounds
    scale = OVERVIEW_WIDTH / (x1 - x0)
    size = OVERVIEW_WIDTH, math.ceil((y1 - y0) * scale)
    image = Image.new("RGB", size, "#d3d8d6")
    draw = ImageDraw.Draw(image)

    def project(coords):
        return [(round((x - x0) * scale), round((y1 - y) * scale)) for x, y in coords]

    def mask_polygons(polygons, color):
        mask = Image.new("1", size)
        stencil = ImageDraw.Draw(mask)
        for poly in polygons:
            stencil.polygon(project(poly.exterior.coords), fill=1)
            for ring in poly.interiors:
                stencil.polygon(project(ring.coords), fill=0)
        image.paste(color, (0, 0, *size), mask)

    mask_polygons(parts(tiles.city, "Polygon"), "#cbd1b7")
    for shade, kinds in (("#a9bb89", None), ("#98ac78", {"forest", "wood", "scrub"})):
        mask_polygons(
            (p for p, row in tiles.map_shapes["zones"]
             if p.area * scale * scale >= .65 and (kinds is None or row["kind"] in kinds)), shade)
    mask_polygons((p for p, _ in tiles.map_shapes["water"] if p.area * scale * scale >= .4), "#8db7c6")
    for line, row in tiles.map_shapes["roads"]:
        if not row.get("tunnel") and line.length * scale > 1:
            draw.line(project(line.coords), fill="#d5c6a5" if row["kind"] in {"motorway", "trunk", "primary"} else "#bdbba9")
    for poly, _ in tiles.map_shapes["buildings"]:
        draw.polygon(project(poly.exterior.coords), fill="#8d9089")
    for _, _, district in tiles.districts:
        for line in parts(district.boundary, "LineString"):
            draw.line(project(line.coords), fill="#9fa99c")
    image.save(directory / "overview.webp", quality=90, method=6)
    return {"file": "overview.webp", "size": list(size), "northUp": True}


def encode(value):
    return (json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")


def build(source, directory, source_url=SOURCE):
    extract = Extract()
    with osmium.io.Reader(str(source)) as reader:
        header = reader.header()
        timestamp = header.get("osmosis_replication_timestamp") or header.get("timestamp")
    print(f"Reading {source.name} ({timestamp or 'unknown OSM timestamp'})", flush=True)
    extract.apply_file(str(source), locations=True)
    extract.remove_covered_outers()
    missing = {CITY_RELATION, *DISTRICTS} - extract.admin.keys()
    if missing:
        raise ValueError(f"Incomplete OSM administrative relations: {sorted(missing)}")
    city = union_all(list(parts(extract.admin[CITY_RELATION][1], "Polygon")), grid_size=GRID)
    if city.is_empty:
        raise ValueError("The Saint Petersburg administrative outline is empty")
    districts = [(osm_id, extract.admin[osm_id][0], extract.admin[osm_id][1]) for osm_id in sorted(DISTRICTS)]
    district_union = union_all([area for _, _, area in districts], grid_size=GRID)
    district_difference = city.symmetric_difference(district_union)
    sea, coast_summary = directed_sea(city, list(extract.coast.values()))
    if coast_summary["seaKm2"] < 10:
        raise ValueError("OSM coastline does not enclose the Gulf of Finland in the extract")
    print(f"18 districts, coast {coast_summary}", flush=True)
    tiles = CityTiles(city, districts)
    bounds = [math.floor(city.bounds[0]), math.floor(city.bounds[1]),
              math.ceil(city.bounds[2]), math.ceil(city.bounds[3])]
    for geometry, row in extract.areas["buildings"].values():
        tiles.add_building(geometry, row)
    for geometry, row in extract.roadways.values():
        tiles.add_clipped("roads", geometry, row)
    for geometry, row in extract.areas["zones"].values():
        tiles.add_clipped("zones", geometry, row)
    tiles.add_clipped("water", sea, {"id": "sea-coastline", "kind": "sea", "name": "Финский залив"})
    supplements = []
    if f"r{NEVA_RELATION}" not in extract.areas["water"]:
        neva, provenance = full_neva()
        tiles.add_clipped("water", neva, {"id": f"r{NEVA_RELATION}", "kind": "river", "name": "Нева"})
        supplements.append(provenance)
    for geometry, row in extract.areas["water"].values():
        tiles.add_clipped("water", geometry, row)
    mapped_water = [p for p, _ in tiles.map_shapes["water"]]
    water_tree = STRtree(mapped_water)
    for osm_id, (geometry, width, kind, name) in extract.channels.items():
        if not city.intersects(geometry):
            continue
        channel = geometry.buffer(width / 2, cap_style="flat", join_style="round")
        nearby_water = water_tree.query(channel, predicate="intersects")
        if len(nearby_water):
            channel = channel.difference(union_all([mapped_water[int(i)] for i in nearby_water]))
        row = {"id": f"w{osm_id}", "kind": kind}
        if name:
            row["name"] = name
        tiles.add_clipped("water", channel, row)
    for tree in extract.trees.values():
        tiles.add_tree(tree)
    keys = tiles.write(directory)
    with source.open("rb") as file:
        sha256 = hashlib.file_digest(file, "sha256").hexdigest()
    district_index = tiles.district_index()
    add_district_points(district_index, (row for tile in tiles.rows.values() for row in tile["buildings"]), sea)
    palace, palace_summary = palace_border(row for tile in tiles.rows.values() for row in tile["buildings"])
    index = {
        "version": 1, "snapshot": f"petersburg-osm-{sha256[:12]}", "tileSize": TILE_SIZE, "bounds": bounds,
        "datum": {"latitude": LAT, "longitude": LON}, "tiles": keys,
        "source": {"url": source_url, "timestamp": timestamp or None, "sha256": sha256, "bytes": source.stat().st_size,
                   "license": LICENSE, "attribution": "© OpenStreetMap contributors", "copyright": ATTRIBUTION,
                   "supplements": supplements},
        "boundary": multipolygon_rings(city), "boundaryId": f"r{CITY_RELATION}",
        "districts": district_index, "counts": dict(tiles.totals),
        "areaKm2": round(city.area / 1_000_000, 3), "districtMismatchKm2": round(district_difference.area / 1_000_000, 4),
        "districtLandMismatchKm2": round(district_difference.difference(sea).area / 1_000_000, 4),
        "coast": {**coast_summary, "incompleteWays": len(extract.incomplete_coast)},
        "palaceBorder": palace_summary,
        "overview": overview(directory, tiles, bounds),
    }
    (directory / "palace-border.json").write_bytes(encode(palace))
    (directory / "index.json").write_bytes(encode(index))
    print(f"{len(keys)} tiles, {dict(tiles.totals)}, source {sha256}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Local .pbf file")
    parser.add_argument("output", type=Path, help="City tile directory")
    parser.add_argument("--source-url", default=SOURCE, help="Recorded upstream URL of the local snapshot")
    args = parser.parse_args()
    build(args.source, args.output, args.source_url)


if __name__ == "__main__":
    main()
