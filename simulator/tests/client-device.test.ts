import { describe, expect, test } from '@jest/globals';
import { clientDevice } from '../server/client-device.js';

describe('Device labels on a visit', () => {
    test.each([
        ['Windows NT 10.0 Chrome/140.1 Safari/537.36 Edg/140.2', 'Microsoft Edge 140', 'Windows', 'Компьютер'],
        ['Linux; Android 10 Chrome/140.0 YaBrowser/25.0 Mobile Safari/537.36', 'Яндекс Браузер 25', 'Android', 'Телефон'],
        ['iPhone; like Mac OS X CriOS/142.0 Mobile Safari/604.1', 'Chrome 142', 'iOS', 'Телефон'],
        ['iPad; like Mac OS X Version/18.3 Mobile/12 Safari/605.1', 'Safari 18', 'iPadOS', 'Планшет'],
        ['Linux; x86_64 Firefox/140.1', 'Firefox 140', 'Linux', 'Компьютер']
    ])('identifies %s', (ua, browser, os, deviceType) => {
        const device = clientDevice({ 'user-agent': ua, 'accept-language': 'ru-RU,ru;q=0.9,en;q=0.7' }, { width: 801, height: 844 });
        expect(device).toEqual({ browser, os, deviceType, language: 'ru-RU', viewport: '801 × 844' });
    });

    test('does not copy private header values or arbitrary viewport data', () => {
        expect(clientDevice({ 'user-agent': 'school-device-234', 'accept-language': 'ru-private-secret' },
            { width: 4096, height: 'password' })).toEqual({ browser: null, os: null, deviceType: null, language: null });
        expect(clientDevice({}, { width: 1e20, height: 884 })).not.toHaveProperty('viewport');
        expect(clientDevice({ 'sec-ch-ua': '"Brave";v="112"', 'sec-ch-ua-platform': '"Android"', 'sec-ch-ua-mobile': '?1' }))
            .toMatchObject({ browser: 'Brave', deviceType: 'Телефон', os: 'Android' });
    });
});
