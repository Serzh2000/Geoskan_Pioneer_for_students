/**
 * Render pedestrian contact sheets using the local Three.js and Chromium.
 *
 * node tools/city-people/turntable.cjs MODEL_DIR OUTPUT_DIR
 * node tools/city-people/turntable.cjs --city MODEL_DIR OUTPUT_DIR
 * node tools/city-people/turntable.cjs --probes METADATA_DIR MODEL_DIR OUTPUT_DIR C001 C042 C090 C114
 *
 * Optional: CHROMIUM_PATH for a Chromium executable and TURN_TABLE_FONT for
 * an installed font family with Cyrillic glyphs (default: system-ui).
 */
const { createHash } = require('node:crypto');
const { readFile, mkdir, writeFile, readdir } = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { chromium } = require('playwright-core');

const pilotPeople = [
    ['UBC_Female_01.glb', 'Школьница'],
    ['UBC_Female_02.glb', 'Взрослая'],
    ['UBC_Female_03.glb', 'Пожилая'],
    ['UBC_Male_01.glb', 'Подросток'],
    ['UBC_Male_02.glb', 'Атлет'],
    ['UBC_Male_03.glb', 'Взрослый']
];
const cityIds = Array.from({ length: 120 }, (_, index) => `C${String(index + 1).padStart(3, '0')}`);
const font = process.env.TURN_TABLE_FONT || 'system-ui';
const batchSize = 6;

function sha256(data) {
    return createHash('sha256').update(data).digest('hex');
}

async function loadPilot(directory) {
    const manifest = JSON.parse(await readFile(path.join(directory, 'sources.json'), 'utf8'));
    return pilotPeople.map(([file, title]) => {
        const data = manifest.files?.[file];
        if (!Number.isFinite(data?.age) || !Number.isFinite(data?.height)) {
            throw new Error(`Missing age or height in sources.json for ${file}`);
        }
        return { file, title, age: data.age, height: data.height };
    });
}

async function loadCity(directory, probeDirectory, ids) {
    let items;
    if (probeDirectory) {
        if (ids.some(id => !cityIds.includes(id)) || new Set(ids).size !== ids.length) {
            throw new Error('Supply distinct probe IDs from C001 through C120');
        }
        items = await Promise.all(ids.map(async id => {
            const item = JSON.parse(await readFile(path.join(probeDirectory, `${id}.json`), 'utf8'));
            if (item.id !== id) throw new Error(`Mismatched ID in ${id}.json`);
            return item;
        }));
    } else {
        const manifest = JSON.parse(await readFile(path.join(directory, 'catalog.json'), 'utf8'));
        items = manifest.items;
        if (!Array.isArray(items) || items.length !== cityIds.length
            || [...new Set(items.map(item => item?.id))].sort().join() !== cityIds.join()) {
            throw new Error('catalog.json must contain each ID from C001 through C120 exactly once');
        }
    }
    const availableFiles = new Set(await readdir(directory));
    return items.sort((a, b) => a.id.localeCompare(b.id)).map(item => {
        const file = `${item.id}.glb`;
        if ((item.url && item.url !== `./${file}`) || !availableFiles.has(file)) {
            throw new Error(`Expected hero model ./${file}`);
        }
        if (!Number.isInteger(item.age) || item.age < 1 || !Number.isFinite(item.height) || item.height <= 0
            || !item.sex || !item.ageGroup || !item.build || !item.wardrobe
            || !/^[a-z0-9-]+$/i.test(item.wardrobeStyle ?? '')) {
            throw new Error(`Missing or invalid catalogue metadata for ${item.id}`);
        }
        return { ...item, file };
    });
}

function selectExamples(cards) {
    const subjects = [
        { style: 'school', ageGroup: 'child', sex: 'female' },
        { style: 'sports', ageGroup: 'teen', sex: 'male' },
        { style: 'puffer', ageGroup: 'child', sex: 'male' },
        { style: 'rain', ageGroup: 'teen', sex: 'female' },
        { style: 'courier', ageGroup: 'adult', sex: 'female' },
        { style: 'construction', ageGroup: 'adult', sex: 'male' },
        { style: 'security', ageGroup: 'adult', sex: 'female' },
        { style: 'business', ageGroup: 'adult', sex: 'male' },
        { style: 'coat', ageGroup: 'elder', sex: 'female' },
        { style: 'casual', ageGroup: 'elder', sex: 'male' }
    ];
    const selected = new Set();
    for (const { style, ageGroup, sex } of subjects) {
        const matches = cards.filter(card => card.wardrobeStyle === style);
        const preferred = matches.find(card => card.ageGroup === ageGroup && card.sex === sex);
        const card = preferred ?? matches.find(card => card.ageGroup === ageGroup) ?? matches[0];
        if (card) selected.add(card.id);
    }
    return selected;
}

