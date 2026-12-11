"""Rebuild the six-person pilot and both crowd tiers from the three official Standard ZIPs."""
import argparse
import hashlib
import json
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

from pilot_inventory import inventory


HERE = Path(__file__).resolve().parent
RECEIPT = HERE.parents[1] / "public/assets/models/people/sources.json"


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archives", type=Path, help="Directory containing the three free Quaternius ZIP downloads")
    parser.add_argument("output", type=Path, help="Destination for the game-ready assets and reports")
    parser.add_argument("--blender", default=shutil.which("blender") or "blender")
    args = parser.parse_args()
    upstream = json.loads(RECEIPT.read_text(encoding="utf8"))["upstream"]
    archives = {sha256(path): path for path in args.archives.glob("*.zip")}
    for name, info in upstream.items():
        if info["archiveSha256"] not in archives:
            parser.error(f"Missing verified ZIP for {name}. Download the Standard edition from {info['download']}")
    output = args.output.resolve()
    # Avoid exposing a partial library in the simulator after an interrupted bake.
    with tempfile.TemporaryDirectory(prefix="quaternius-pilot-") as temp:
        inputs, baked = Path(temp) / "sources", Path(temp) / "models"
        for info in upstream.values():
            with zipfile.ZipFile(archives[info["archiveSha256"]]) as archive:
                archive.extractall(inputs)
        blender = [args.blender, "-b", "-t", "4", "--python-exit-code", "1", "-P"]
        subprocess.run(blender + [HERE.parent / "pack_city_people.py", "--", inputs, baked], check=True)
        subprocess.run(blender + [HERE / "bake_crowd_lod.py", "--", baked, baked / "lod"], check=True)
        report = inventory(baked)
        (baked / "pilot.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
        shutil.copytree(baked, output, dirs_exist_ok=True)
        print(f"{len(report['people'])} people, {report['totalBytes']:,} GLB bytes in {output}")


if __name__ == "__main__":
    main()
