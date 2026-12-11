/** Measure and compare matching pedestrian GLBs. Requires local Chrome or CHROMIUM_PATH. */
const assert = require('node:assert/strict');
const { mkdir, readFile, readdir, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { createAssetServer, inBrowser, writePng } = require('./turntable.cjs');

const groups = ['slim', 'medium', 'full', 'athletic', 'stocky'];
const exampleIds = ['C031', 'C035', 'C037', 'C041', 'C044', 'C093', 'C095', 'C097', 'C101', 'C103'];
const font = process.env.TURN_TABLE_FONT || 'system-ui';

async function readJson(directory, filename) {
    return JSON.parse(await readFile(path.join(directory, filename), 'utf8'));
}

async function adultCards(directory, ids) {
    const { items } = await readJson(directory, 'catalog.json');
    const filenames = new Set(await readdir(directory));
    return items.filter(card => card.ageGroup === 'adult' && (ids
        ? ids.includes(card.id) : filenames.has(`${card.id}.glb`)))
        .map(card => ({ ...card, file: `${card.id}.glb` }));
}

async function captureLegacy(browser, directory, html, contactExtent) {
    const { people } = await readJson(directory, 'pilot.json');
    const cards = people.map(card => ({ ...card, id: card.name, file: `${card.name}.glb`, sha256: card.tiers.hero.sha256 }));
    return capture(browser, directory, cards, html, contactExtent, false);
}

async function withAssets(directory, cards, html, work) {
    const hashes = new Map();
    const server = createAssetServer(directory, cards, html, hashes);
    try {
        await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });
        return await work(`http://127.0.0.1:${server.address().port}`, hashes);
    } finally {
        if (server.listening) {
            server.closeAllConnections();
            await new Promise(resolve => server.close(resolve));
        }
    }
}

async function capture(browser, directory, cards, html, contactExtent, includeImages) {
    return withAssets(directory, cards, html, async (origin, hashes) => {
        const result = [];
        for (let start = 0; start < cards.length; start += 6) {
            const batch = cards.slice(start, start + 6);
            const captured = await inBrowser(browser, origin, 'captureBodyStudy',
                { cards: batch, exampleIds: includeImages ? exampleIds : [], contactExtent });
            for (const [index, card] of batch.entries()) {
                const sha256 = hashes.get(card.file);
                assert.equal(sha256, card.sha256, `Unexpected checksum for ${directory}/${card.file}`);
                const { id, height, age, ageGroup, sex, build, wardrobeStyle } = card;
                result.push({ ...captured[index], id, age, ageGroup, height, sex, build, wardrobeStyle, sha256 });
            }
        }
        return result;
    });
}

function median(values) {
    const sorted = values.slice().sort((a, b) => a - b);
    return Number(((sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2).toFixed(5));
}

function summarize(samples) {
    const result = {};
    for (const sex of ['female', 'male']) {
        result[sex] = {};
        for (const build of groups) {
            const group = samples.filter(card => card.sex === sex && card.build === build);
            assert.equal(group.length, 3, `Expected three samples for ${sex} ${build}`);
            const measures = {};
            for (const [band, values] of Object.entries(group[0].measures)) {
                measures[band] = Object.fromEntries(Object.keys(values).map(key =>
                    [key, median(group.map(card => card.measures[band][key]))]));
            }
            const pelvisToShoulder = median(group.map(card => card.measures.pelvis.width / card.measures.shoulders.width));
            result[sex][build] = { ids: group.map(card => card.id), pelvisToShoulder, measures };
        }
    }
    return result;
}

async function main([beforeArg, afterArg, outputArg, legacyBeforeArg, legacyAfterArg]) {
    if (!beforeArg || !afterArg || !outputArg) {
        throw new Error('Usage: node tools/city-people/compare-builds.cjs BASELINE_DIR CANDIDATE_DIR OUTPUT_DIR [LEGACY_DIR] [UPDATED_LEGACY_DIR]');
    }
    const beforeDirectory = path.resolve(beforeArg), afterDirectory = path.resolve(afterArg), output = path.resolve(outputArg);
    const html = await readFile(path.join(__dirname, 'turntable.html'));
    const beforeCards = await adultCards(beforeDirectory);
    const afterCards = await adultCards(afterDirectory, beforeCards.map(card => card.id));
    assert.equal(beforeCards.length, 30);
    const fields = ['id', 'sex', 'build', 'age', 'height', 'wardrobeStyle'];
    assert.deepEqual(afterCards.map(card => fields.map(key => card[key])),
        beforeCards.map(card => fields.map(key => card[key])), 'Compare the same people and clothes');
    const contactExtent = Math.max(2.12, Math.max(...beforeCards.map(card => card.height)) + .24);
    const browser = await chromium.launch({
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
        args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-gpu-compositing', '--no-proxy-server']
    });
    try {
        const before = await capture(browser, beforeDirectory, beforeCards, html, contactExtent, true);
        const after = beforeDirectory === afterDirectory ? before
            : await capture(browser, afterDirectory, afterCards, html, contactExtent, true);
        const legacy = {};
        for (const [phase, directory] of [['before', legacyBeforeArg], ['after', legacyAfterArg]]) {
            if (directory) legacy[phase] = (await captureLegacy(browser, path.resolve(directory), html, contactExtent))
                .map(({ shots, ...card }) => card);
        }
        const rows = exampleIds.map(id => ({
            card: beforeCards.find(card => card.id === id),
            before: before.find(card => card.id === id), after: after.find(card => card.id === id)
        }));
        const sheet = await withAssets(afterDirectory, [], html, origin =>
            inBrowser(browser, origin, 'renderBodyStudy', { rows, font }));
        await mkdir(output, { recursive: true });
        const figures = samples => samples.map(({ shots, ...card }) => card);
        const report = {
            method: {
                units: 'm', pose: 'glTF rest pose', samples: '3 adult heroes per sex and build, matched by ID',
                surface: 'Largest connected skinned surface. Edge intersections with arm skin weight >0.48 excluded.',
                levels: {
                    thigh: '25% down from upper thigh joint to calf joint. perLeg averages the left and right sections.',
                    pelvis: '3.5 cm below pelvis joint at 1.70 m stature, scaled to stature',
                    waist: '38% from spine_01 to spine_02',
                    shoulders: '5.5 cm below upper arm joint at 1.70 m stature, scaled to stature'
                },
                illustration: { pose: 'Idle at 0.25 s', contactExtent, ids: exampleIds }
            },
            before: { directory: beforeDirectory, groups: summarize(before), figures: figures(before) },
            after: { directory: afterDirectory, groups: summarize(after), figures: figures(after) },
            legacy
        };
        console.log(await writePng(output, 'build-proportions.png', sheet));
        await writeFile(path.join(output, 'body-measurements.json'), JSON.stringify(report, null, 2) + '\n');
    } finally {
        await browser.close();
    }
}

main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
