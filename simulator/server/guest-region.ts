import { resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { Reader, type CityResponse } from 'mmdb-lib';

/** Location of the network, as reported by the server's local GeoIP City database. */
export function regionFromRecord(record: CityResponse | null): string | null {
    const subdivision = record?.subdivisions?.[0];
    return subdivision?.names?.ru || subdivision?.names?.en ||
        (subdivision?.iso_code && record?.country?.iso_code ? `${record.country.iso_code}-${subdivision.iso_code}` : null);
}

let installedReader: { file: string; reader: Reader<CityResponse> } | undefined;

export function loadGuestRegionLookup(database = process.env.GEOIP_CITY_DB) {
    const file = database || ['/usr/share/GeoIP/GeoLite2-City.mmdb', '/var/lib/GeoIP/GeoLite2-City.mmdb', resolve('dist/geoip/dbip-city-lite.mmdb')]
        .find(candidate => existsSync(candidate));
    let unavailable = !file;
    return (ip: string): string | null => {
        if (!file || unavailable || ip === '::1' || ip.startsWith('127.')) return null;
        if (installedReader?.file !== file) {
            try {
                installedReader = { file, reader: new Reader<CityResponse>(readFileSync(file)) };
            } catch {
                unavailable = true;
                console.warn('[guest-sessions] Не удалось открыть локальную базу регионов GeoIP.');
                return null;
            }
        }
        try { return regionFromRecord(installedReader.reader.get(ip)); } catch { return null; }
    };
}
