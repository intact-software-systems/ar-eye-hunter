import type { ApiJsonValue } from '../api-json-value.ts';

const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Twelve independent base-32 symbols can be copied or typed on the receiving device. */
export function createGuestTransferCode(): string {
    return Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => alphabet[byte & 31]).join('');
}

export function isGuestTransferCode(value: ApiJsonValue | undefined): value is string {
    return typeof value === 'string' && value.length === 12 && /^[0-9A-HJKMNP-TV-Z]+$/.test(value);
}
