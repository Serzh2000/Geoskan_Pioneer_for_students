"""Build the Palace Square plan from a frozen OSM API 0.6 JSON extract."""
import argparse
import gzip
import json
import math
import re
from pathlib import Path

from shapely import LineString, Point, Polygon, box, make_valid
from shapely.geometry.polygon import orient
from shapely.ops import polygonize, unary_union

LAT, LON = 59.9395, 30.3145
ATTRIBUTION = "https://www.openstreetmap.org/copyright"
LICENSE = "https://opendatacommons.org/licenses/odbl/1-0/"
A, E2 = 6378137.0, 6.6943799901413165e-3


def ecef(lat, lon):
    lat, lon = map(math.radians, (lat, lon))
    radius = A / math.sqrt(1 - E2 * math.sin(lat) ** 2)
    return (radius * math.cos(lat) * math.cos(lon),
            radius * math.cos(lat) * math.sin(lon), radius * (1 - E2) * math.sin(lat))


ORIGIN = ecef(LAT, LON)
PHI, LAMBDA = map(math.radians, (LAT, LON))


def enu(lat, lon):
    x, y, z = (value - ref for value, ref in zip(ecef(lat, lon), ORIGIN))
    east = -math.sin(LAMBDA) * x + math.cos(LAMBDA) * y
    north = -math.sin(PHI) * (math.cos(LAMBDA) * x + math.sin(LAMBDA) * y) + math.cos(PHI) * z
    return east, north


def kind(tags):
    if tags.get("building") not in {None, "no"}:
        return "buildings"
    if tags.get("natural") == "water" or tags.get("waterway") == "riverbank":
        return "water"
    if (tags.get("leisure") in {"garden", "park", "pitch", "playground"} or
            tags.get("landuse") in {"grass", "forest", "village_green", "flowerbed"} or
            tags.get("natural") in {"wood", "scrub"} or tags.get("highway") == "pedestrian"):
        return "zones"
    return None


def number(value, default):
    match = re.fullmatch(r"([0-9]+(?:\.[0-9]+)?)\s*(?:m)?", value or "")
    return float(match[1]) if match else default


def points(coords):
    return [[round(x, 2), round(y, 2)] for x, y in coords]


def parts(geom, typ):
    if geom.is_empty:
        return
    if geom.geom_type == typ:
        yield geom
    elif hasattr(geom, "geoms"):
        for part in geom.geoms:
            yield from parts(part, typ)


def rings(poly):
    return [points(poly.exterior.coords), *(points(hole.coords) for hole in poly.interiors)]


