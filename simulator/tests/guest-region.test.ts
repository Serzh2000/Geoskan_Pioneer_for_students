import { randomUUID } from 'node:crypto';
import { loadGuestRegionLookup, regionFromRecord } from '../server/guest-region.js';
import { GuestSessions } from '../server/guest-sessions.js';

test('регион берётся из подразделения сети, язык и страна не подменяют регион', () => {
    expect(regionFromRecord({ subdivisions: [{ geoname_id: 1, iso_code: 'LEN', names: { ru: 'Ленинградская область', en: 'Leningrad Oblast' } }] }))
        .toBe('Ленинградская область');
    expect(regionFromRecord(null)).toBeNull();
    expect(regionFromRecord({ subdivisions: [] })).toBeNull();
    expect(loadGuestRegionLookup('missing-test-region-file')('127.0.0.1')).toBeNull();
});

test('после смены IP в отчёте обновляется и регион, неизвестная сеть не наследует старую геолокацию', () => {
    const sessions = new GuestSessions(null, ip => ip === '192.0.2.1' ? 'Тестовый регион' : null);
    const sid = randomUUID();
    const batch = (seq: number) => ({ sid, events: [{ seq, name: 'heartbeat' }] });
    sessions.record(batch(1), '192.0.2.1');
    expect(sessions.get(sid)).toMatchObject({ ip: '192.0.2.1', region: 'Тестовый регион' });
    sessions.record(batch(2), '192.0.2.2');
    expect(sessions.get(sid)).toMatchObject({ ip: '192.0.2.2', region: null });
});
