import { describe, expect, it } from 'vitest';

import { createSimulatedCrypto } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-crypto.ts';

describe('the simulated WebCrypto', () => {
    it('verifies an HMAC signature as it verifies one of a key pair', async () => {
        const { subtle } = createSimulatedCrypto(() => 0.5);
        const algorithm = { name: 'HMAC', hash: 'SHA-256' };
        const key = await subtle.importKey('raw', new Uint8Array(32), algorithm, false, ['sign', 'verify']);
        const text = new TextEncoder().encode('signed');

        const signature = await subtle.sign('HMAC', key, text);

        expect(await crypto.subtle.verify('HMAC', key, signature, text)).toBe(true);
        expect(await subtle.verify('HMAC', key, signature, text)).toBe(true);
        expect(await subtle.verify('HMAC', key, signature, new TextEncoder().encode('other'))).toBe(false);
    });
});