function createAssetServer(modelDirectory, cards, html, hashes) {
    const models = new Map(cards.map(({ file }) => [`/models/${file}`, file]));
    const three = path.resolve(__dirname, '../../node_modules/three');
    return http.createServer(async (request, response) => {
        try {
            const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
            if (pathname === '/') {
                response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
                return;
            }
            if (pathname === '/favicon.ico') {
                response.writeHead(204).end();
                return;
            }
            if (pathname === '/body-metrics.js') {
                const source = await readFile(path.join(__dirname, 'body-metrics.js'));
                response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(source);
                return;
            }
            const file = models.get(pathname);
            if (file) {
                const model = await readFile(path.join(modelDirectory, file));
                hashes.set(file, sha256(model));
                response.writeHead(200, { 'Content-Type': 'model/gltf-binary' }).end(model);
                return;
            }
            if (/^\/models\/textures\/[\da-f]+\.webp$/i.test(pathname)) {
                const texture = await readFile(path.join(modelDirectory, pathname.slice('/models/'.length)));
                hashes.set(pathname.slice('/models/'.length), sha256(texture));
                response.writeHead(200, { 'Content-Type': 'image/webp' }).end(texture);
                return;
            }
            if (pathname.startsWith('/three/') && pathname.endsWith('.js')) {
                const file = path.resolve(three, pathname.slice('/three/'.length));
                const relative = path.relative(three, file);
                if (relative && !path.isAbsolute(relative) && !relative.split(path.sep).includes('..')) {
                    const source = await readFile(file);
                    response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(source);
                    return;
                }
            }
        } catch {
            // HTTP failures are included in the browser's render diagnostics.
        }
        response.writeHead(404).end();
    });
}

