import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import ts from 'typescript';

// Run the fixed-step model and Jest's audit without a browser: node tools/check-kudrovo-behavior-seeds.mjs [seed ...]
registerHooks({
    resolve(specifier, context, next) {
        if (specifier.startsWith('.') && specifier.endsWith('.js') && context.parentURL?.endsWith('.ts')) {
            const source = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL);
            if (existsSync(source)) return next(source.href, context);
        }
        return next(specifier, context);
    },
    load(url, context, next) {
        if (url.endsWith('/behavior-pilot.json')) return { format: 'module', source: 'export default ' + readFileSync(new URL(url), 'utf8'), shortCircuit: true };
        if (url.endsWith('.ts')) {
            const compilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext };
            return { format: 'module', source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
        }
        return next(url, context);
    },
});

const defaults = [0, 1, 2, 3, 5, 7, 11, 13, 17, 19, 34, 35, 97, 255, 1024, 1729, 4417, 65535, 65536, 325181, 0x3fffffff, 0x7fffffff, 0x80000000, 0xffffffff];
const requested = process.argv.slice(2).map(Number);
if (requested.some(seed => !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)) throw new Error('Seed must be a 32-bit unsigned integer');
const { auditPilotSeed } = await import('../tests/helpers/kudrovo-pilot-seed-audit.ts');
const seeds = requested.length ? requested : defaults;
let passed = 0;
for (const seed of seeds) {
    try {
        const audit = auditPilotSeed(seed, 600);
        if (audit.crossed !== 4 || !audit.crossedOnClearance || !audit.queuedCar || !audit.carsPassed || !audit.carsStopped ||
            !['walk', 'run', 'idle', 'talk', 'phone', 'sit'].every(clip => audit.clips.includes(clip))) {
            throw new Error(`Missing activity or signal coverage in ${JSON.stringify(audit)}`);
        }
        console.log(JSON.stringify(audit));
        passed++;
    } catch (error) {
        console.error(`Seed ${seed}: ${error instanceof Error ? error.message : error}`);
    }
}
console.log(`${passed}/${seeds.length} seeds passed 600 s`);
if (passed !== seeds.length) process.exitCode = 1;
