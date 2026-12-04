import { isIP } from 'node:net';

export function sourceHost(raw: unknown): string | null {
    if (typeof raw !== 'string' || !raw || raw.length > 253 || /[/?#@\\\s]/.test(raw)) return null;
    try { return new URL('https://' + raw).hostname || null; } catch { return null; }
}

/** Pass only the address resolved by Express using the deployment's proxy trust setting. */
export function clientAddress(address: string | undefined): string | null {
    return address && isIP(address) ? address.replace(/^::ffff:(?=\d+\.)/i, '') : null;
}
