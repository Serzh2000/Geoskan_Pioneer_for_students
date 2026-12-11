"""Build the city GLBs, textures and two animated crowd tiers from the verified Standard ZIPs."""
import argparse
import json
import shutil
import struct
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

from build_pilot import HERE, RECEIPT, sha256


def images_for(model):
    with model.open("rb") as stream:
        header = stream.read(20)
        meta = json.loads(stream.read(struct.unpack_from("<I", header, 12)[0]))
    return {Path(im["uri"]) for im in meta["images"]}


def install(packed, output):
    """Publish only the enumerated release files. Probe directories stay in staging."""
    items = json.loads((packed/"catalog.json").read_text(encoding="utf8"))["items"]
    tiers = json.loads((packed/"lod/manifest.json").read_text(encoding="utf8"))["files"]
    files, textures = [], set()
    for item in items:
        ident = item["id"]
        model = Path(ident + ".glb")
        textures |= images_for(packed/model)
        for name, digest in [(model, item["sha256"])] + [
            (Path("lod") / f"{ident}_{tier}.glb", tiers[ident][tier]["sha256"]) for tier in ("mid","far")
        ]:
            if sha256(packed/name) != digest:
                raise ValueError(f"Damaged model {name}")
            files.append(name)
    # Collect only content-addressed textures referenced by the previous generated catalog.
    previous = set()
    if (output/"catalog.json").is_file():
        for item in json.loads((output/"catalog.json").read_text(encoding="utf8"))["items"]:
            model = output / (item["id"]+".glb")
            if model.is_file():
                previous |= images_for(model)
    release = [*sorted(textures), *files, *(Path(f) for f in
        ("LICENSES.md","UPSTREAM-LICENSE.txt","sources.json","lod/manifest.json","catalog.json"))]
    for name in release:
        target = output/name
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.is_file() and target.stat().st_size == (packed/name).stat().st_size and sha256(target) == sha256(packed/name):
            continue
        with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as tmp:
            tmp_path = Path(tmp.name)
        try:
            shutil.copyfile(packed/name,tmp_path)
            tmp_path.replace(target)
        finally:
            tmp_path.unlink(missing_ok=True)
    for name in previous-textures:
        if name.parent == Path("textures") and name.suffix == ".webp" and all(c in "0123456789abcdef" for c in name.stem):
            (output/name).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archives", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--blender", default=shutil.which("blender") or "blender")
    parser.add_argument("--jobs", type=int, default=3, choices=range(1, 9))
    args = parser.parse_args()
    sources = json.loads(RECEIPT.read_text(encoding="utf8"))["upstream"]
    inputs = {sha256(file): file for file in args.archives.glob("*.zip")}
    for info in sources.values():
        if info["archiveSha256"] not in inputs:
            parser.error(f"Missing verified Standard archive from {info['download']}")
    with tempfile.TemporaryDirectory(prefix="city-library-") as folder:
        root = Path(folder)
        for info in sources.values():
            with zipfile.ZipFile(inputs[info["archiveSha256"]]) as archive:
                archive.extractall(root / "sources")
        jobs = ["--jobs", str(args.jobs), "--blender", args.blender]
        raw, packed = root / "raw", root / "packed"
        subprocess.run(["node", HERE / "library.mjs", "--archives", root/"sources", "--raw", raw,
                        "--out", packed, *jobs], check=True)
        subprocess.run([sys.executable, HERE / "build_city_lods.py", raw, packed/"lod", *jobs], check=True)
        install(packed, args.output)


if __name__ == "__main__":
    main()
