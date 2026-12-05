import type { IncomingHttpHeaders } from 'node:http';

export type ClientDevice = {
    browser: string | null;
    os: string | null;
    deviceType: string | null;
    language: string | null;
    viewport?: string;
};

// Chromium-based browsers often include Chrome and Safari tokens as well.
const browsers: [string, RegExp][] = [
    ['Яндекс Браузер', /\bYaBrowser\/(\d{1,4})/i],
    ['Microsoft Edge', /\b(?:Edg|Edge|EdgA|EdgiOS)\/(\d{1,4})/i],
    ['Opera', /\b(?:OPR|OPiOS)\/(\d{1,4})/i],
    ['Samsung Internet', /\bSamsungBrowser\/(\d{1,4})/i],
    ['Firefox', /\b(?:Firefox|FxiOS)\/(\d{1,4})/i],
    ['Android WebView', /; wv\).*?\bChrome\/(\d{1,4})/i],
    ['Chromium', /\bChromium\/(\d{1,4})/i],
    ['Chrome', /\b(?:Chrome|CriOS|HeadlessChrome)\/(\d{1,4})/i],
    ['Safari', /\bVersion\/(\d{1,4}).*\bSafari\//i]
];

function browser(ua: string, hints: string): string | null {
    if (/"Brave";v=/i.test(hints)) return 'Brave';
    for (const [name, pattern] of browsers) {
        const match = pattern.exec(ua);
        if (match) return name + ' ' + match[1];
    }
    const hint = /"(Google Chrome|Microsoft Edge|Chromium)";v="(\d{1,4})"/.exec(hints);
    return hint ? hint[1] + ' ' + hint[2] : null;
}

function platform(ua: string): string | null {
    if (/iPad/i.test(ua)) return 'iPadOS';
    if (/iPhone|iPod|\biOS\b/i.test(ua)) return 'iOS';
    if (/Android/i.test(ua)) return 'Android';
    if (/CrOS|Chrome OS/i.test(ua)) return 'ChromeOS';
    if (/Windows/i.test(ua)) return 'Windows';
    if (/Macintosh|Mac OS X|macOS/i.test(ua)) return 'macOS';
    if (/Linux/i.test(ua)) return 'Linux';
    return null;
}

function category(os: string | null, ua: string, mobile: string): string | null {
    if (os === 'iPadOS' || /Tablet/i.test(ua)) return 'Планшет';
    if (mobile === '?1' || /Mobile|iPhone|iPod/i.test(ua)) return 'Телефон';
    if (os === 'Android' && ua) return 'Планшет';
    if (os && os !== 'iOS' && os !== 'Android') return 'Компьютер';
    return null;
}

function dimension(n: unknown): n is number {
    return typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 32768;
}

/** Return only recognized labels and the primary language. Never persist the full headers. */
export function clientDevice(headers: IncomingHttpHeaders, viewport?: unknown): ClientDevice {
    const ua = (headers['user-agent'] ?? '').slice(0, 1024);
    const os = platform(ua) ?? platform(String(headers['sec-ch-ua-platform'] ?? ''));
    const first = headers['accept-language']?.split(/[,;]/, 1)[0].trim() ?? '';
    const code = /^([a-z]{2,3})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?$/i.exec(first);
    const device: ClientDevice = {
        browser: browser(ua, String(headers['sec-ch-ua'] ?? '').slice(0, 512)),
        os, deviceType: category(os, ua, String(headers['sec-ch-ua-mobile'] ?? '')),
        language: code ? first : null
    };
    if (viewport && typeof viewport === 'object' && 'width' in viewport && 'height' in viewport
        && dimension(viewport.width) && dimension(viewport.height)) {
        device.viewport = viewport.width + ' × ' + viewport.height;
    }
    return device;
}
