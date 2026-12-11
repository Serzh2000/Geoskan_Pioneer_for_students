/** Capture the actual seated hero at the mapped bench in the behavior pilot. */
const assert = require('node:assert/strict');
const { mkdir, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { chromium } = require('playwright-core');
const kit = require('../../public/assets/models/props/yard-ru-v1.mesh.json');

async function main(args) {
    const { values, positionals: [output, label = 'seat'] } = parseArgs({
        args, options: { check: { type: 'boolean' }, assets: { type: 'string' } }, allowPositionals: true
    });
    if (!output) throw new Error('Usage: node tools/city-people/bench-seat.cjs OUTPUT_DIR LABEL [--check] [--assets CITY_DIR]');
    const base = process.env.SIMULATOR_URL || 'http://127.0.0.1:5188';
    const boardVertices = kit.assets.Bench.find(part => part.material === 'wood').position;
    const boardX = [...new Set(boardVertices.flatMap((value, index) =>
        index % 3 === 1 && boardVertices[index + 1] === .489 ? [-value] : []))].sort((a, b) => a - b);
    const plank = { top: .489, bottom: .433, edges: boardX };
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-gpu-compositing', '--no-proxy-server']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 720, height: 720 } });
        const address = new URL('/pedestrians.html?activity=walk&paused&seatCapture', base);
        if (values.assets) {
            const assetPath = path.resolve(values.assets);
            await page.route(url => url.origin === address.origin &&
                /\/assets\/models\/people\/city\/(?:catalog\.json|C\d{3}\.glb|textures\/[\da-f]+\.webp)$/.test(url.pathname),
            route => {
                const file = new URL(route.request().url()).pathname.split('/city/').at(-1);
                return route.fulfill({ path: path.join(assetPath, file) });
            });
        }
        // The diagnostic has the same map, clock, actor view and lighting as the preview.
        // Keep the preview's independent browser clock from advancing the chosen shot.
        await page.route(address.href, route => route.fulfill({
            contentType: 'text/html; charset=utf-8',
            body: '<!doctype html><html><body style="margin:0"></body></html>'
        }));
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
        await page.goto(address.href, { waitUntil: 'domcontentloaded' });
        const report = await page.evaluate(async plank => {
            const { createPilotLandscape, defaultPilotSeed } = await import('/modules/environment/kudrovo/behavior-runtime.ts');
            const threeUrl = performance.getEntriesByType('resource').find(entry => /\/deps\/three\.js(?:\?|$)/.test(entry.name))?.name;
            if (!threeUrl) throw new Error('Missing Three.js dependency URL');
            const THREE = await import(threeUrl);
            const source = await fetch('/assets/maps/kudrovo/kudrovo-plan.json').then(response => response.json());
            const { landscape, pilot, actors, site } = createPilotLandscape(source, defaultPilotSeed);
            const scene = new THREE.Scene();
            scene.background = new THREE.Color(0xc5d4dc);
            scene.fog = new THREE.Fog(0xc5d4dc, 110, 295);
            const hemi = new THREE.HemisphereLight(0xfff8eb, 0x9ba69a, 1.75);
            const sunlight = new THREE.DirectionalLight(0xffefd9, 1.9);
            sunlight.position.set(-17, -31, 49);
            scene.add(landscape, hemi, sunlight);
            let pose;
            for (let frame = 0; frame < 12_000; frame++) {
                const state = pilot.step(.05);
                pose = state.people.find(person => person.activity === 'walk' && person.clip === 'sit');
                if (pose) {
                    const hold = pilot.step(.55);
                    pose = hold.people.find(person => person.id === pose.id && person.clip === 'sit');
                    if (pose) break;
                }
            }
            if (!pose || !site.bench) throw new Error('No seated resident at the mapped bench');
            const target = new THREE.Vector3(pose.x + .14 * Math.cos(pose.heading), pose.y + .14 * Math.sin(pose.heading), .70);
            const offset = new THREE.Vector3(.88, 2.20, 1.02).applyAxisAngle(new THREE.Vector3(0, 0, 1), pose.heading);
            const camera = new THREE.PerspectiveCamera(39, 1, .05, 280);
            camera.up.set(0, 0, 1);
            camera.position.copy(target).add(offset);
            camera.lookAt(target);
            let resident;
            for (let round = 0; round < 200; round++) {
                landscape.updateStreetWalkers(pilot.frame.time, camera.position);
                resident = actors.group.children.find(object => object.userData.pilotPersonId === pose.id);
                if (resident?.userData.renderLevel === 'hero') break;
                await new Promise(resolve => setTimeout(resolve, 50));
            }
            if (resident?.userData.renderLevel !== 'hero') throw new Error('The seated city hero did not load');
            scene.updateMatrixWorld(true);
            const character = resident.getObjectByName('Animated pedestrian');
            const point = new THREE.Vector3();
            const [entry, anchor] = site.benchAccess.points;
            const benchHeading = Math.atan2(entry[1] - anchor[1], entry[0] - anchor[0]);
            const toSeat = new THREE.Matrix4().makeRotationZ(benchHeading).setPosition(site.bench[0], site.bench[1], 0).invert();
            const round = value => Number(value.toFixed(4));
            const joints = Object.fromEntries(['pelvis', 'thigh_r', 'thigh_l', 'calf_r', 'calf_l',
                'foot_r', 'foot_l', 'hand_r', 'hand_l', 'middle_01_r', 'middle_01_l'].map(name => [
                name, character.getObjectByName(name).getWorldPosition(point).applyMatrix4(toSeat).toArray().map(round)
            ]));
            let floor = Infinity;
            const soleFloors = [Infinity, Infinity];
            const pants = [];
            const faces = [];
            const palms = [[], []];
            character.traverse(mesh => {
                if (!mesh.isSkinnedMesh || Array.isArray(mesh.material)) return;
                const material = mesh.material.name;
                if (material === 'Skin') {
                    const weights = mesh.geometry.getAttribute('skinWeight'), indices = mesh.geometry.getAttribute('skinIndex');
                    const markers = mesh.skeleton.bones.map(bone => /^(hand|thumb|index|middle|ring|pinky).*_[rl]$/.test(bone.name)
                        ? (bone.name.endsWith('_r') ? 0 : 1) : -1);
                    for (let i = 0; i < indices.count; i++) {
                        const total = [0, 0];
                        for (let slot = 0; slot < indices.itemSize; slot++) {
                            const side = markers[indices.getComponent(i, slot)];
                            if (side >= 0) total[side] += weights.getComponent(i, slot);
                        }
                        const side = total.findIndex(weight => weight > .6);
                        if (side >= 0) palms[side].push(mesh.getVertexPosition(i, point.clone()).applyMatrix4(mesh.matrixWorld).applyMatrix4(toSeat));
                    }
                    return;
                }
                if (!/\/ (trousers|shoe|sole)$/.test(material)) return;
                const firstVertex = pants.length;
                const weights = mesh.geometry.getAttribute('skinWeight'), indices = mesh.geometry.getAttribute('skinIndex');
                for (let i = 0; i < mesh.geometry.getAttribute('position').count; i++) {
                    mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld).applyMatrix4(toSeat);
                    if (material.endsWith('trousers')) pants.push(point.clone());
                    else floor = Math.min(floor, point.z);
                    if (!material.endsWith('sole')) continue;
                    let right = 0;
                    for (let slot = 0; slot < indices.itemSize; slot++) {
                        if (mesh.skeleton.bones[indices.getComponent(i, slot)].name.endsWith('_r')) {
                            right += weights.getComponent(i, slot);
                        }
                    }
                    const side = right > .5 ? 0 : 1;
                    soleFloors[side] = Math.min(soleFloors[side], point.z);
                }
                if (material.endsWith('trousers')) {
                    const index = mesh.geometry.index;
                    for (let i = 0; i < index.count; i += 3) {
                        faces.push([0, 1, 2].map(slot => pants[firstVertex + index.getX(i + slot)]));
                    }
                }
            });
            const hipX = joints.pelvis[0];
            const seatSupport = Math.min(...pants.filter(p => p.x > hipX - .14 && p.x < hipX + .025).map(p => p.z));
            const contacts = palms.map(hand => {
                const gaps = [];
                for (const p of hand) {
                    let top = -Infinity;
                    for (const [a, b, c] of faces) {
                        if (p.x < Math.min(a.x,b.x,c.x) || p.x > Math.max(a.x,b.x,c.x) ||
                            p.y < Math.min(a.y,b.y,c.y) || p.y > Math.max(a.y,b.y,c.y)) continue;
                        const det = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
                        if (Math.abs(det) < 1e-10) continue;
                        const u = ((b.y-c.y)*(p.x-c.x) + (c.x-b.x)*(p.y-c.y)) / det;
                        const v = ((c.y-a.y)*(p.x-c.x) + (a.x-c.x)*(p.y-c.y)) / det;
                        const w = 1 - u - v;
                        if (Math.min(u,v,w) >= 0) top = Math.max(top, u*a.z + v*b.z + w*c.z);
                    }
                    if (Number.isFinite(top)) gaps.push(p.z - top);
                }
                return { vertices: gaps.length, minimum: round(Math.min(...gaps)),
                    penetrating: gaps.filter(gap => gap < -.004).length };
            });
            const underSeat = pants.filter(p => p.z > plank.bottom && p.z < plank.top - .022 &&
                plank.edges.some((left, index) => index % 2 === 0 && p.x > left && p.x < plank.edges[index + 1]));
            const contactRange = underSeat.length ? new THREE.Box3().setFromPoints(underSeat) : null;
            const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
            renderer.setSize(720, 720);
            document.body.append(renderer.domElement);
            await renderer.compileAsync(scene, camera);
            renderer.render(scene, camera);
            const id = resident.userData.cityPedestrianId;
            const bytes = await fetch(`/assets/models/people/city/${id}.glb`).then(response => response.arrayBuffer());
            const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
                byte => byte.toString(16).padStart(2, '0')).join('');
            return { id, sha256, renderLevel: resident.userData.renderLevel,
                time: pilot.frame.time, clip: resident.userData.clip, phase: pose.phase, position: resident.position.toArray(),
                heading: resident.rotation.z, benchHeading, bench: site.bench, joints, floor: round(floor),
                soleFloors: soleFloors.map(round), seatSupport: round(seatSupport),
                contacts, deepUnderSeat: underSeat.length, plankOverlapBounds: contactRange &&
                    [contactRange.min.toArray().map(round), contactRange.max.toArray().map(round)] };
        }, plank);
        assert.deepEqual(errors, []);
        await mkdir(output, { recursive: true });
        await page.locator('canvas').screenshot({ path: path.join(output, `${label}.png`) });
        await writeFile(path.join(output, `${label}.json`), JSON.stringify(report, null, 2) + '\n');
        console.log(JSON.stringify(report, null, 2));
        if (values.check) {
            assert.equal(report.clip, 'sit');
            assert.ok(Math.abs(report.seatSupport - .489) < .027, 'Pelvis support should contact the actual seat');
            assert.ok(Math.abs(Math.sin(report.heading - report.benchHeading)) < 1e-6 &&
                Math.cos(report.heading - report.benchHeading) > 0, 'Face out from the mapped bench');
            assert.ok(report.soleFloors.every(height => Math.abs(height) < .025), 'Both visible shoe soles should approach the ground');
            assert.ok(report.contacts.every(hand => hand.vertices > 20 && hand.penetrating === 0 && hand.minimum < .034),
                'The skinned hands should approach the thighs without penetrating their surface');
            assert.equal(report.deepUnderSeat, 0, 'The thighs should clear the underside of the front planks');
        }
    } finally {
        await browser.close();
    }
}
main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
