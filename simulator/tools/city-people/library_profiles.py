"""Deterministic appearance and age profiles for the 120-character city library."""

from hashlib import sha256

from figures import Figure


AGE_GROUPS = ("child", "teen", "adult", "elder")
BUILDS = ("slim", "medium", "full", "athletic", "stocky")
BODY = {
    "slim": (-.12, -.13, -.149, -.13, -.12, -.27),
    "medium": (-.02, .035, -.05, .035, -.02, -.25),
    "full": (.030, .28, .095, .24, .13, -.16),
    "athletic": (.13, -.065, -.035, .075, .10, -.24),
    "stocky": (.11, .15, .041, .16, .10, -.19),
}
CLOTHES = {
    "child": ("school", "casual", "rain", "puffer", "sports"),
    "teen": ("casual", "school", "sports", "jacket", "rain", "puffer"),
    "adult": ("casual", "jacket", "coat", "sports", "work", "puffer", "rain", "business",
              "courier", "construction", "security"),
    "elder": ("coat", "casual", "jacket", "puffer", "rain", "business"),
}
CLIMATE = {
    "casual": "summer", "jacket": "shoulder", "coat": "winter", "sports": "summer",
    "school": "shoulder", "work": "summer", "puffer": "winter", "rain": "shoulder",
    "business": "shoulder", "courier": "shoulder", "construction": "summer", "security": "shoulder",
}
LEGACY_WARDROBE = {
    "casual": 0, "jacket": 1, "coat": 2, "sports": 3, "school": 4, "work": 5,
    "puffer": 2, "rain": 2, "business": 1, "courier": 1, "construction": 5, "security": 5,
}
HAIR = {
    "Female": ("Hair_Long", "Hair_Buns", "Hair_BuzzedFemale"),
    "Male": ("Hair_SimpleParted", "Hair_Buzzed"),
}
NATURAL_HAIR = (
    (.040, .023, .017), (.083, .044, .028), (.135, .065, .031), (.22, .112, .058),
    (.39, .26, .137), (.48, .33, .19), (.25, .113, .055), (.13, .084, .062),
)
GREY_HAIR = (
    (.21, .18, .16), (.355, .33, .295), (.50, .47, .42), (.65, .63, .60),
    (.79, .77, .72), (.34, .30, .25), (.57, .55, .52), (.10, .065, .043),
)
SKIN = (
    (1.00, 1.00, 1.00), (1.00, .97, .94), (.97, .94, .92), (.94, .89, .85),
    (.91, .85, .79), (.86, .80, .74), (.81, .73, .66), (.77, .69, .61),
    (.73, .64, .56), (.69, .60, .52), (.64, .55, .48), (.59, .50, .43),
)


def shape_key(seed, slot):
    return seed[slot] / 255 - .5


def adult_age_and_height(sex, group, seed, build):
    low_age, ages = {"child": (7, 5), "teen": (13, 5), "adult": (20, 42), "elder": (65, 17)}[group]
    age = low_age + seed[0] % ages
    male = sex == "Male"
    if group == "child":
        base = 1.22 + .048 * (age - 7) + .025 * male
        spread = .12
    elif group == "teen":
        base = (1.61 + .038 * (age - 13) if male else 1.55 + .017 * (age - 13))
        spread = .14
    elif group == "adult":
        base = 1.762 if male else 1.645
        spread = .23
    else:
        base = (1.735 if male else 1.602) - .003 * (age - 65)
        spread = .18
    stature = -.038 if build == "stocky" else .018 if build == "athletic" else 0
    if group in {"child", "teen"}:
        stature *= .35
    return age, round(base + spread * shape_key(seed, 1) + stature, 2)


def make_figure(build, group, sex, seed):
    *size, seat_depth = BODY[build]
    attenuation = .58 if group == "child" else .81 if group == "teen" else .91 if group == "elder" else 1
    bulk = [v * attenuation + .034 * shape_key(seed, 10 + i) for i, v in enumerate(size)]
    bulk[2] -= {"child": .063, "teen": .029, "adult": 0, "elder": .018}[group]
    if sex == "Male":
        bulk[2] -= .015
    seat_depth -= {"child": .075, "teen": .035, "adult": 0, "elder": .012}[group]
    nose = .035 * shape_key(seed, 15)
    cheek = .26 * shape_key(seed, 16)
    jaw = .27 * shape_key(seed, 17)
    brow = .013 * shape_key(seed, 18)
    return Figure(*bulk, nose, cheek, jaw, brow, seat_depth=seat_depth + .035 * shape_key(seed, 19))


def library_personas():
    personas = []
    for sex in ("Female", "Male"):
        for group in AGE_GROUPS:
            for build in BUILDS:
                for variation in range(3):
                    name = f"C{len(personas) + 1:03d}"
                    seed = sha256(f"pioneer-city-people-v1/{name}".encode()).digest()
                    age, height = adult_age_and_height(sex, group, seed, build)
                    styles = CLOTHES[group]
                    style = styles[(seed[3] + variation) % len(styles)]
                    skin_tint = SKIN[seed[5] % len(SKIN)]
                    wardrobe_variant = seed[4] % 12
                    natural, grey = seed[6] % len(NATURAL_HAIR), seed[7] % len(GREY_HAIR)
                    hair = HAIR[sex][(seed[8] + variation) % len(HAIR[sex])]
                    hair_tint = GREY_HAIR[grey] if group == "elder" or age >= 48 and seed[9] % 2 else NATURAL_HAIR[natural]
                    facial_hair = "none"
                    if sex == "Male" and group in {"adult", "elder"}:
                        if seed[20] % (3 if group == "elder" else 5) == 0:
                            hair = None
                        facial_hair = ("none", "none", "moustache", "beard")[seed[21] % 4]
                    winter_hat = style == "puffer" or CLIMATE[style] == "winter" and style in {"coat", "school"}
                    short_cut = style in {"construction", "security"} or winter_hat and wardrobe_variant % 3 != 1
                    if hair and short_cut:
                        hair = "Hair_BuzzedFemale" if sex == "Female" else "Hair_Buzzed"
                    personas.append({
                        "name": name, "sex": sex, "ageGroup": group, "age": age, "height": height,
                        "build": build, "figure": make_figure(build, group, sex, seed),
                        "wardrobe": LEGACY_WARDROBE[style], "wardrobeStyle": style,
                        "wardrobeVariant": wardrobe_variant, "season": CLIMATE[style],
                        "hair": hair, "facialHair": facial_hair,
                        "tint": hair_tint, "light": True, "skinTint": skin_tint,
                    })
    return tuple(personas)
