/** Run against local Vite, where the two Three.js inspection pages are available. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

async function main() {
    const base = process.env.SIMULATOR_URL || 'http://127.0.0.1:5173';
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']
    });
    try {
        const page = await browser.newPage({ viewport: { width: 1100, height: 660 } });
        page.setDefaultTimeout(90000);
        const errors = [], models = new Set();
        const origin = new URL(base).origin, external = [];
        await page.route(url => /^https?:$/.test(url.protocol) && url.origin !== origin, route => {
            external.push(route.request().url());
            return route.abort();
        });
        page.on('pageerror', error => errors.push(error.message));
        page.on('response', response => {
            if (response.ok() && response.url().endsWith('.glb')) models.add(response.url());
        });
        await page.goto(new URL('/modules/world/people-preview.html?pilot', base).href, { waitUntil: 'commit' });
        await page.locator('#inspector').waitFor();
        assert.equal(models.size, 6);
        assert.ok([...models].every(url => /\/UBC_(Female|Male)_0[123]\.glb$/.test(url)));
        assert.equal(await page.locator('#person-choice option').count(), 7);
        await page.locator('#person-choice').selectOption('1');
        await page.locator('#motion-choice').selectOption('run');
        assert.ok(await page.evaluate(() => P.people.every(entry => entry.pose === 'run')));
        const phase = () => page.evaluate(() => {
            const bones = [];
            P.people[1].animated.root.traverse(node => { if (node.isBone) bones.push(...node.quaternion.toArray()); });
            return bones;
        });
        const sample = await phase();
        assert.ok(sample.length > 40);
        await page.waitForFunction(first => {
            if (!window.P?.people[1]?.animated || P.people[1].pose !== 'run') return false;
            const bones = [];
            P.people[1].animated.root.traverse(node => { if (node.isBone) bones.push(...node.quaternion.toArray()); });
            return bones.some((value, i) => Math.abs(value - first[i]) > .01);
        }, sample);
        await page.getByRole('button', { name: 'Пауза' }).click();
        const paused = await phase();
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        assert.deepEqual(await phase(), paused);
        await page.getByRole('button', { name: 'Продолжить' }).click();
        const rigReport = await page.evaluate(() => {
            P.renderer.setAnimationLoop(null);
            return P.people.map(entry => {
                const { root } = entry.animated;
                let skinned = 0, maps = 0, floor = Infinity;
                root.traverse(node => {
                    if (!node.isSkinnedMesh) return;
                    skinned++;
                    const materials = Array.isArray(node.material) ? node.material : [node.material];
                    maps += materials.filter(material => material.map).length;
                });
                for (const mode of ['idle', 'walk', 'run']) {
                    for (let frame = 0; frame < 20; frame++) {
                        entry.animated.update(mode, mode === 'run' ? 2.7 : 1.35, .065);
                        root.updateMatrixWorld(true);
                        floor = Math.min(floor, new P.THREE.Box3().setFromObject(root, true).min.z);
                    }
                }
                const clips = ['idle', 'walk', 'run', 'wait', 'talk', 'sit', 'phone']
                    .filter(mode => entry.animated.hasAnimation(mode));
                return { skinned, maps, floor, clips, contacts: root.userData.footSupportVertices };
            });
        });
        assert.ok(rigReport.every(rig => rig.skinned > 0 && rig.maps > 0 && rig.contacts > 0));
        assert.ok(rigReport.every(rig => rig.clips.length === 7), JSON.stringify(rigReport));
        assert.ok(rigReport.every(rig => rig.floor >= -.010), JSON.stringify(rigReport));
        assert.deepEqual(external, []);
        assert.deepEqual(errors, []);
        console.log('Six UBC figures loaded. Motion, ground contact and playback controls passed.', JSON.stringify(rigReport));
    } finally {
        await browser.close();
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
