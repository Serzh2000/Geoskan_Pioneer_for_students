# Wardrobe sources

The wardrobe geometry and material colors in [wardrobe.py](wardrobe.py) were created for this simulator. The module directly reshapes selected areas of the Universal Base Characters skinned body and uses interpolated native weights for trim. The shoes and long coat tails are generated meshes. No MPFB apparel, scans, third-party clothing meshes, textures, or paid packs are inputs to this module.

The source body and rig are Quaternius Universal Base Characters Standard (CC0-1.0). The conversion inputs, archive hashes, and the original archive licenses for the body and the animation library are recorded in [sources.json](../../public/assets/models/people/sources.json) and [LICENSE.txt](../../public/assets/models/people/LICENSE.txt).

| Wardrobe index | Outfit | Geometry |
| --- | --- | --- |
| 0 | Summer T-shirt, straight jeans and sneakers | Short sleeves, round neck, flat soles |
| 1 | Transitional jacket, chinos and boots | Long fitted sleeves and cuffs, raised boots and a narrow central zip |
| 2 | Long coat, trousers and boots | Two animated coat tails with rear vent, open front, lapels and raised boots |
| 3 | Sports tracksuit and sneakers | Looser legs, contrast side trim, zip and wide soles |
| 4 | Autumn school sweatshirt, jeans and sneakers | Roomy long sleeves, crew neck, thicker sole |
| 5 | Casual work shirt, cargo trousers and shoes | Short sleeves, front buttons and roomy trouser legs |

Run the headless garment check with the extracted input archives and Blender 5.2:

```powershell
blender -b --python-exit-code 1 -P tools/city-people/check_wardrobe.py -- <UBC_ARCHIVES>
```

The check fits the requested six bodies, verifies body coverage and rest sole height, and measures the shoe meshes through the original walk and sprint.

The expanded library keeps the pilot when `wardrobeStyle` and
`wardrobeVariant` are omitted. The batch generator supplies a style ID,
an integer variant (0–11), and optionally `season` (summer, shoulder,
winter). `wardrobe_metadata(persona)` supplies the stable style, display
label and variant for the asset manifest.

| Style | Clothing geometry |
| --- | --- |
| casual / jacket / coat | Pilot tee, short jacket and long coat, with varied fabric and ease |
| sports / school / work | Athletic side trim, relaxed sweatshirt, or work shirt and cargo trousers |
| puffer | Raised stitched chambers across the chest and sleeves, high boots and optional winter hat |
| rain | Long divided hem, lowered hood fitted to the upper back, and boots |
| business | Fitted suit, shirt insert and narrow tie |
| courier | Close-fitting jacket, sleeves with reflective bands and shoes |
| construction | Contrasting vest and work sleeves, reflective strip, helmet and work boots |
| security | Plain uniform, cap with visor and low boots |

For caps, helmets and winter hats, start with close-cut hair or omit hair.
School variants may include a worn backpack. Packages, tools and other
handheld items remain simulation props. The headless check covers 12×12
parameter combinations, all six pilot bodies and one fully skinned sample
per new style.