async function inBrowser(browser, origin, method, payload) {
    // A fresh page releases the previous batch's WebGL context and decoded images.
    const page = await browser.newPage();
    const errors = [];
    let timer;
    try {
        await page.route(url => /^https?:$/.test(url.protocol) && url.origin !== origin, route => route.abort());
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
        page.on('response', response => {
            if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${response.url()}`);
        });
        await page.goto(origin, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(name => typeof window[name] === 'function', method);
        const render = page.evaluate(({ method, payload }) => window[method](payload), { method, payload });
        const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('Chromium did not finish the render in 120 seconds')), 120_000);
        });
        const result = await Promise.race([render, timeout]);
        if (errors.length) throw new Error(errors.join('\n'));
        return result;
    } catch (error) {
        throw new Error([...new Set([error.message, ...errors])].join('\n'), { cause: error });
    } finally {
        clearTimeout(timer);
        await page.close().catch(() => {});
    }
}

async function writePng(directory, name, data) {
    const destination = path.join(directory, name);
    await writeFile(destination, Buffer.from(data, 'base64'));
    return destination;
}

async function renderCity(browser, origin, directory, output, cards, isProbe, hashes) {
    const sheetDirectory = path.join(output, 'sheets');
    const exampleDirectory = path.join(output, 'examples');
    await Promise.all([
        mkdir(sheetDirectory, { recursive: true }),
        mkdir(exampleDirectory, { recursive: true })
    ]);

    const exampleIds = isProbe ? new Set(cards.map(card => card.id)) : selectExamples(cards);
    const sheets = [];
    const examples = [];
    const thumbnails = [];
    const characters = [];
    const totalSheets = Math.ceil(cards.length / batchSize);
    const contactExtent = Math.max(2.12, Math.max(...cards.map(card => card.height)) + .24);
    let renderer;
    let contextRetries = 0;
    for (let offset = 0; offset < cards.length; offset += batchSize) {
        const batch = cards.slice(offset, offset + batchSize);
        const first = batch[0].id;
        const last = batch.at(-1).id;
        const page = sheets.length + 1;
        const range = `${first}–${last}`;
        const payload = {
            cards: batch, font, isProbe, contactExtent,
            exampleIds: batch.filter(card => exampleIds.has(card.id)).map(card => card.id),
            caption: `${range} · Лист ${page} из ${totalSheets}`
        };
        let result;
        try {
            result = await inBrowser(browser, origin, 'renderCitySheet', payload);
        } catch (error) {
            if (!/webgl context (?:was )?lost|page crashed/i.test(error.message)) {
                throw new Error(`${range}: ${error.message}`, { cause: error });
            }
            contextRetries++;
            process.stderr.write(`${range}: retrying after Chromium lost the WebGL context\n`);
            result = await inBrowser(browser, origin, 'renderCitySheet', payload);
        }
        for (const card of batch) {
            if (card.sha256 && hashes.get(card.file) !== card.sha256) {
                throw new Error(`The rendered hero ${card.file} does not match its catalogue checksum`);
            }
        }
        const number = String(page).padStart(2, '0');
        const name = `${number}-${first}-${last}.png`;
        await writePng(sheetDirectory, name, result.sheet);
        sheets.push({ file: `sheets/${name}`, ids: batch.map(card => card.id) });
        for (const { id, image } of result.examples) {
            const card = batch.find(card => card.id === id);
            const exampleName = `${id}-${card.wardrobeStyle}.png`;
            await writePng(exampleDirectory, exampleName, image);
            examples.push({ id, file: `examples/${exampleName}` });
        }
        thumbnails.push(...result.thumbnails);
        characters.push(...result.characters.map(model => ({
            ...model, heroSha256: hashes.get(`${model.id}.glb`)
        })));
        renderer = result.renderer;
        process.stdout.write(`[${page}/${totalSheets}] ${range}\n`);
    }
    const contactSheet = await inBrowser(browser, origin, 'renderCityContactSheet', {
        cards, thumbnails, font, isProbe
    });
    const contactFile = 'city-contact-sheet.png';
    await writePng(output, contactFile, contactSheet);
    const textures = Object.fromEntries([...hashes].filter(([name]) => name.startsWith('textures/')).sort());
    const report = {
        mode: isProbe ? 'probes' : 'city', source: directory, browser: browser.version(), renderer,
        pose: 'Idle', timeSeconds: 0.25, contextRetries, count: characters.length,
        contactFile, sheets, examples, characters, textures
    };
    await writeFile(path.join(output, 'render-report.json'), JSON.stringify(report, null, 2) + '\n');
    process.stdout.write(`${path.join(output, contactFile)}\n`);
}

async function main(argv) {
    const { values, positionals } = parseArgs({
        args: argv, allowPositionals: true,
        options: { city: { type: 'boolean' }, probes: { type: 'string' } }
    });
    const [input, output, ...ids] = positionals;
    const isProbe = values.probes !== undefined;
    if (!input || !output || (isProbe ? !values.probes || !ids.length || values.city : ids.length)) {
        throw new Error('Usage: node tools/city-people/turntable.cjs [--city | --probes METADATA_DIR] MODEL_DIR OUTPUT_DIR [PROBE_IDS]');
    }
    const modelDirectory = path.resolve(input);
    const outputDirectory = path.resolve(output);
    const city = values.city || isProbe;
    const cards = city ? await loadCity(modelDirectory, values.probes, ids) : await loadPilot(modelDirectory);
    const html = await readFile(path.join(__dirname, 'turntable.html'));
    const hashes = new Map();
    const server = createAssetServer(modelDirectory, cards, html, hashes);
    let browser;
    try {
        await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });
        browser = await chromium.launch({
            ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
            args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-gpu-compositing', '--no-proxy-server']
        });
        const origin = `http://127.0.0.1:${server.address().port}`;
        if (city) {
            await renderCity(browser, origin, modelDirectory, outputDirectory, cards, isProbe, hashes);
        } else {
            const png = await inBrowser(browser, origin, 'renderTurntable', { cards, font });
            await mkdir(outputDirectory, { recursive: true });
            const destination = await writePng(outputDirectory, 'pilot-turntable.png', png);
            process.stdout.write(`${destination}\n`);
        }
    } finally {
        await browser?.close();
        if (server.listening) {
            server.closeAllConnections();
            await new Promise(resolve => server.close(resolve));
        }
    }
}

module.exports = { createAssetServer, inBrowser, writePng };

if (require.main === module) {
    main(process.argv.slice(2)).catch(error => {
        process.stderr.write(`${error.message}\n`);
        process.exitCode = 1;
    });
}
