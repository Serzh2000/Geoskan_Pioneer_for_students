"""One Blender CPU worker for the city library. Run via library.mjs."""

import argparse
import json
from pathlib import Path
import sys
import traceback

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pack_city_people import build_persona, prepare_motion_library
from library_profiles import library_personas
from wardrobe import add_wardrobe, wardrobe_metadata


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archives", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("start", type=int)
    parser.add_argument("end", type=int)
    parser.add_argument("--ids", nargs="*")
    params = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    params.output.mkdir(parents=True, exist_ok=True)
    staging = params.output / f"worker-{params.start}-{params.end}"
    staging.mkdir(exist_ok=True)
    motions = prepare_motion_library(params.archives)
    profiles = library_personas()[params.start - 1:params.end]
    errors = []
    for persona in profiles:
        if params.ids is not None and persona["name"] not in params.ids:
            continue
        try:
            result = build_persona(persona, params.archives, staging, motions, add_wardrobe)
        except Exception:
            errors.append(persona["name"])
            traceback.print_exc()
            continue
        wardrobe = wardrobe_metadata(persona)
        record = {
            "id": persona["name"], "url": "./" + result.name, "sex": persona["sex"].lower(),
            "ageGroup": persona["ageGroup"], "age": persona["age"], "height": persona["height"],
            "build": persona["build"], "wardrobe": wardrobe["label"], "wardrobeStyle": wardrobe["style"],
            "wardrobeVariant": wardrobe["variant"], "season": persona["season"],
            "hair": persona["hair"], "facialHair": persona["facialHair"],
            "skinTint": list(persona["skinTint"]), "hairTint": list(persona["tint"]),
        }
        target = params.output / result.name
        result.replace(target)
        temporary = staging / (target.stem + ".json")
        temporary.write_text(json.dumps(record, ensure_ascii=True) + "\n", encoding="utf-8")
        temporary.replace(params.output / temporary.name)
        print("CITY_RESULT " + json.dumps(record, ensure_ascii=True), flush=True)
    if errors:
        raise RuntimeError("Failed city models: " + ", ".join(errors))


if __name__ == "__main__":
    main()
