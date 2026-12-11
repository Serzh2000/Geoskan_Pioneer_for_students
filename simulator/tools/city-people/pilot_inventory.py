"""Inspect actual GLBs and count missing age/sex/build combinations."""
import argparse
import hashlib
import itertools
import json
import struct
from pathlib import Path


SEX = ("female", "male")
AGES = ("child", "teen", "adult", "elder")
BUILDS = ("slim", "medium", "stocky", "athletic", "full")


def inspect(path):
    raw = path.read_bytes()
    tag, version, total, size = struct.unpack_from("<4sIII", raw)
    if (tag, version, total) != (b"glTF", 2, len(raw)):
        raise ValueError(f"Invalid GLB header: {path}")
    gltf = json.loads(raw[20:20 + size])
    triangles = sum(gltf["accessors"][prim["indices"]]["count"] // 3 for mesh in gltf["meshes"]
                    for prim in mesh["primitives"])
    return dict(triangles=triangles, bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())


def inventory(root):
    source = json.loads((root / "sources.json").read_text(encoding="utf8"))
    people, combinations = [], set()
    total = 0
    for filename, spec in sorted(source["files"].items()):
        sex = "female" if filename.startswith("UBC_Female_") else "male"
        name = Path(filename).stem
        tiers = {"hero": inspect(root / filename)}
        for tier in ("mid", "far"):
            tiers[tier] = inspect(root / "lod" / f"{name}_{tier}.glb")
        if spec["sha256"] != tiers["hero"]["sha256"]:
            raise ValueError(f"Hero does not match its source receipt: {filename}")
        if not 0 < tiers["far"]["triangles"] < tiers["mid"]["triangles"] <= 3000:
            raise ValueError(f"Invalid crowd triangle counts: {filename}")
        if tiers["hero"]["triangles"] > 13000:
            raise ValueError(f"Hero exceeds triangle budget: {filename}")
        combinations.add((sex, spec["ageGroup"], spec["build"]))
        people.append(dict(name=name, sex=sex, age=spec["age"], ageGroup=spec["ageGroup"],
                           height=spec["height"], build=spec["build"], wardrobe=spec["wardrobe"], tiers=tiers))
        total += sum(t["bytes"] for t in tiers.values())
    possible = set(itertools.product(SEX, AGES, BUILDS))
    if len(people) != 6 or not combinations <= possible:
        raise ValueError("Invalid pilot cast")
    return dict(people=people, totalBytes=total, covered=len(combinations), possible=len(possible),
                missing=sorted(possible - combinations))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("models", type=Path)
    args = parser.parse_args()
    print(json.dumps(inventory(args.models), ensure_ascii=False, indent=2))
