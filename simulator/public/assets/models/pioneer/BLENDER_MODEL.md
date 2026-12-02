# Pioneer Basic in the simulator

`pioneer-basic.glb` is exported from the user-provided
`Geoscan_Pioneer_LED_stack_corrected.blend` (Oct 14 2026 revision), scene
`Pioneer • LED + ESP32`: frame, optical-flow board (05C) with its mounting,
the optional LED module, and the ESP32 camera module (05D) seated in the
flow board's white 1×8 headers.
The source `.blend` is not modified. Source and output hashes and ownership
information are recorded in `pioneer-basic.json`.

The GLBs use Z-up and two asset units per metre, with the feet at z=0.
The simulator mounts both airframes and their add-ons (including Radxa) under
a shared scale of 0.5 in `drone-model/asset-space.ts`. The drone root and flight
coordinates are in metres. The Basic measures 284.3 × 284.3 × 105.5 mm with
guards, and the Mini 2 measures 199 × 149.2 × 48.5 mm. Studio objects,
reference photos, and archived versions of parts are excluded. Static parts
are combined by material; tiny component bevels are omitted for browser use.

- `frame`: fixed assembly, motor mounts, stators, and wires.
- `rotor_0` / `rotor_1`: opposite CW propellers, including bells and shafts.
- `rotor_2` / `rotor_3`: opposite CCW propellers, including bells and shafts.
- `base_led_0` / `base_led_1`: upper right / upper left luminous surfaces.
- `base_led_2` / `base_led_3`: underside left / underside right luminous surfaces. The revised autopilot model has
  only the two top LEDs (`AP • LED1/LED2`), so the exporter mirrors them through the PCB mid-plane (z = 87.8 mm in the
  source) to make the underside pair; if the `.blend` gains real `AP • underside LEDn` parts, drop that mirroring.
- `led_module`: the optional 05B accessory board (plugs onto the autopilot's
  X8/X9 headers), present only when the source `.blend` has that collection.
- `esp32_module`: the ESP32 camera module, its node at the module's centre.
  Hidden until a Python script runs; then it slides up into the headers
  (`drone-model/esp32-module.ts`) and back out on Стоп/Сброс.
- `esp32_camera`: empty node at the ESP32 lens. The simulator puts
  `fpv_camera` (FPV view, Python `Camera.get_frame`/`get_cv_frame`) there,
  looking forward (+Y) with a slight downward tilt.
- `module_led_0` .. `module_led_24`: the board's 5×5 pixels, row-major from
  the top-left (`index = row * 5 + col`), each holding that pixel's emitter
  dies and lens. Everything else on the board (PCB, connectors, mounting,
  silkscreen) is merged into `led_module` itself as static geometry.

Left/right refers to the source model's X axis. LED package bodies stay part
of the frame; the windows and dies receive individually cloned emissive
materials at runtime. Geometry is shared between drone instances.

When the source `.blend` has no LED module collection, `led_module` is an
empty node and the simulator falls back to its synthetic teaching matrix
(`led_matrix_group` / `matrix_led_N`), shown as an optional module above the
board whenever a program lights a pixel past index 3. Once the asset does
provide a real module, `attachBlenderModel` prefers it and removes the
synthetic one. Both are hidden until a program actually calls
`Ledbar.new(count)` with `count > 4` and lights a pixel — see
`updateLEDs()` in `drone-model/index.ts`. The legacy CAD assembly is used
only if the GLB fails to load. Export tools must await
`whenDroneModelReady()` before exporting the new model.

To regenerate (replace the source path with the local `.blend` path):

```powershell
& 'C:\Program Files\Blender Foundation\Blender 5.1\blender.exe' --background 'SOURCE.blend' --python tools/export_pioneer_blend.py -- exported.glb 'Pioneer • LED + ESP32'
node tools/optimize_pioneer_glb.mjs exported.glb public/assets/models/pioneer/pioneer-basic.glb
```

The raw export is far too heavy for a browser (513 000 triangles, 16 MB, transmission materials), so the exported file
goes through `tools/optimize_pioneer_glb.mjs` before it replaces `pioneer-basic.glb`: it welds and simplifies the
heavy primitives (the motor windings alone are 248 000 triangles) and drops `KHR_materials_transmission`, which makes
three.js render the whole scene a second time. The result is ~140 000 triangles and 4.7 MB. The header of the script
says how to run it; keep it in the pipeline, because a plain re-export brings the 16 MB back.

The LED glow is an emissive material plus a sprite, never a `PointLight`: a light, even at zero intensity, is
evaluated for every pixel of every material in the scene, and each drone would add five.

