import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';
import type { Plugin } from 'vite';

/** GLB image URIs resolve relative to the model. Version the bundle directory as a unit. */
export function cityPedestrianAssets(project: string): Plugin {
    const root = path.join(project, 'public/assets/models/people/city');
    let directory = 'assets/models/people/city';
    let assets: { file: string; data: Buffer }[] = [];
    return {
        name: 'city-pedestrian-assets',
        config(config, { command }) {
            if (command === 'build') {
                const files = globSync('**/*.{glb,webp,json,md,txt}', { cwd: root, nodir: true, posix: true }).sort();
                if (!files.includes('catalog.json')) throw new Error('Missing city pedestrian catalog');
                const hash = createHash('sha256');
                assets = files.map(file => {
                    const data = readFileSync(path.join(root, file));
                    hash.update(file).update('\0').update(createHash('sha256').update(data).digest());
                    return { file, data };
                });
                directory = 'assets/city-people-' + hash.digest('hex').slice(0, 16);
            }
            return { define: { __CITY_PEOPLE_PATH__: JSON.stringify((config.base || '/').replace(/\/$/, '') + '/' + directory) } };
        },
        generateBundle() {
            for (const { file, data } of assets) this.emitFile({ type: 'asset', fileName: directory + '/' + file, source: data });
            assets = [];
        }
    };
}