def build(source):
    bounds = source["bounds"]
    west, south = enu(bounds["minlat"], bounds["minlon"])
    east, north = enu(bounds["maxlat"], bounds["maxlon"])
    clip = box(west, south, east, north)
    elements = source["elements"]
    nodes = {e["id"]: enu(e["lat"], e["lon"]) for e in elements if e["type"] == "node"}
    ways = {e["id"]: e for e in elements if e["type"] == "way"}
    outer_used = set()
    plan = dict(version=1, snapshot="petersburg-palace-osm-1", extent=rings(clip), boundary=rings(clip),
                buildings=[], parts=[], roads=[], streets=[], zones=[], trees=[], water=[])

    def line(way_id):
        refs = ways.get(way_id, {}).get("nodes", [])
        if len(refs) >= 2 and all(ref in nodes for ref in refs):
            return LineString([nodes[ref] for ref in refs])
        return None

    def add_polygons(layer, source_id, geometry, tags):
        name = tags.get("name:ru") or tags.get("name")
        clipped = make_valid(geometry).intersection(clip)
        for index, poly in enumerate(parts(clipped, "Polygon")):
            if poly.area < 0.5:
                continue
            if layer == "buildings":
                # The shell renderer identifies solids by CCW outlines and courtyards by CW holes.
                poly = orient(poly, sign=1.0)
            row = dict(id=source_id if index == 0 else f"{source_id}-{index}", rings=rings(poly))
            if name:
                row["name"] = name
            if layer == "buildings":
                levels = number(tags.get("building:levels"), None)
                category = tags["building"]
                row.update(kind=category, height=number(tags.get("height"), None), levels=levels)
                if tags.get("roof:shape"):
                    row["roofShape"] = tags["roof:shape"]
                for tag, key in (("roof:height", "roofHeight"), ("min_height", "minHeight")):
                    if (value := number(tags.get(tag), None)) is not None:
                        row[key] = value
            elif layer == "zones":
                row.update(kind=tags.get("leisure") or tags.get("landuse") or tags.get("natural") or "pedestrian",
                           surface=tags.get("surface", "grass" if tags.get("highway") != "pedestrian" else "paving_stones"))
            else:
                row["kind"] = tags.get("water", "river" if "waterway" in tags else "water")
            plan[layer].append(row)

    for e in elements:
        tags = e.get("tags", {})
        if e["type"] != "relation" or tags.get("type") != "multipolygon" or not (layer := kind(tags)):
            continue
        outer, inner = [], []
        valid_outer = []
        for member in e["members"]:
            if member["type"] != "way" or member["role"] not in {"outer", "inner", ""}:
                continue
            geom = line(member["ref"])
            if geom is None:
                continue
            if member["role"] == "inner":
                inner.append(geom)
            else:
                outer.append(geom)
                valid_outer.append(member["ref"])
        outer_polys = list(polygonize(outer))
        if not outer_polys:
            continue
        geometry = unary_union(outer_polys)
        if inner:
            geometry = geometry.difference(unary_union(list(polygonize(inner))))
        add_polygons(layer, f'r{e["id"]}', geometry, tags)
        outer_used.update((layer, ref) for ref in valid_outer)

    street_indices = {}
    for way_id, e in ways.items():
        tags = e.get("tags", {})
        layer = kind(tags)
        highway = tags.get("highway")
        geom = line(way_id) if layer or highway else None
        if geom is None:
            continue
        if layer and geom.is_ring and (layer, way_id) not in outer_used:
            add_polygons(layer, f"w{way_id}", Polygon(geom), tags)
        if not highway or tags.get("area") == "yes" or highway in {"construction", "proposed", "platform", "bus_stop"}:
            continue
        lines = [points(part.coords) for part in parts(geom.intersection(clip), "LineString") if part.length > 0.5]
        if not lines:
            continue
        name = tags.get("name:ru") or tags.get("name")
        street = None
        if name:
            street = street_indices.setdefault(name, len(street_indices))
        foot = highway in {"path", "footway", "pedestrian", "cycleway", "steps", "bridleway"}
        width = number(tags.get("width"), 2 if foot else
                       3.25 * number(tags.get("lanes"), 3 if highway in {"primary", "secondary"} else 2))
        bridge = tags.get("bridge", "no") != "no"
        row = dict(id=f"w{way_id}", lines=lines, kind=highway, path=foot, width=width, bridge=bridge)
        if tags.get("surface"):
            row["surface"] = tags["surface"]
        if (lanes := number(tags.get("lanes"), None)) is not None:
            row["lanes"] = lanes
        if street is not None:
            row["street"] = street
        if bridge:
            row["layer"] = max(1, number(tags.get("layer"), 1))
        plan["roads"].append(row)
    plan["streets"] = list(street_indices)
    for e in elements:
        if e["type"] == "node" and e.get("tags", {}).get("natural") == "tree":
            coordinate = nodes[e["id"]]
            if clip.covers(Point(coordinate)):
                plan["trees"].extend(points([coordinate]))
    return plan


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("plan", type=Path)
    parser.add_argument("--supplement", type=Path, nargs="*", default=[], help="Full relation extracts")
    parser.add_argument("--freeze", type=Path, help="Save a deterministic gzip snapshot without editor metadata")
    args = parser.parse_args()
    data = args.source.read_bytes()
    source = json.loads(gzip.decompress(data) if data.startswith(b"\x1f\x8b") else data)
    if args.supplement:
        elements = {(e["type"], e["id"]): e for e in source["elements"]}
        for path in args.supplement:
            for e in json.loads(path.read_bytes())["elements"]:
                elements.setdefault((e["type"], e["id"]), e)
        source["elements"] = list(elements.values())
    encode = lambda data: (json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n").encode()
    if args.freeze:
        allowed = {"type", "id", "lat", "lon", "nodes", "members", "tags"}
        sanitized = dict(bounds=source["bounds"], attribution=ATTRIBUTION, license=LICENSE,
                         elements=[{k: v for k, v in e.items() if k in allowed} for e in source["elements"]])
        args.freeze.write_bytes(gzip.compress(encode(sanitized), mtime=0))
    args.plan.write_bytes(encode(build(source)))


if __name__ == "__main__":
    main()
