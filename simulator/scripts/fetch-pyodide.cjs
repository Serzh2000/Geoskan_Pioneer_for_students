/**
 * Кладёт среду выполнения Python (Pyodide) рядом с приложением: static/vendor/pyodide/.
 * Тогда первый запуск Python не зависит от интернета и от CDN (школьные сети его часто режут) и стартует быстрее.
 * Файлы скачиваются при подготовке приложения. Готовая сборка содержит весь комплект для уроков.
 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const readVendorCache = require('./read-vendor-cache.cjs');

const VERSION = '0.26.2';
const BASE = `https://cdn.jsdelivr.net/pyodide/v${VERSION}/full/`;
const OUT = path.join(__dirname, '..', 'static', 'vendor', 'pyodide');
const PACKAGES = ['numpy', 'matplotlib', 'pyyaml'];
const CORE = {
    'pyodide.js': '037907919d58ac79dbee2eee57e96507b79fad58260ab847dc6200443915c20f',
    'pyodide.mjs': '4bfef438ee0af4503ca048c6c1913e05c2cf2c5b5755dae7413b96bd13f87e7e',
    'pyodide.asm.js': '704e56d209d8b867c8dd42e754a246db0175e448d59a46530803bdddfdfc78e0',
    'pyodide.asm.wasm': '8f631d8453672664131b2d4c9c41f3adf5d32e9efda2cb421d3fdf38cab57a21',
    'python_stdlib.zip': '0dd443755a0244ae3052f2e0834413d68c43f362c651edd47b785ea9d26e4853',
    'pyodide-lock.json': '0cb7ca8faf9c35af92b4d261996ddd51dd9a6c1074ee59279f1570d67af29644'
};

const digest = data => createHash('sha256').update(data).digest('hex');
async function fetchAsset(name, expected) {
    for (let attempt = 1; ; attempt++) {
        try {
            const response = await fetch(BASE + name, { signal: AbortSignal.timeout(90_000) });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = Buffer.from(await response.arrayBuffer());
            if (digest(data) !== expected) throw new Error('не совпадает SHA-256');
            return data;
        } catch (error) {
            if (attempt === 3) throw new Error(`${name}: ${error.message}`, { cause: error });
            await delay(attempt * 500);
        }
    }
}
async function download(name, expected) {
    const target = path.join(OUT, name);
    if (fs.existsSync(target) && digest(fs.readFileSync(target)) === expected) return false;
    const data = await readVendorCache('pyodide', name, expected) ?? await fetchAsset(name, expected);
    const pending = target + '.' + randomUUID() + '.tmp';
    try {
        fs.writeFileSync(pending, data);
        fs.renameSync(pending, target);
    } finally {
        fs.rmSync(pending, { force: true });
    }
    return true;
}

async function main() {
    fs.mkdirSync(OUT, { recursive: true });
    let fetched = 0;
    for (const [name, hash] of Object.entries(CORE)) if (await download(name, hash)) fetched++;
    const lock = JSON.parse(fs.readFileSync(path.join(OUT, 'pyodide-lock.json'), 'utf8'));
    const wanted = new Set();
    const visit = (name) => {
        if (wanted.has(name)) return;
        const entry = lock.packages[name];
        if (!entry) throw new Error(`В pyodide-lock.json нет пакета ${name}`);
        wanted.add(name);
        (entry.depends || []).forEach(visit);
    };
    PACKAGES.forEach(visit);
    for (const name of wanted) {
        const { file_name, sha256 } = lock.packages[name];
        if (await download(file_name, sha256)) fetched++;
    }
    console.log(fetched ? `[pyodide] Подготовлено файлов: ${fetched} (static/vendor/pyodide)` : '[pyodide] Уже на месте: static/vendor/pyodide');
}

main().catch((error) => {
    console.error(`[pyodide] Не удалось подготовить библиотеки примеров: ${error.message}`);
    process.exitCode = 1;
});
