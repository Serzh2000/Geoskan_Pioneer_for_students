/** Capture the same rendered building geometry and collision probe before and after a map change. */
const assert = require('node:assert/strict');
const { mkdir, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');

async function main([output, label, ...flags]) {
    if (!output || !label) throw new Error('Usage: node tools/check-kudrovo-building-shells.cjs OUTPUT LABEL [--check]');
    const origin = process.env.SIMULATOR_URL || 'http://127.0.0.1:5188';
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-proxy-server']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 1080, height: 630 } });
        const address = new URL('/?kudrovo-building-shell-qa', origin).href;
        await page.route(address, route => route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><style>body{margin:0}canvas{display:block}</style>'
        }));
        await page.goto(address);
        const result = await page.evaluate(async () => {
            const runtime = await import('/modules/environment/kudrovo/scene.ts');
            const { solidMaps, mapCollision } = await import('/modules/environment/kudrovo/spatial.ts');
            const { START } = await import('/modules/environment/kudrovo/plan.ts');
            const three = performance.getEntriesByType('resource').find(entry => /\/deps\/three\.js(?:\?|$)/.test(entry.name))?.name;
            if (!three) throw new Error('Unable to locate the runtime Three.js import');
            const THREE = await import(three);
            const source = await fetch('/assets/maps/kudrovo/kudrovo-plan.json').then(response => response.json());
            const root = runtime.createIndexedCity(source, { teachingMarkers: false, streetActors() {} });
            const scene = new THREE.Scene();
            scene.background = new THREE.Color(0xbac9d4);
            scene.fog = new THREE.Fog(0xbac9d4, 250, 670);
            scene.add(root, new THREE.HemisphereLight(0xf7fbff, 0xc6b7a0, 2.2));
            const light = new THREE.DirectionalLight(0xfff5e8, 2.4);
            light.position.set(-40, -70, 100);
            scene.add(light);
            const local = (x, y, z) => new THREE.Vector3(x - START[0], y - START[1], z);
            const camera = new THREE.PerspectiveCamera(53, 1080 / 630, .1, 850);
            camera.up.set(0, 0, 1);
            camera.position.copy(local(-89, 1326, 7));
            camera.lookAt(local(-22, 1358, 15));
            scene.updateMatrixWorld(true);
            const grid = solidMaps.get(root);
            if (!grid) throw new Error('The runtime did not register map collisions');
            const shells = root.children.filter(object =>
                object.isLOD && object.levels[0]?.object.children.some(mesh => mesh.userData.kudrovoShell));
            const firstFaces = (origin, direction, far) => [0, 1].map(level => {
                const ray = new THREE.Raycaster(origin, direction, .001, far);
                const hits = ray.intersectObjects(shells.map(shell => shell.levels[level].object), true);
                return hits.length ? Number(hits[0].distance.toFixed(3)) : null;
            });
            const probes = [
                { name: 'overlapping tower', building: 'r13322171', point: [-48, 1334, 8] },
                { name: 'roof section column', building: 'w503052749', point: [97, -20, 32] },
                { name: 'mapped passage', building: 'r6124871', road: 'w408298985', point: [-20.8, -464.25, 1.5] }
            ].map(probe => ({ ...probe, collision: mapCollision(root, grid, [local(...probe.point)], .12, null) }));
            const towerWall = firstFaces(local(-67, 1334, 8), new THREE.Vector3(1, 0, 0), 19);
            const passageCeiling = firstFaces(local(...probes[2].point), new THREE.Vector3(0, 0, 1), 8);
            const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
            renderer.setSize(1080, 630);
            document.body.append(renderer.domElement);
            await renderer.compileAsync(scene, camera);
            renderer.render(scene, camera);
            return { camera: camera.position.toArray(), snapshot: source.snapshot, probes, towerWall, passageCeiling };
        });
        await mkdir(output, { recursive: true });
        await page.locator('canvas').screenshot({ path: path.join(output, `${label}.png`) });
        await writeFile(path.join(output, `${label}.json`), JSON.stringify(result, null, 2) + '\n');
        console.log(JSON.stringify(result));
        if (flags.includes('--check')) {
            const [tower, roof, passage] = result.probes;
            assert.ok(tower.collision && roof.collision, 'Both recovered building volumes should collide');
            assert.equal(passage.collision, false, 'The mapped passage should remain open');
            assert.ok(result.towerWall.every(distance => distance !== null), 'Both LODs should draw the recovered wall');
            assert.ok(result.passageCeiling.every(distance => distance !== null && distance > .3),
                'Both LODs should draw the overhead structure above the passage');
        }
    } finally {
        await browser.close();
    }
}

main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
