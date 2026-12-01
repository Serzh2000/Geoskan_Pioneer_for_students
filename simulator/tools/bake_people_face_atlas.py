"""Bake the civilian portrait atlas from CC0 CharacterCreator and MakeHuman assets.

python tools/bake_people_face_atlas.py GLB_DIRECTORY MAKEHUMAN_PACK_OR_DIRECTORY

Requires NumPy and Pillow with WebP support. Download the six GLBs listed below from
https://raw.githubusercontent.com/kblood/CharacterCreator/852e48f316b90a0937234886630e4fb4cdfd1f78/output/
and use https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip
or the two extracted old_lightskinned_*_diffuse.png files. Both sources are verified by SHA-256.

Asset licenses: CharacterCreator by Kasper Olesen, LICENSE-NOTES.md, "Generated files":
https://github.com/kblood/CharacterCreator/blob/852e48f316b90a0937234886630e4fb4cdfd1f78/LICENSE-NOTES.md
The two elder skin .mhmat files in the MakeHuman system pack individually declare CC0; they credit
Data Collection AB, Joel Palmius and Jonas Hauquier.
"""
import argparse
import base64
import hashlib
import io
import json
import struct
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter


ROOT = Path(__file__).resolve().parents[1]
SIZE = 4096
PADDING = 16
REGIONS = {
    "Skin": (16, 16, 2048, 2048),
    "SkinElderFemale": (2096, 16, 1536, 1536),
    "SkinElderMale": (16, 2096, 1536, 1536),
    "Hair_short04": (2096, 1584, 1024, 1024),
    "Hair_bob02": (3152, 1584, 928, 928),
    "Hair_ponytail01": (1584, 2640, 896, 896),
    "Eye": (2512, 2640, 896, 896),
    "Iris": (3440, 2640, 640, 640),
    "IrisGreen": (3664, 16, 416, 416),
    "IrisBlue": (3664, 464, 416, 416),
    "Eyebrow": (1584, 3568, 512, 512),
    "Eyelash": (2128, 3568, 512, 512),
    "White": (2672, 3568, 64, 64),
    "Hair_short02": (2768, 3568, 512, 512),
    "Hair_bob01": (3312, 3568, 512, 512),
}
GLBS = {
    "base_body.glb": "b5b450af89f6fbf8debf387eda8da40cd0a8c3253a2d59871c730ce7e7f46469",
    "hair_bob01.glb": "e9c2561770cf806c17fc38d484c3d74238372a5f121d67f9c263bd0d211ba93c",
    "hair_bob02.glb": "6fda507823964a160c7552a9a8c283d6770a2944f1e24795026e42ba989aec7d",
    "hair_ponytail01.glb": "944efb6fb4bc223017697d4838ba27ec95c58866f2c98eac661e32f50467ebed",
    "hair_short02.glb": "eb341c197acf3948dac1f41f7722e9dad31018149541504a13ebcc8b6aa9d5aa",
    "hair_short04.glb": "ee2b27b2a004297ed5150edb7f6dc321e22cb87a30b5b7dcea582e1cf4789598",
}
ELDER_SKINS = {
    "Female": "00c45246c145562b917371e92de44a1fe394bc5f4bd91418addf24b6adff5e9d",
    "Male": "dfb2310ed3e0ad024ea7a3ad321215e2e9e2994cca64043d9f3d07c6543ec847",
}


def checked(data, digest, name):
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"{name}: source SHA-256 differs from the pinned asset")
    return data


def read_glb(path, digest):
    raw = checked(path.read_bytes(), digest, path.name)
    length = struct.unpack_from("<I", raw, 12)[0]
    return json.loads(raw[20:20 + length]), memoryview(raw)[28 + length:]


def buffer_view(doc, binary, index):
    view = doc["bufferViews"][index]
    start = view.get("byteOffset", 0)
    return binary[start:start + view["byteLength"]]


def attribute(doc, binary, index):
    acc = doc["accessors"][index]
    types = {5123: "<u2", 5125: "<u4", 5126: "<f4"}
    dimensions = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}
    components = dimensions[acc["type"]]
    return np.frombuffer(buffer_view(doc, binary, acc["bufferView"]), dtype=types[acc["componentType"]],
                         offset=acc.get("byteOffset", 0), count=acc["count"] * components).reshape(-1, components)


def head_mask(doc, binary):
    """Keep the original UV islands for the head and neck; omit the unused body texture."""
    skin = next(i for i, mat in enumerate(doc["materials"]) if mat["name"] == "Skin")
    primitive = next(pr for mesh in doc["meshes"] for pr in mesh["primitives"] if pr["material"] == skin)
    pos = attribute(doc, binary, primitive["attributes"]["POSITION"])
    uv = attribute(doc, binary, primitive["attributes"]["TEXCOORD_0"])
    triangles = attribute(doc, binary, primitive["indices"]).reshape(-1, 3)
    # Portrait geometry starts at 1.418 m. An extra strip below the neck provides filtering room.
    triangles = triangles[pos[triangles, 1].min(axis=1) >= 1.36]
    mask = Image.new("L", (512, 512))
    draw = ImageDraw.Draw(mask)
    for triangle in np.rint(uv[triangles] * 512).astype(int):
        draw.polygon([tuple(vertex) for vertex in triangle], fill=255)
    return mask.filter(ImageFilter.MaxFilter(9)).resize((2048, 2048), Image.Resampling.NEAREST)


