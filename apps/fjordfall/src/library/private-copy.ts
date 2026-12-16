import { decodeBase64Url, toBase64Url } from '@shared/encoding/base64url.ts';
import { Either } from '@shared/resilience/Either.ts';

import { decompressFile } from '../world/storage/compressed-file.ts';
import { readVersionFile, type LibraryVersion } from './library-version.ts';
import { compressedLimit } from './version-sync.ts';

interface SealedCopy {
    readonly code: string;
    readonly documentId: string;
    readonly ciphertext: string;
}

export async function sealCopy(compressed: string, random: Crypto): Promise<SealedCopy> {
    const documentId = toBase64Url(random.getRandomValues(new Uint8Array(18)));
    const secret = random.getRandomValues(new Uint8Array(32));
    const key = await random.subtle.importKey('raw', secret, 'AES-GCM', false, ['encrypt']);
    const iv = random.getRandomValues(new Uint8Array(12));
    const sealed = await random.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(documentId) },
        key,
        new TextEncoder().encode(compressed)
    );
    return {
        code: documentId + '.' + toBase64Url(secret),
        documentId,
        ciphertext: toBase64Url(iv) + '.' + toBase64Url(new Uint8Array(sealed))
    };
}
export async function unsealCopy(code: string, ciphertext: string): Promise<Either<string, LibraryVersion>> {
    const invalid = 'Invalid private code or damaged copy.';
    if (typeof ciphertext !== 'string' || ciphertext.length > 14000) {
        return Either.ofLeft(invalid);
    }
    const [documentId, secret] = code.split('.');
    const [nonce, body, ...extra] = ciphertext.split('.');
    const iv = decodeBase64Url(nonce).right;
    const bytes = body && decodeBase64Url(body).right;
    const raw = decodeBase64Url(secret).right;
    if (extra.length || !bytes || iv?.length !== 12 || raw?.length !== 32) {
        return Either.ofLeft(invalid);
    }
    try {
        const key = await crypto.subtle.importKey('raw', new Uint8Array(raw), 'AES-GCM', false, ['decrypt']);
        const compressed = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: new Uint8Array(iv), additionalData: new TextEncoder().encode(documentId) },
            key,
            new Uint8Array(bytes)
        );
        const file = await decompressFile(new TextDecoder().decode(compressed), compressedLimit);
        return file.right ? readVersionFile(file.right) : Either.ofLeft(invalid);
    }
    catch {
        return Either.ofLeft(invalid);
    }
}
