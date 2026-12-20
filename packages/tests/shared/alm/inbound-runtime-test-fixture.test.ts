import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    ROOM_PUBLICATION_CRYPTO,
    SLOW_SIGN_MS,
    toSlowlySigningPublicationCrypto,
    type AvailablePublicationCrypto
} from '../signature/publication-crypto-fixtures.ts';
import {
    advanceSettlingReceiptSignatures,
    InboundTestReceiptSignatures,
    RECEIPT_SIGNATURE_STEP_MS
} from './inbound-runtime-test-fixture.ts';

const SIGNED_BYTES = new Uint8Array([1, 2, 3]);

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
});

afterEach(() => {
    vi.useRealTimers();
});

function sign(crypto: AvailablePublicationCrypto): Promise<ArrayBuffer> {
    return crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, crypto.keyPair.privateKey, SIGNED_BYTES);
}

describe('advanceSettlingReceiptSignatures', () => {
    it('advancing by 0 runs the timers due now and waits for the signatures they start', async () => {
        const signatures = new InboundTestReceiptSignatures();
        const crypto = signatures.toObservedPublicationCrypto(toSlowlySigningPublicationCrypto(ROOM_PUBLICATION_CRYPTO, SLOW_SIGN_MS));
        let signed = false;
        setTimeout(() => {
            void sign(crypto).then(() => {
                signed = true;
            });
        }, 0);

        await advanceSettlingReceiptSignatures(signatures, 0, RECEIPT_SIGNATURE_STEP_MS);

        expect(signed).toBe(true);
    });

    it('refuses a negative advance, naming it', async () => {
        await expect(advanceSettlingReceiptSignatures(new InboundTestReceiptSignatures(), -1, RECEIPT_SIGNATURE_STEP_MS)).rejects.toThrow('-1');
    });

    it('refuses a step that is not positive, naming it', async () => {
        await expect(advanceSettlingReceiptSignatures(new InboundTestReceiptSignatures(), 0, 0)).rejects.toThrow('stepMs 0');
    });

    it('fails a step whose settled signatures keep starting others, rather than waiting without a bound', async () => {
        const signatures = new InboundTestReceiptSignatures();
        const crypto = signatures.toObservedPublicationCrypto(ROOM_PUBLICATION_CRYPTO);
        // Ends of itself well past the bound, so a helper without one returns instead of spinning.
        let remaining = 1_000;
        const signAgain = (): void => {
            remaining -= 1;
            if (remaining > 0) {
                void sign(crypto).then(signAgain);
            }
        };
        signAgain();

        await expect(advanceSettlingReceiptSignatures(signatures, RECEIPT_SIGNATURE_STEP_MS, RECEIPT_SIGNATURE_STEP_MS)).rejects.toThrow('still pending');
        // The chain stops with the test, so no signature outlives it.
        remaining = 0;
        await signatures.settle();
    });
});
