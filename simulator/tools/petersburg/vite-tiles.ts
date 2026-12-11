import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/** Tile lookup is numeric. Keep thousands of per-file URL modules out of the development and release entry points. */
export function petersburgTiles(project: string): Plugin {
    const source = path.join(project, 'public/assets/maps/petersburg/city/tiles');
    let directory = 'assets/maps/petersburg/city/tiles';
    let files: string[] = [];
    return {
        name: 'petersburg-city-tiles',
        config(config, { command }) {
            if (command === 'build') {
                files = readdirSync(source).filter(name => /^-?\d+_-?\d+\.json\.gz$/.test(name)).sort();
                const hash = createHash('sha256');
                for (const name of files) hash.update(name).update('\0').update(readFileSync(path.join(source, name)));
                directory = 'assets/petersburg-' + hash.digest('hex').slice(0, 16);
            }
            return { define: { __PETERSBURG_TILES__: JSON.stringify((config.base || '/').replace(/\/$/, '') + '/' + directory) } };
        },
        generateBundle() {
            for (const name of files) this.emitFile({
                type: 'asset', fileName: directory + '/' + name, source: readFileSync(path.join(source, name))
            });
        }
    };
}
