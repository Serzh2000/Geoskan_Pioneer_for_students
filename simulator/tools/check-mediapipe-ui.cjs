/**
 * UI smoke test against the running simulator (Vite or a production build).
 * Set SIMULATOR_URL to its URL, PLAYWRIGHT_MODULE for an alternate Playwright
 * module, and CHROMIUM_PATH for a non-default Chrome installation.
 * POSE_SCREENSHOT optionally saves the rendered preview.
 */
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
    const url = new URL(process.env.SIMULATOR_URL || 'http://localhost:3011/');
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']
    });
    const errors = [];
    const diagnostics = [];
    try {
        const context = await browser.newContext({
            viewport: { width: 1500, height: 950 },
            serviceWorkers: 'block'
        });
        await context.routeWebSocket('**/*', socket => socket.close());
        await context.route('**/*', route => {
            const request = route.request();
            if (new URL(request.url()).origin !== url.origin || !['GET', 'HEAD'].includes(request.method())) {
                return route.abort();
            }
            return route.continue();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(60_000);
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => diagnostics.push(message.text()));
        let photoResponse;
        page.on('response', response => {
            if (new URL(response.url()).pathname === '/pose-demo/standing-person.jpg') photoResponse = response;
        });
        await page.addInitScript(() => {
            localStorage.setItem('geoskan_onboarding_tour_v3', 'skipped');
            localStorage.setItem('geoskan_sidebar_active_panel_v1', 'editor-panel');
        });

        assert.equal((await page.goto(url.href, { waitUntil: 'domcontentloaded' })).status(), 200);
        await page.locator('#open-example-wizard').click();
        const title = 'Распознавание позы на фотографии';
        const wizard = page.locator('#example-wizard');
        await wizard.getByRole('searchbox').fill(title);
        await wizard.getByRole('button', { name: new RegExp(title) }).click();
        const [source] = await Promise.all([
            page.waitForResponse(response => {
                const resource = new URL(response.url());
                return resource.pathname === '/api/file-content' &&
                    resource.searchParams.get('path') === 'PioneerHumanTracking/human-tracking.py';
            }),
            wizard.locator('#example-open').click()
        ]);
        assert.equal(source.status(), 200);
        await wizard.waitFor({ state: 'hidden' });

        const terminal = page.locator('#terminal-console-stream');
        if (!await terminal.isVisible()) await page.locator('#editor-terminal-toggle-btn').click();
        await page.locator('#run-btn').click();
        const count = terminal.getByText('Точек позы: 33', { exact: true });

        const preview = page.locator('.py-cv-window').filter({ hasText: 'MediaPipe — поза на фотографии' });
        const canvas = preview.locator('canvas');
        await canvas.waitFor({ state: 'visible' });
        assert.equal(photoResponse?.status(), 200, 'The bundled photo must be served by the simulator');
        const image = await canvas.evaluate(async (element, jpeg) => {
            const { width, height } = element;
            const bytes = Uint8Array.from(atob(jpeg), character => character.charCodeAt(0));
            const photo = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
            if (width !== photo.width || height !== photo.height) {
                throw new Error(`Canvas ${width}×${height}, photo ${photo.width}×${photo.height}`);
            }
            const referenceCanvas = document.createElement('canvas');
            referenceCanvas.width = width;
            referenceCanvas.height = height;
            const reference = referenceCanvas.getContext('2d');
            reference.drawImage(photo, 0, 0);
            photo.close();
            const original = reference.getImageData(0, 0, width, height).data;
            const pixels = element.getContext('2d').getImageData(0, 0, width, height).data;
            let unchanged = 0;
            let landmarks = 0;
            let connections = 0;
            for (let i = 0; i < pixels.length; i += 4) {
                const r = pixels[i];
                const g = pixels[i + 1];
                const b = pixels[i + 2];
                if (r === original[i] && g === original[i + 1] && b === original[i + 2]) {
                    unchanged++;
                } else if (r === 64 && g === 255 && b === 64) {
                    landmarks++;
                } else if (r === 255 && g === 255 && b === 32) {
                    connections++;
                }
            }
            return { width, height, photoMatch: unchanged / (width * height), landmarks, connections };
        }, (await photoResponse.body()).toString('base64'));
        assert.ok(image.photoMatch > 0.9 && image.landmarks > 100 && image.connections > 100, JSON.stringify(image));
        if (process.env.POSE_SCREENSHOT) await canvas.screenshot({ path: process.env.POSE_SCREENSHOT });

        await count.waitFor({ state: 'visible' });
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ output: await count.textContent(), image }));
    } catch (error) {
        for (const message of diagnostics.slice(-12)) console.error('Browser log:', message);
        for (const message of errors) console.error('Browser error:', message);
        throw error;
    } finally {
        await browser.close();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
