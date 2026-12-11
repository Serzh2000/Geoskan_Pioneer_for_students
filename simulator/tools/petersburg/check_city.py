"""Validate the published city package from local files without a network connection."""
import argparse
import gzip
import json
import math
from collections import Counter
from pathlib import Path

from PIL import Image
from shapely import LineString, MultiPolygon, Point, Polygon, STRtree, box, prepare, union_all

from build_plan import LAT, LON, enu


ANCHORS = {
    "Дворцовая площадь": (LAT, LON, "r1114902"),
    "Кронштадт": (59.9918, 29.7756, "r1115082"),
    "Сестрорецк": (60.0922, 29.9588, "r1115366"),
    "Зеленогорск": (60.1993, 29.7003, "r1115366"),
    "Пушкин": (59.7181, 30.4148, "r338635"),
    "Колпино": (59.7483, 30.6002, "r337424"),
    "Петергоф": (59.8845, 29.9089, "r367375"),
    "Ломоносов": (59.9111, 29.7714, "r367375"),
}
GULF = {"Невская губа": (59.968, 29.92), "К северу от Котлина": (60.0165, 29.77)}
LAND = {"Котлин": (59.995, 29.7345), "Берег у Лахты": (59.9975, 30.171)}
NEVA = Point(8955.35, -7886.51)
COUNT_LAYERS = ("buildings", "roads", "zones", "water", "trees")
PALACE_PLAN = Path(__file__).parents[2] / "public/assets/maps/petersburg/district.json"


def polygon(rings):
    return Polygon(rings[0], rings[1:])


def multipolygon(rings):
    return MultiPolygon([polygon(part) for part in rings])


def palace_check(directory, index):
    source = json.loads(PALACE_PLAN.read_bytes())
    extent = polygon(source["extent"])
    edge = extent.boundary.buffer(.015)
    old_pieces = [row for row in source["buildings"] if edge.intersects(polygon(row["rings"]))]
    ids = {row["id"].partition("-")[0] for row in old_pieces}
    palace = json.loads((directory / index["palaceBorder"]["file"]).read_bytes())
    assert palace.keys() == ids
    assert len(ids) == index["palaceBorder"]["restored"]
    assert len(old_pieces) == index["palaceBorder"]["clippedRows"]
    geometries = {key: union_all([polygon(row["rings"]) for row in rows]) for key, rows in palace.items()}
    for row in old_pieces:
        original = polygon(row["rings"])
        repaired = geometries[row["id"].partition("-")[0]]
        assert original.intersection(repaired).area > original.area * .5, row["id"]
    assert all(geometry.difference(extent).area > .1 for geometry in geometries.values())
    return {row["id"]: row for rows in palace.values() for row in rows}