def read_material(doc, binary, material):
    pbr = material["pbrMetallicRoughness"]
    texture = doc["textures"][pbr["baseColorTexture"]["index"]]
    view = doc["images"][texture["source"]]["bufferView"]
    image = Image.open(io.BytesIO(buffer_view(doc, binary, view))).convert("RGBA")
    info = {"baseColorFactor": pbr.get("baseColorFactor", [1, 1, 1, 1])}
    if tint := material.get("extras", {}).get("tint"):
        info["tint"] = tint
    if material.get("alphaMode") == "MASK":
        info["alphaCutoff"] = material.get("alphaCutoff", 0.5)
    return image, info


def elder_image(source, sex, digest, mask, gain):
    name = f"old_lightskinned_{sex.lower()}_diffuse.png"
    path = f"skins/old_caucasian_{sex.lower()}/{name}"
    if source.is_dir():
        file = source / path
        data = (file if file.is_file() else source / name).read_bytes()
    else:
        with ZipFile(source) as pack:
            data = pack.read(path)
    image = Image.open(io.BytesIO(checked(data, digest, name))).convert("RGB")
    # Preserve the source's local skin coloration and wrinkles while allowing vertex skin tones.
    # Both age textures use the same MakeHuman basemesh UV as CharacterCreator's young skin.
    srgb = np.arange(256, dtype=np.float64) / 255
    linear = np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)
    channels = []
    for channel in image.split():
        mean = np.average(linear, weights=channel.histogram(mask=mask))
        value = linear / (mean * gain)
        encoded = np.where(value <= 0.0031308, value * 12.92, 1.055 * value ** (1 / 2.4) - 0.055)
        channels.append(channel.point(np.rint(encoded.clip(0, 1) * 255).astype(int).tolist()))
    return Image.merge("RGB", channels).convert("RGBA")


def eye_image(source, pigment):
    """Keep MakeHuman's radial fibres and sclera veins. Restore the catchlight of the omitted cornea."""
    rgb = np.asarray(source.convert("RGB"), dtype=np.float32)
    height, width = rgb.shape[:2]
    yy, xx = np.ogrid[:height, :width]
    luminance = rgb.mean(axis=2)
    # Pupil centroids in the two UV islands of the pinned high-poly eye material.
    # Their U axes both point right, with opposite 7-degree slopes relative to the face.
    for cx, cy, tilt in [(300.27, 717.94, -0.13), (723.40, 302.40, 0.13)]:
        dx, dy = xx - cx, yy - cy
        radius = np.hypot(dx, dy)
        fibres = np.clip(luminance / 165.0, 0, 1.55)
        iris = fibres[..., None] * np.asarray(pigment)
        # A hint of warm pigment at the inner collarette; leave the photographed pupil dark.
        around_pupil = np.exp(-((radius - 55) / 18) ** 2)
        iris += around_pupil[..., None] * np.array([9.0, 3.0, -4.0])
        limbus = 1 - .11 * np.exp(-((radius - 122) / 9) ** 2)
        iris *= limbus[..., None]
        # Keep the outer ring neutral across the glTF's separate Iris and Eye draw regions.
        edge = np.clip((radius - 98) / 22, 0, 1)[..., None]
        iris = iris * (1 - edge) + (fibres * limbus)[..., None] * np.array([83, 87, 80]) * edge
        sclera = np.clip((radius - 123) / 15, 0, 1)
        strength = np.clip((260 - radius) / 50, 0, 1) * sclera * .29
        rgb += (np.array([210, 204, 198]) - rgb) * strength[..., None]
        iris_coverage = (1 - sclera)[..., None]
        rgb = rgb * (1 - iris_coverage) + iris * iris_coverage
        # A small off-axis corneal reflection, on the same anatomical side of both pupils.
        reflection = np.hypot((dx + 24 + 31 * tilt) / 13, (dy + 31 - 24 * tilt) / 12)
        strength = np.clip((1.20 - reflection) / .66, 0, 1) ** 1.35
        rgb += (np.array([227, 225, 214]) - rgb) * strength[..., None]
    return Image.fromarray(np.rint(rgb.clip(0, 255)).astype(np.uint8)).convert("RGBA")


