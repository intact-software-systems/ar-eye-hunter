import { createHmac, timingSafeEqual } from 'node:crypto';

import { decodeBase64Any, toBase64Url } from '@shared/encoding/base64url.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    decodeJsonWireValue,
    type JsonWireObject,
    type JsonWireValue
} from '../rallar-system/protocol/json-wire-identity.ts';

export type SignedJsonTokenRefusal = 'missing-token' | 'missing-secret' | 'malformed' | 'bad-signature';

interface DecodedSignedJsonToken {
    readonly unsignedToken: string;
    readonly header: JsonWireValue;
    readonly claims: JsonWireValue;
    readonly signature: Uint8Array;
}

const HEADER = { alg: 'HS256', typ: 'JWT' } as const;
const TOKEN_ID_BYTES = 16;

/** Signs the claims as an HS256 JSON web token. The claims must name their own audience, which the reader checks. */
export function signJsonToken(claims: object, secret: string): string {
    const signingSecret = secret.trim();
    if (signingSecret.length === 0) {
        throw new TypeError('A token needs a signing secret.');
    }
    const unsignedToken = `${toBase64UrlJson(HEADER)}.${toBase64UrlJson(claims)}`;
    return `${unsignedToken}.${toBase64Url(computeSignature(unsignedToken, signingSecret))}`;
}

/** The claims of a token this secret signed. Whom the token is for and until when is the caller's check. */
export function decodeSignedJsonToken(
    token: string | undefined,
    secret: string | undefined
): Either<SignedJsonTokenRefusal, JsonWireValue> {
    const presentedToken = token?.trim();
    if (!presentedToken) {
        return Either.ofLeft('missing-token');
    }
    const signingSecret = secret?.trim();
    if (!signingSecret) {
        return Either.ofLeft('missing-secret');
    }
    const decoded = decodeTokenParts(presentedToken);
    if (decoded === undefined || !isTokenHeader(decoded.header)) {
        return Either.ofLeft('malformed');
    }
    const signature = computeSignature(decoded.unsignedToken, signingSecret);
    return decoded.signature.length === signature.length && timingSafeEqual(decoded.signature, signature)
        ? Either.ofRight(decoded.claims)
        : Either.ofLeft('bad-signature');
}

export function createRandomTokenId(): string {
    return toBase64Url(crypto.getRandomValues(new Uint8Array(TOKEN_ID_BYTES)));
}

export function isJsonWireObjectWithKeys(
    value: JsonWireValue,
    expectedKeys: readonly string[]
): value is JsonWireObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value) &&
        Object.keys(value).length === expectedKeys.length &&
        expectedKeys.every((key) => Object.hasOwn(value, key));
}

function decodeTokenParts(token: string): DecodedSignedJsonToken | undefined {
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
        return undefined;
    }
    const [encodedHeader, encodedClaims, encodedSignature] = parts;
    const header = decodeBase64Any(encodedHeader).right;
    const claims = decodeBase64Any(encodedClaims).right;
    const signature = decodeBase64Any(encodedSignature).right;
    if (header === undefined || claims === undefined || signature === undefined) {
        return undefined;
    }
    try {
        return {
            unsignedToken: `${encodedHeader}.${encodedClaims}`,
            header: decodeTokenJson(header),
            claims: decodeTokenJson(claims),
            signature
        };
    }
    catch (_error) {
        return undefined;
    }
}

function computeSignature(unsignedToken: string, secret: string): Uint8Array {
    return createHmac('sha256', secret).update(unsignedToken, 'utf8').digest();
}

function toBase64UrlJson(value: object): string {
    return toBase64Url(new TextEncoder().encode(JSON.stringify(value)));
}

function decodeTokenJson(bytes: Uint8Array): JsonWireValue {
    return decodeJsonWireValue(JSON.parse(new TextDecoder().decode(bytes)), 'Signed token JSON');
}

function isTokenHeader(value: JsonWireValue): boolean {
    return isJsonWireObjectWithKeys(value, ['alg', 'typ']) && value.alg === HEADER.alg && value.typ === HEADER.typ;
}
