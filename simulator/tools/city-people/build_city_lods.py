"""Bake both GPU crowd tiers from the uncompressed city heroes produced by library_export.py."""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import json
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

from pilot_inventory import inspect

BAKER = Path(__file__).with_name("bake_crowd_lod.py")
IDS = tuple(f"C{i:03}" for i in range(1, 121))


def bake_batch(args, names):
    with tempfile.TemporaryDirectory(prefix="city-vat-") as temp:
        subprocess.run([args.blender, "-b", "-t", "2", "--python-exit-code", "1", "-P", BAKER, "--",
                        args.raw, temp, "--city", "--ids", *names], check=True)
        entries = {}
        for name in names:
            item = {"rawSha256": hashlib.sha256((args.raw / (name + ".glb")).read_bytes()).hexdigest()}
            for tier in ("mid", "far"):
                model = Path(temp) / f"{name}_{tier}.glb"
                item[tier] = inspect(model)
                shutil.copyfile(model, args.output / model.name)
            entries[name] = item
        return entries


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("raw", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--blender", default=shutil.which("blender") or "blender")
    parser.add_argument("--jobs", type=int, default=2, choices=range(1, 9))
    parser.add_argument("--follow", action="store_true", help="Consume heroes as the hero exporter completes them")
    parser.add_argument("--incremental", action="store_true", help="Rebuild only changed inputs or damaged outputs")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    if not args.follow and any(not (args.raw / (name + ".glb")).is_file() for name in IDS):
        parser.error("Expected all 120 raw city heroes")
    entries, deadline = {}, time.monotonic() + 3600
    manifest_path = args.output / "manifest.json"
    version = subprocess.check_output([args.blender, "--version"]).splitlines()[0]
    recipe_hash = hashlib.sha256(BAKER.read_bytes() + version).hexdigest()
    if args.incremental and manifest_path.exists():
        prior = json.loads(manifest_path.read_text(encoding="utf8"))
        previous_files = prior["files"] if prior.get("bakerSha256") == recipe_hash else {}
        for name, item in previous_files.items():
            raw = args.raw / (name + ".glb")
            if name not in IDS or not raw.is_file() or hashlib.sha256(raw.read_bytes()).hexdigest() != item["rawSha256"]:
                continue
            if all((path := args.output / f"{name}_{tier}.glb").is_file() and
                   hashlib.sha256(path.read_bytes()).hexdigest() == item[tier]["sha256"] for tier in ("mid", "far")):
                entries[name] = item
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        while len(entries) != len(IDS):
            ready = [name for name in IDS if name not in entries and (args.raw / (name + ".glb")).is_file()]
            if not ready or (args.follow and len(ready) < min(6, len(IDS)-len(entries))):
                if time.monotonic() > deadline:
                    raise TimeoutError("Missing raw heroes: " + ", ".join(n for n in IDS if n not in entries))
                time.sleep(3)
                continue
            tasks = [pool.submit(bake_batch, args, ready[i:i+8]) for i in range(0, len(ready), 8)]
            for task in as_completed(tasks):
                entries.update(task.result())
                print(f"CITY_LOD {len(entries)}/{len(IDS)}", flush=True)
    manifest = {"count": len(entries), "phasesPerGait": 6, "bakerSha256":recipe_hash,
                "files": dict(sorted(entries.items()))}
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf8")


if __name__ == "__main__":
    main()
