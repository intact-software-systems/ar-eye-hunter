import { isBase64UrlOfByteLength } from '../encoding/base64url.ts';
import { decodeEcdsaP256PublicJwk, ECDSA_P256_KEY_ID_BYTES, type SigningKeyPair } from './ecdsa-p256-signature.ts';

/**
 * A session pair as another page or the browser's storage handed it over, structured-cloned: a P-256 private key that
 * signs, its public JWK and a key id; `undefined` for anything else.
 */
export function decodeSigningKeyPair(value: unknown): SigningKeyPair | undefined {
    if (typeof value !== 'object' || value === null) {
        return undefined;
    }
    const keyPair = value as Partial<SigningKeyPair>;
    const publicJwk = decodeEcdsaP256PublicJwk(keyPair.publicJwk).right;
    if (
        !isEcdsaP256SigningKey(keyPair.privateKey) ||
        typeof keyPair.keyId !== 'string' ||
        !isBase64UrlOfByteLength(keyPair.keyId, ECDSA_P256_KEY_ID_BYTES) ||
        publicJwk === undefined
    ) {
        return undefined;
    }
    return { privateKey: keyPair.privateKey, publicJwk, keyId: keyPair.keyId };
}

function isEcdsaP256SigningKey(key: unknown): key is CryptoKey {
    return key instanceof CryptoKey &&
        key.type === 'private' &&
        key.algorithm.name === 'ECDSA' &&
        (key.algorithm as EcKeyAlgorithm).namedCurve === 'P-256' &&
        key.usages.includes('sign');
}
