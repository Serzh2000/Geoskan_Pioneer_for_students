import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const here = path.dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({ options: {
    blender: { type: 'string', default: 'blender' },
    archives: { type: 'string' },
    raw: { type: 'string' },
    out: { type: 'string', default: path.resolve(here, '../../public/assets/models/people/city') },
    jobs: { type: 'string', default: '4' },
    threads: { type: 'string', default: '2' },
    only: { type: 'string' },
    'raw-only': { type: 'boolean' },
    'pack-only': { type: 'boolean' },
}, strict: true });
if (!args.raw || !args.archives && !args['pack-only']) {
    throw new Error('Usage: node tools/city-people/library.mjs --archives DIR --raw DIR [--blender PATH] [--out DIR]');
}
const output = path.resolve(args.out);
const raw = path.resolve(args.raw);
if (output === raw) throw new Error('Raw staging and output must be different directories');
mkdirSync(raw, { recursive: true });

const total = 120;
const id = n => `C${String(n).padStart(3, '0')}`;
const jobs = Number.parseInt(args.jobs, 10);
const threads = Number.parseInt(args.threads, 10);
if (!Number.isInteger(jobs) || jobs < 1 || jobs > 8 || !Number.isInteger(threads) || threads < 1 || threads > 8) {
    throw new Error('--jobs and --threads must be integers from 1 to 8');
}
const requested = args.only?.split(',');
if (requested && (!args['raw-only'] || requested.some(value => !/^C(?:00[1-9]|0[1-9][0-9]|1[01][0-9]|120)$/.test(value)))) {
    throw new Error('--only accepts comma-separated character IDs with --raw-only');
}

const buildStart = performance.now();
const workers = new Set();
let complete = 0;
function bake(start, end) {
    const selected = requested?.filter(name => name >= id(start) && name <= id(end));
    if (selected?.length === 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
        const runner = spawn(args.blender, [
            '-b', '-t', String(threads), '--factory-startup', '--python-exit-code', '1',
            '-P', path.join(here, 'library_export.py'), '--', path.resolve(args.archives),
            raw, String(start), String(end), ...(selected ? ['--ids', ...selected] : []),
        ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        workers.add(runner);
        const recent = [];
        const collect = line => {
            recent.push(line);
            if (recent.length > 18) recent.shift();
            if (line.startsWith('CITY_RESULT ')) {
                const persona = JSON.parse(line.slice(12));
                complete++;
                const seconds = Math.round((performance.now() - buildStart) / 1000);
                process.stdout.write(`[${complete}/${requested?.length ?? total}] ${persona.id} ${persona.sex} ${persona.ageGroup} ${persona.build} (${seconds}s)\n`);
            }
        };
        createInterface({ input: runner.stdout }).on('line', collect);
        createInterface({ input: runner.stderr }).on('line', collect);
        runner.on('error', reject);
        runner.on('close', code => {
            workers.delete(runner);
            if (code !== 0) {
                reject(new Error(`Blender C${start}–C${end} exited with code ${code}\n${recent.join('\n')}`));
            } else {
                resolve();
            }
        });
    });
}

if (!args['pack-only']) {
    try {
        await Promise.all(Array.from({ length: jobs }, (_, index) => {
            const start = 1 + Math.floor(total * index / jobs);
            const end = Math.floor(total * (index + 1) / jobs);
            return bake(start, end);
        }));
    } finally {
        for (const worker of workers) worker.kill();
    }
}
if (!args['raw-only']) {
    const { packCityCharacter } = await import('./library_storage.mjs');
    mkdirSync(output, { recursive: true });
    const textures = path.join(output, 'textures');
    mkdirSync(textures, { recursive: true });
    const items = [];
    for (let entry = 1; entry <= total; entry++) {
        const name = id(entry);
        const receipt = path.join(raw, `${name}.json`);
        if (!existsSync(receipt)) throw new Error(`Missing Blender output for ${name}`);
        const persona = JSON.parse(readFileSync(receipt, 'utf8'));
        const model = packCityCharacter(path.join(raw, `${name}.glb`), output, textures);
        items.push({ ...persona, ...model });
    }
    const catalog = { version: 1, license: 'CC0-1.0', items };
    writeFileSync(path.join(output, 'catalog.json'), JSON.stringify(catalog, null, 2) + '\n');
    const meshoptLicense = readFileSync(new URL('./LICENSE.md', import.meta.resolve('meshoptimizer')), 'utf8').trim();
    const notices = `# City pedestrian library licenses

The GLB models and shared WebP textures are distributed under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Bodies, hairstyles and motions are derived from these Quaternius Standard editions.

- [Universal Base Characters Standard](https://quaternius.itch.io/universal-base-characters)
- [Universal Animation Library Standard](https://quaternius.itch.io/universal-animation-library)
- [Universal Animation Library 2 Standard](https://quaternius.itch.io/universal-animation-library-2)

Body and face changes, new wardrobe meshes and animation retargeting were made for this simulator. The original asset notices and archive hashes are in [UPSTREAM-LICENSE.txt](./UPSTREAM-LICENSE.txt) and [sources.json](./sources.json).

## Meshoptimizer

[Meshoptimizer](https://github.com/zeux/meshoptimizer) encodes the compressed GLB buffers and supplies the runtime decoder. Its MIT notice applies to that software.

${meshoptLicense}
`;
    writeFileSync(path.join(output, 'LICENSES.md'), notices);
    const receipts = path.resolve(here, '../../public/assets/models/people');
    writeFileSync(path.join(output, 'UPSTREAM-LICENSE.txt'), readFileSync(path.join(receipts,'LICENSE.txt')));
    writeFileSync(path.join(output, 'sources.json'), readFileSync(path.join(receipts,'sources.json')));
    process.stdout.write(`Packed ${items.length} city characters in ${output}\n`);
}