Regression checks are in `tests/pioneer-blender-model.test.ts`; they load the
actual GLB to check scale, ground alignment, rotor pivots, material isolation,
and stable rotor references during asynchronous loading.

## Radxa Zero 3W module (`radxa-module.glb`)

`pioneer_sdk2` works on the Basic only with a Radxa Zero 3W on board, so when a Basic drone is set to
"Python · SDK2" the simulator shows the module under the centre of the optical-flow board, plugged onto its two
central 2x6 headers (x = ±0.02 m, y = 0, header bottoms at z = 0.0415 m; not the white 1x8 strips at the front, which are
the ESP32 slot). Python then runs on the Radxa, so the ESP32 module is kept hidden. Code: `drone-model/radxa-module.ts` (lazy GLB load, added/removed per drone every frame from
`drone/index.ts`).

The asset is built from the ChatGPT model `Radxa_v02.blend` (adapter plate, Radxa Zero 3W with heatsinks, FFC ribbon,
orange camera bracket, antenna; assembly order from `constr.pdf`) by `tools/export_radxa_module.py`:

```powershell
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' --background 'Radxa_v02.blend' --python tools/export_radxa_module.py -- public/assets/models/pioneer/radxa-module.glb
```

The script joins the 870 source objects by material, decimates each material to a triangle budget (218 000 -> ~32 000),
flips the module lens-down (it is mounted on the underside), converts to simulator axes/scale and seats it on the
central headers. The `radxa_module` node contains the meshes, and `radxa_camera`
anchors the downward SDK2 camera at the lens. Checks are in `tests/radxa-module.test.ts`.

### Cameras of the Basic (drone-model/camera-specs.ts)

The camera depends on what physically sits on the drone, and so do the field of view, the frame size and the marker
threshold (the Mini 2 keeps its old values):

| Basic with | Camera | Vertical / horizontal FOV | Frame | Min. marker side |
|---|---|---|---|---|
| pioneer_sdk | OV2640 on the ESP32 module (front, `fpv_camera`) | 43.6° / 56.1° (Geoscan example: 640x480, f = 600 px; 68° diagonal) | 640x480 | 20 px |
| pioneer_sdk2 (Radxa Zero 3W) | Radxa Camera 8M 219 (IMX219) in the bracket, looks down (`radxa_view_camera`, `CameraType.OPT`) | 49° / 62° (Radxa product brief, TV distortion -0.3%) | 640x480 | 20 px |

With pioneer_sdk2 there is no front camera: the front camera window shows NO SIGNAL and `Camera(CameraType.MAIN)`
raises "NO SIGNAL ...". The FPV scene view is not affected. 640x480 is the stream mode assumed for the Radxa camera
(the sensor itself is 3280x2464); change `RADXA_8M_219_SPEC` if the real stream differs.

## GNSS accessories

The two accessories share an editable [Blender source](../../../../tools/artwork/pioneer-gnss.blend). The [Blender generator](../../../../tools/build_pioneer_gnss.py) also exports separate GLBs for the two airframes. The live flight view and model preview use the virtual receiver's connection state.

The Classic board mounts above the autopilot. Its model includes the ceramic antenna, the X1/X2 connectors and four corner fasteners. The outline and component positions follow product photographs. The earlier PCB photograph provides an independent view of the connectors. [GPS module manual](https://docs-beta.geoscan.ru/pioneer/modules/gps/gps.html) · [Mounting instructions](https://docs-beta.geoscan.ru/pioneer/modules/modules_main.html) · [Earlier PCB photograph](https://www.pvsm.ru/images/2017/06/27/geoskan-pioner-shkolnyi-kvadrokopter-13.jpg)

The Mini 2 model mounts the white enclosure on the upper payload pad. The short cable ends in an angled Type-C plug. The product photograph identifies the accessory, while the top and side views locate the pad and port on the airframe. Enclosure dimensions and the cable bend are reconstructed from those views. [Accessory photograph](https://www.geoscan.ru/themes/geoscan/assets/products/tabs/pioneer-mini2/equip/gnss.jpg) · [Top view](https://www.geoscan.ru/sites/default/files/styles/png_to_jgp/public/2025-06/mini2__0004_0006_0.jpg?itok=gcBKPSWv) · [Side view](https://www.geoscan.ru/sites/default/files/styles/png_to_jgp/public/2025-06/mini2__0002_0008_0.jpg?itok=2GPu9wLJ) · [Mini 2 manual, page 9](https://download.geoscan.ru/pioneer/upload/Manual/pioneer_mini2_manual_ru.pdf#page=9)