def groom_alpha(name, image):
    # Brow ends consist of fine semi-transparent fibres. The lower two eyelash UV strips
    # are finer than the upper lashes and otherwise alias to dark dots on small faces.
    alpha = np.asarray(image.getchannel("A"), dtype=np.float32) / 255
    if name == "Eyebrow":
        # A low-frequency envelope keeps the direction and taper of the individual
        # fibres legible when the face occupies only a few dozen pixels.
        envelope = image.getchannel("A").filter(ImageFilter.GaussianBlur(radius=image.width*.005))
        alpha = np.maximum(alpha ** .90, np.asarray(envelope, dtype=np.float32)/255*1.30).clip(0,1)
    else:
        v = (np.arange(image.height) + .5) / image.height
        scale = np.interp(v, [.48, .55], [.79, .37])
        alpha = alpha ** 1.2 * scale[:, None]
    image.putalpha(Image.fromarray(np.rint(alpha * 255).astype(np.uint8)))


def pad(image):
    # Replicate the edge pixels into the gutter for filtering near a UV island boundary.
    w, h = image.size
    xs = np.arange(-PADDING, w + PADDING).clip(0, w - 1)
    ys = np.arange(-PADDING, h + PADDING).clip(0, h - 1)
    return Image.fromarray(np.asarray(image)[ys[:, None], xs])


def atlas_preview(atlas):
    """A small, synchronous RGBA fallback so faces have pupils before the large atlas arrives."""
    side = 256
    small = atlas.resize((side,side),Image.Resampling.LANCZOS).quantize(colors=128,method=Image.Quantize.FASTOCTREE)
    colors = np.zeros((128,4),dtype=np.uint8)
    pixels = np.asarray(small).ravel()
    colors[pixels] = np.asarray(small.convert("RGBA")).reshape(-1,4)
    # Two-byte runs are cheaper for the large unused atlas gutters. The high bit denotes a literal block.
    encoded = bytearray()
    i = 0
    while i<len(pixels):
        j=i+1
        while j<len(pixels) and j<i+128 and pixels[j]==pixels[i]:
            j+=1
        if j-i>=3:
            encoded.extend((j-i-1,pixels[i]))
        else:
            while j<len(pixels) and j<i+128 and not (j+2<len(pixels) and pixels[j]==pixels[j+1]==pixels[j+2]):
                j+=1
            encoded.append(128+j-i-1)
            encoded.extend(pixels[i:j].tobytes())
        i=j
    return {"size":side, "colors":base64.b64encode(colors).decode(), "pixels":base64.b64encode(encoded).decode()}


def bake(source, skin_source, output):
    images, materials = {}, {}
    for filename, digest in GLBS.items():
        doc, binary = read_glb(source / filename, digest)
        if filename == "base_body.glb":
            mask = head_mask(doc, binary)
        for material in doc["materials"]:
            name = material["name"]
            if name in REGIONS:
                images[name], materials[name] = read_material(doc, binary, material)
    for sex, digest in ELDER_SKINS.items():
        name = f"SkinElder{sex}"
        materials[name] = materials["Skin"]
        images[name] = elder_image(skin_source, sex, digest, mask, materials[name]["tint"]["gain"])
    eye = images["Eye"]
    for name, pigment in {"Iris": (126, 96, 65), "IrisGreen": (112, 121, 93),
                          "IrisBlue": (101, 125, 141)}.items():
        images[name] = eye_image(eye, pigment)
        # Baking the iris tint keeps the corneal reflection white for all eye colours.
        materials[name] = {"baseColorFactor": [1, 1, 1, 1]}
    images["Eye"] = images["Iris"]
    for name in ("Eyebrow", "Eyelash"):
        groom_alpha(name, images[name])
    materials["White"] = {"baseColorFactor": [1, 1, 1, 1]}
    images["White"] = Image.new("RGBA", (64, 64), "white")
    neutral = Image.new("RGBA", mask.size, (206, 206, 206, 255))
    atlas = Image.new("RGBA", (SIZE, SIZE))
    for name, (x, y, w, h) in REGIONS.items():
        image = images[name]
        if name.startswith("Skin"):
            image = Image.composite(image, neutral, mask)
        atlas.paste(pad(image.resize((w, h), Image.Resampling.LANCZOS)), (x - PADDING, y - PADDING))

    output.mkdir(parents=True, exist_ok=True)
    texture = output / "people-face-atlas.webp"
    encoded = io.BytesIO()
    atlas.save(encoded, format="WEBP", lossless=True, quality=80, method=5, exact=True)
    with Image.open(encoded) as saved:
        # getbbox defaults to alpha-only for RGBA. Check each component, including invisible edge colour.
        if any(c.getbbox() for c in ImageChops.difference(atlas, saved.convert("RGBA")).split()):
            raise ValueError("atlas failed lossless RGBA verification")
    texture.write_bytes(encoded.getvalue())
    metadata = {"size": [SIZE, SIZE], "origin": "top-left", "regions": REGIONS, "materials": materials,
                "preview":atlas_preview(atlas)}
    texture.with_suffix(".json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    print(f"{texture}: {texture.stat().st_size:,} bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("glb_dir", type=Path)
    parser.add_argument("skin_source", type=Path)
    parser.add_argument("--out", type=Path, default=ROOT / "public/assets/models/props")
    args = parser.parse_args()
    bake(args.glb_dir, args.skin_source, args.out)
