import { createSigningKeyPair, type SignatureFailure } from './ecdsa-p256-signature.ts';
import type { PublicationCrypto } from './publication-crypto.ts';
import type { PublicationKeyStore } from './publication-key-store.ts';

export interface ReadOrCreatePublicationCryptoInput {
    readonly subtle: SubtleCrypto | undefined;
    readonly store: PublicationKeyStore;
    readonly sessionId: string;
}

/**
 * The session's one key pair over the page's WebCrypto: the pair the session's pages already hold, or a new pair
 * offered to them, which answers the pair the session settles on.
 */
export async function readOrCreatePublicationCrypto(
    input: ReadOrCreatePublicationCryptoInput
): Promise<PublicationCrypto> {
    const { subtle } = input;
    if (subtle === undefined) {
        return writeSigningUnavailableWarning('subtle-unavailable');
    }
    const stored = await input.store.read(input.sessionId);
    if (stored !== null) {
        return { kind: 'available', subtle, keyPair: stored };
    }
    return await (await createSigningKeyPair(subtle)).fold<Promise<PublicationCrypto>>(
        async (failure) => writeSigningUnavailableWarning(failure.kind),
        async (keyPair) => ({ kind: 'available', subtle, keyPair: await input.store.write(input.sessionId, keyPair) })
    );
}

/** Warns why the page cannot sign, and returns the crypto that says so. */
function writeSigningUnavailableWarning(reason: SignatureFailure['kind']): PublicationCrypto {
    console.warn(`Publication signing is unavailable: ${reason}.`);
    return { kind: 'unavailable', reason };
}