def verify(directory):
    index = json.loads((directory / "index.json").read_bytes())
    assert index["version"] == 1 and index["tileSize"] == 1000
    assert index["datum"] == {"latitude": LAT, "longitude": LON}
    assert index["boundaryId"] == "r337422"
    assert len(index["source"]["sha256"]) == 64 and index["source"]["timestamp"]
    palace = palace_check(directory, index)
    boundary = multipolygon(index["boundary"])
    assert boundary.is_valid and not boundary.is_empty
    assert box(*index["bounds"]).covers(boundary)
    assert len(index["districts"]) == 18
    districts = {row["id"]: (row, multipolygon(row["rings"])) for row in index["districts"]}
    assert len(districts) == 18
    for row, area in districts.values():
        assert area.is_valid and not area.is_empty, row["name"]
        assert all(row["counts"].get(layer, 0) > 0 for layer in ("buildings", "roads", "water", "zones")), row["name"]
        assert area.covers(Point(row["point"])) and row["pointBuilding"], row["name"]
    district_union = union_all([p for _, p in districts.values()])
    district_difference = boundary.symmetric_difference(district_union)
    prepare(district_difference)
    anchor_points = {name: (Point(enu(lat, lon)), district) for name, (lat, lon, district) in ANCHORS.items()}
    for name, (point, district) in anchor_points.items():
        assert districts[district][1].covers(point), name
    anchor_circles = [point.buffer(700) for point, _ in anchor_points.values()]
    anchor_tree = STRtree(anchor_circles)
    around = {name: Counter() for name in anchor_points}
    anchor_names = list(around)
    marine_points = {name: Point(enu(*coords)) for name, coords in (GULF | LAND).items()}
    for name, point in marine_points.items():
        assert boundary.covers(point), name
    navigation = {row["pointBuilding"]: (row["name"], Point(row["point"])) for row, _ in districts.values()}
    assert len(navigation) == 18
    navigation_targets = tuple(navigation.values())
    sea_contains, seen, totals, irregular = set(), set(), Counter(), Counter()
    covered_area = assigned_sea_gap = 0
    neva_found = False
    keys = [tuple(key) for key in index["tiles"]]
    assert len(keys) == len(set(keys)) and keys == sorted(keys)
    assert len(keys) == len(list((directory / "tiles").glob("*.json.gz")))
    for ix, iy in keys:
        filename = f"{ix}_{iy}.json.gz"
        data = json.loads(gzip.decompress((directory / "tiles" / filename).read_bytes()))
        x, y = ix * index["tileSize"], iy * index["tileSize"]
        region = box(x - .025, y - .025, x + index["tileSize"] + .025, y + index["tileSize"] + .025)
        prepare(region)
        assert data["land"], filename
        for rings in data["land"]:
            land = polygon(rings)
            assert land.is_valid and region.covers(land), filename
            covered_area += land.area
        for layer in COUNT_LAYERS:
            totals[layer] += len(data[layer])
        for row in data["buildings"]:
            shape = polygon(row["rings"])
            if not shape.is_valid or shape.area <= 0:
                irregular["buildings"] += 1
            assert row["id"] not in seen, row["id"]
            seen.add(row["id"])
            if original := palace.pop(row["id"], None):
                assert row == original, row["id"]
            assert region.covers(shape.centroid), (filename, row["id"])
            assert all(row[key] is None or 0 < row[key] < 1000 for key in ("height", "levels")), row["id"]
            if target := navigation.pop(row["id"], None):
                assert row.get("access") != "private" and shape.area >= 99.5
                assert shape.buffer(.015).covers(target[1]), target[0]
            totals["courtyards"] += len(row["rings"]) > 1
            totals["heightTags"] += row["height"] is not None
            totals["levelsTags"] += row["height"] is None and row["levels"] is not None
            for anchor in anchor_tree.query(shape.centroid, predicate="within"):
                around[anchor_names[int(anchor)]]["buildings"] += 1
        for row in data["roads"]:
            assert row["width"] > 0, row["id"]
            if "street" in row:
                assert data["streets"][row["street"]], row["id"]
            for coords in row["lines"]:
                shape = LineString(coords)
                assert shape.length > 0 and region.covers(shape), (filename, row["id"])
                for anchor in anchor_tree.query(shape, predicate="intersects"):
                    around[anchor_names[int(anchor)]]["roads"] += 1
        for layer in ("zones", "water"):
            for row in data[layer]:
                shape = polygon(row["rings"])
                if not shape.is_valid or shape.area <= 0:
                    irregular[layer] += 1
                assert region.covers(shape), (filename, layer, row["id"])
                if row["kind"] == "sea":
                    sea_contains.update(name for name, point in marine_points.items() if shape.covers(point))
                    if district_difference.intersects(shape):
                        assigned_sea_gap += district_difference.intersection(shape).area
                    for district, point in navigation_targets:
                        assert not shape.covers(point), district
                elif row["id"] == "r2599821" and shape.covers(NEVA):
                    neva_found = True
        for tree in data["trees"]:
            assert region.covers(Point(tree)), (filename, tree)
    assert not navigation, f"Unknown building IDs for district cameras: {navigation.keys()}"
    assert not palace, f"Unknown palace border records: {palace.keys()}"
    assert abs(covered_area - boundary.area) < 2000
    assert (district_difference.area - assigned_sea_gap) / boundary.area < .005
    assert not irregular, f"Invalid serialized polygons: {dict(irregular)}"
    assert sea_contains == set(GULF), (sea_contains, set(GULF))
    assert neva_found, "The main Neva channel must have both banks from its OSM area relation"
    assert totals["buildings"] == index["counts"]["buildings"]
    assert totals["courtyards"] == index["counts"]["courtyards"] and totals["courtyards"] > 100
    assert totals["heightTags"] == index["counts"]["heightTags"] and totals["heightTags"] > 100
    assert totals["levelsTags"] == index["counts"]["levelsTags"] and totals["levelsTags"] > 1000
    for name, counts in around.items():
        assert counts["buildings"] >= 20 and counts["roads"] >= 10, (name, counts)
    with Image.open(directory / index["overview"]["file"]) as image:
        assert image.format == "WEBP" and list(image.size) == index["overview"]["size"]
        assert image.size[1] == math.ceil(image.size[0] * (index["bounds"][3] - index["bounds"][1]) /
                                          (index["bounds"][2] - index["bounds"][0]))
    return {"snapshot": index["snapshot"], "tiles": len(keys), "districts": len(districts),
            "counts": dict(totals), "coverage": around, "validSeaProbes": sorted(sea_contains),
            "clearLandProbes": sorted(LAND), "nevaArea": True, "palaceBorder": index["palaceBorder"],
            "gzipBytes": sum(p.stat().st_size for p in (directory / "tiles").glob("*.json.gz"))}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    print(json.dumps(verify(args.directory), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
