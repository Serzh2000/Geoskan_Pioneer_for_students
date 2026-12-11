"""Original color and ease choices for the parameterized Quaternius wardrobe."""
from dataclasses import dataclass, replace


@dataclass(frozen=True)
class Outfit:
    title: str
    top: str
    trousers: str
    trim: str
    sole: str
    sleeve: float
    hem: float
    volume: float
    leg_volume: float
    shoe_top: float
    cut: str


OUTFITS = (
    Outfit("Футболка и прямые джинсы", "526d77", "394c5b", "aebfc0", "dfd9ce", .46, .06, .011, .011, .083, "tee"),
    Outfit("Короткая куртка и чиносы", "827649", "3e4b45", "252d2b", "393431", .99, .105, .024, .016, .138, "jacket"),
    Outfit("Длинное пальто и брюки", "786358", "303b48", "cdc1aa", "292b29", .98, -.245, .031, .011, .162, "coat"),
    Outfit("Спортивный комплект", "5d6579", "3e445c", "dad4bf", "d6cbb7", .98, .08, .020, .022, .106, "track"),
    Outfit("Свитшот и свободные джинсы", "987361", "454d5c", "654f46", "d0bba4", .96, .025, .028, .020, .096, "sweater"),
    Outfit("Рубашка и брюки карго", "657866", "847968", "d4c9a9", "535048", .53, .035, .019, .028, .122, "cargo"),
)

STYLE_IDS = ("casual", "jacket", "coat", "sports", "school", "work",
             "puffer", "rain", "business", "courier", "construction", "security")
WARDROBE_STYLES = dict(zip(STYLE_IDS, OUTFITS + (
    Outfit("Стёганый пуховик и зимние ботинки", "434e61", "32383e", "9ba6b0", "26282b", .99, .018, .048, .020, .159, "puffer"),
    Outfit("Дождевик с капюшоном и ботинки", "b08a52", "414953", "9a7949", "303135", .99, -.205, .035, .018, .157, "rain"),
    Outfit("Городской деловой костюм", "424957", "3b424e", "d0ccbe", "303032", .99, .062, .022, .013, .105, "business"),
    Outfit("Курьерская куртка со светоотражающими полосами", "9b5840", "454849", "d6c5a3", "51483e", .99, .048, .024, .023, .110, "courier"),
    Outfit("Строительный жилет, каска и рабочие ботинки", "d37932", "565753", "e0d7ae", "35322d", .99, .045, .028, .026, .172, "construction"),
    Outfit("Форма охранника с кепкой", "364452", "42484e", "9ba9b0", "2d3033", .96, .062, .023, .018, .136, "security"),
)))

# Colors are in sRGB. These palettes keep uniforms readable and avoid pairing neon with neon.
CLOTH_COLORS = ("506b76", "526252", "696a81", "93644e", "4b5c70", "87715b",
                "7c565d", "567471", "656974", "8b805c", "474f59", "817777")
BOTTOM_COLORS = ("374659", "494c4a", "474752", "675d4c", "34434a", "545455")
COAT_COLORS = ("6c5d54", "504d49", "474f5a", "68656f", "4f5a52", "65535b")
RAIN_COLORS = ("a78451", "647968", "586b8b", "936456", "768da0", "baa15f")
WORK_COLORS = {
    "construction": ("d57632", "a7a350", "c87d41"),
    "security": ("3a4855", "3d464e", "495463"),
    "courier": ("a15d45", "586f6f", "70608a"),
    "business": ("434b57", "454852", "544e4b", "515861"),
}


def wardrobe_metadata(persona):
    variant = persona.get("wardrobeVariant")
    style = persona.get("wardrobeStyle")
    if style is None:
        index = persona.get("wardrobe", variant if variant is not None else 0)
        style = STYLE_IDS[index % (len(OUTFITS) if variant is None else len(STYLE_IDS))]
    return {"style": style, "label": WARDROBE_STYLES[style].title, "variant": variant}


def select_outfit(persona):
    metadata = wardrobe_metadata(persona)
    style, variant = metadata["style"], metadata["variant"]
    outfit = WARDROBE_STYLES[style]
    if variant is None:
        return outfit
    colors = WORK_COLORS.get(style, {"coat": COAT_COLORS, "rain": RAIN_COLORS}.get(style, CLOTH_COLORS))
    top = colors[variant % len(colors)]
    trousers = top if style == "business" else BOTTOM_COLORS[(variant * 5 + STYLE_IDS.index(style)) % len(BOTTOM_COLORS)]
    size = ((variant % 3) - 1) * .0035
    hem = ((variant % 4) - 1.5) * .009
    season = persona.get("season")
    sleeve = max(.79, outfit.sleeve) if season == "winter" else outfit.sleeve
    return replace(outfit, top=top, trousers=trousers, hem=outfit.hem + hem,
                   volume=outfit.volume + size, leg_volume=outfit.leg_volume - size / 2,
                   sleeve=sleeve, shoe_top=outfit.shoe_top + (.012 if season == "winter" else 0))
