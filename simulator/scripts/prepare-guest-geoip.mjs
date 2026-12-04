// Server-side data only. The archive contains a range database, never any visitor requests.
import { createWriteStream, existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { Reader } from 'mmdb-lib';

const output = fileURLToPath(new URL('../dist/geoip/dbip-city-lite.mmdb', import.meta.url));
const systemFiles = ['/usr/share/GeoIP/GeoLite2-City.mmdb', '/var/lib/GeoIP/GeoLite2-City.mmdb'];
if ((process.env.GEOIP_CITY_DB && existsSync(process.env.GEOIP_CITY_DB)) || systemFiles.some(file => existsSync(file))) process.exit(0);

const date = new Date();
const month = date.toISOString().slice(0, 7);
const cacheRoot = join(process.env.XDG_CACHE_HOME || process.env.LOCALAPPDATA || join(homedir(), '.cache'), 'pioneer', 'geoip');
const cache = join(cacheRoot, month + '.mmdb');
const temp = cache + '.' + process.pid;
try {
    await mkdir(cacheRoot, { recursive: true, mode: 0o700 });
    if (!existsSync(cache)) {
        const url = `https://download.db-ip.com/free/dbip-city-lite-${month}.mmdb.gz`;
        const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
        if (!response.ok || !response.body) throw new Error('HTTP ' + response.status);
        await pipeline(response.body, createGunzip(), createWriteStream(temp, { flags: 'wx', mode: 0o600 }));
        const { metadata } = new Reader(await readFile(temp));
        if (!metadata.databaseType.toLowerCase().includes('city')) throw new Error('Неизвестный тип геобазы');
        await rename(temp, cache);
    }
    await mkdir(dirname(output), { recursive: true });
    await copyFile(cache, output + '.' + process.pid);
    await chmod(output + '.' + process.pid, 0o644);
    await rename(output + '.' + process.pid, output);
    console.log('[geoip] База регионов DB-IP City Lite готова, выпуск ' + month);
} catch (error) {
    console.warn('[geoip] База регионов недоступна: ' + error.message);
} finally {
    await Promise.all([rm(temp, { force: true }), rm(output + '.' + process.pid, { force: true })]);
}
