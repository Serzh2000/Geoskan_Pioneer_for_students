import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

export const hasBundledPyodide = existsSync('static/vendor/pyodide/pyodide.mjs');

export function runBundledPyodide(source: string, packages: string[] = []): { result: string; output: string[] } {
    const program = [
        "import { readFileSync } from 'node:fs';",
        "import { resolve, join } from 'node:path';",
        "import { createRequire } from 'node:module';",
        "import { loadPyodide } from './static/vendor/pyodide/pyodide.mjs';",
        "globalThis.require = createRequire(import.meta.url);",
        "globalThis.__dirname = resolve('static/vendor/pyodide');",
        "globalThis.__filename = join(__dirname, 'pyodide.asm.js');",
        "try {",
        "    const { source, packages } = JSON.parse(readFileSync(0, 'utf8'));",
        "    const pyodide = await loadPyodide({ indexURL: __dirname });",
        "    if (packages.length) await pyodide.loadPackage(packages);",
        "    const output = [];",
        "    pyodide.setStdout({ batched: (line) => output.push(line) });",
        "    const result = String(pyodide.runPython(source));",
        "    console.log(JSON.stringify({ result, output }));",
        "} catch (error) {",
        "    console.error(error.message);",
        "    process.exitCode = 1;",
        "}"
    ].join('\n');
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', program], {
        input: JSON.stringify({ source, packages }), encoding: 'utf8', timeout: 20_000
    });
    return JSON.parse(output.trimEnd().split('\n').at(-1)!);
}
