import type { GroupPresencePublicationKey } from '@shared/api/group-types.ts';
import { createSigningKeyPair } from '@shared/signature/ecdsa-p256-signature.ts';
import type { PublicationCrypto } from '@shared/signature/publication-crypto.ts';

import { waitRealTime } from '../advance-until.ts';
import { holdWebCryptoOperation } from '../pending-web-crypto.ts';

export type AvailablePublicationCrypto = Extract<PublicationCrypto, { kind: 'available'; }>;

export const UNAVAILABLE_PUBLICATION_CRYPTO: PublicationCrypto = { kind: 'unavailable', reason: 'subtle-unavailable' };

/** A page key over the test runtime's WebCrypto, fresh per call as a page's is. */
export async function createAvailablePublicationCryptoFixture(): Promise<AvailablePublicationCrypto> {
    const subtle = globalThis.crypto.subtle;
    return (await createSigningKeyPair(subtle)).fold(
        (failure) => {
            throw new Error(failure.message);
        },
        (keyPair) => ({ kind: 'available', subtle, keyPair })
    );
}

/**
 * The page key the RTC fixtures hand their origin and register for every room session, so each recipient a `receiver`
 * or `leader` receipt counts is keyed.
 */
export const ROOM_PUBLICATION_CRYPTO: AvailablePublicationCrypto = await createAvailablePublicationCryptoFixture();

export const ROOM_PUBLICATION_KEY: GroupPresencePublicationKey = {
    keyId: ROOM_PUBLICATION_CRYPTO.keyPair.keyId,
    publicJwk: ROOM_PUBLICATION_CRYPTO.keyPair.publicJwk
};

/** `crypto` whose WebCrypto signs with `sign`; every other operation is the page's own. */
export function toPublicationCryptoSigningWith(
    crypto: AvailablePublicationCrypto,
    sign: SubtleCrypto['sign']
): AvailablePublicationCrypto {
    const subtle = new Proxy(crypto.subtle, {
        get(target, property) {
            if (property === 'sign') {
                return sign;
            }
            const member = Reflect.get(target, property);
            return typeof member === 'function' ? member.bind(target) : member;
        }
    });
    return { ...crypto, subtle };
}

/**
 * How late a slow signer's signatures settle, in real time: longer than the event-loop turns any fixture's drain or
 * advance gives, as WebCrypto signs on no turn of the event loop, late on a loaded machine.
 */
export const SLOW_SIGN_MS = 20;

/** `crypto` whose every signature settles `milliseconds` of real time late, as WebCrypto does on a loaded machine. */
export function toSlowlySigningPublicationCrypto(crypto: AvailablePublicationCrypto, milliseconds: number): AvailablePublicationCrypto {
    // The wait comes before WebCrypto is called, so it is held here: a late signature is pending from its start.
    return toPublicationCryptoSigningWith(
        crypto,
        (algorithm, key, data) => holdWebCryptoOperation(waitRealTime(milliseconds).then(() => crypto.subtle.sign(algorithm, key, data)))
    );
}
