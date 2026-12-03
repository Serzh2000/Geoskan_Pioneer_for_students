import type { Request, RequestHandler } from 'express';

const loopbackAddress = /^(?:(?:::ffff:)?127\.0\.0\.1|::1)$/;
const loopbackHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/i;

export function isTrustedLocalRequest(req: Request, vitePort?: number): boolean {
    // Use the actual peer and Host. Express may derive req.ip, hostname and protocol from proxy headers.
    const host = req.get('host') ?? '';
    const authority = loopbackHost.exec(host);
    if (!loopbackAddress.test(req.socket.remoteAddress ?? '') ||
        !authority || Number(authority[1] ?? 80) !== req.socket.localPort) return false;
    if (Object.keys(req.headers).some((name) =>
        name === 'forwarded' || name === 'via' || name === 'x-real-ip' || name.startsWith('x-forwarded-')
    )) return false;

    const allowedOrigins = [new URL(`http://${host}`).origin];
    if (vitePort !== undefined) {
        // Vite's changeOrigin proxy replaces Host with the API's authority, but leaves Origin intact.
        allowedOrigins.push(`http://127.0.0.1:${vitePort}`, `http://localhost:${vitePort}`, `http://[::1]:${vitePort}`);
    }

    const origin = req.get('origin');
    const referer = req.get('referer');
    if (origin !== undefined && !allowedOrigins.includes(origin)) return false;
    if (referer !== undefined && (!URL.canParse(referer) || !allowedOrigins.includes(new URL(referer).origin))) return false;

    const readOnly = req.method === 'GET' || req.method === 'HEAD';
    const fetchSite = req.get('sec-fetch-site');
    if (fetchSite !== undefined && fetchSite !== 'same-origin' && !(readOnly && fetchSite === 'none')) return false;
    if (readOnly || origin !== undefined) return true;

    // Native clients (including the Python bridge) omit Origin. Their writes must use a
    // non-simple content type that a cross-origin browser request cannot send without preflight.
    return fetchSite === undefined &&
        Boolean(req.is(['application/json', 'application/octet-stream']));
}

export function requireLocalAccess(options: {
    enabled: boolean;
    vitePort?: number;
    disabledError: string;
}): RequestHandler {
    return (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (!options.enabled) {
            res.status(403).json({ ok: false, code: 'LOCAL_API_DISABLED', error: options.disabledError });
        } else if (!isTrustedLocalRequest(req, options.vitePort)) {
            res.status(403).json({ ok: false, code: 'LOCAL_ACCESS_REQUIRED', error: 'Доступ разрешён только при открытии симулятора на этом компьютере.' });
        } else {
            next();
        }
    };
}
