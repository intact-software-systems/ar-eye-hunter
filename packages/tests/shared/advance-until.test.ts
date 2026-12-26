import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { advanceSettlingWebCrypto, drainUntil, waitRealTime } from './advance-until.ts';
import { holdWebCryptoOperation, settlePendingWebCrypto } from './pending-web-crypto.ts';
import { ROOM_PUBLICATION_CRYPTO, SLOW_SIGN_MS, toSlowlySigningPublicationCrypto } from './signature/publication-crypto-fixtures.ts';

const BYTES = new Uint8Array([1, 2, 3]);
const { subtle, keyPair } = ROOM_PUBLICATION_CRYPTO;
const ECDSA = { name: 'ECDSA', hash: 'SHA-256' };
const { publicKey } = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
const SIGNATURE = await subtle.sign(ECDSA, keyPair.privateKey, BYTES);
/** So long an operation that no number of turns a helper gives without waiting for it outlasts it. */
const MANY_BYTES = new Uint8Array(64 * 1_024 * 1_024);

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
});

afterEach(() => {
    vi.useRealTimers();
});

describe('advanceSettlingWebCrypto', () => {
    it.each([
        { operation: 'digest', start: () => subtle.digest('SHA-256', MANY_BYTES) },
        { operation: 'verify', start: () => subtle.verify(ECDSA, publicKey, SIGNATURE, MANY_BYTES) },
        { operation: 'sign', start: () => subtle.sign(ECDSA, keyPair.privateKey, MANY_BYTES) },
        {
            operation: 'late signature of a slow signer',
            start: () => toSlowlySigningPublicationCrypto(ROOM_PUBLICATION_CRYPTO, SLOW_SIGN_MS).subtle.sign(ECDSA, keyPair.privateKey, BYTES)
        }
    ])('advancing by 0 runs the timers due now and waits for the $operation they start', async ({ start }) => {
        let isSettled = false;
        setTimeout(() => {
            void start().then(() => {
                isSettled = true;
            });
        }, 0);

        await advanceSettlingWebCrypto(0);

        expect(isSettled).toBe(true);
    });

    it('lets a timer that an operation arms late run at its own time', async () => {
        const startedAtMs = Date.now();
        let ranAfterMs: number | undefined;
        void subtle.digest('SHA-256', MANY_BYTES).then(() =>
            setTimeout(() => {
                ranAfterMs = Date.now() - startedAtMs;
            }, 1_000)
        );

        await advanceSettlingWebCrypto(10_000);

        expect(ranAfterMs).toBeLessThanOrEqual(1_250);
    });

    it('refuses a negative advance, naming it', async () => {
        await expect(advanceSettlingWebCrypto(-1)).rejects.toThrow('-1');
    });

    it('fails a step whose settled operations keep starting others, rather than waiting without a bound', async () => {
        // Ends of itself well past the bound, so a helper without one returns instead of spinning.
        let remaining = 1_000;
        const startAgain = (): void => {
            remaining -= 1;
            if (remaining > 0) {
                void subtle.digest('SHA-256', BYTES).then(startAgain);
            }
        };
        startAgain();

        await expect(advanceSettlingWebCrypto(1)).rejects.toThrow('still pending');
        // The chain stops with the test, so no operation outlives it.
        remaining = 0;
        await settlePendingWebCrypto();
    });
});

describe('drainUntil', () => {
    it('spends no cycle of its budget on a turn that waited for WebCrypto', async () => {
        let isDone = false;
        const startLate = async (): Promise<void> => {
            for (let operation = 0; operation < 5; operation += 1) {
                await holdWebCryptoOperation(waitRealTime(SLOW_SIGN_MS));
            }
            isDone = true;
        };
        void startLate();

        await drainUntil(() => isDone, 1);

        expect(isDone).toBe(true);
    });

    it('gives up after its cycles when nothing is pending', async () => {
        let looks = 0;

        await drainUntil(() => {
            looks += 1;
            return false;
        }, 3);

        expect(looks).toBe(3);
    });
});
