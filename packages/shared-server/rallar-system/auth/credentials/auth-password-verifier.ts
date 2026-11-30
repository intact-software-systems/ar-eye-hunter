export const AUTH_PASSWORD_ALGORITHM = 'pbkdf2-sha256';
/** The OWASP Password Storage Cheat Sheet count for PBKDF2-HMAC-SHA256, checked on 2026-11-30. */
export const AUTH_PASSWORD_ITERATIONS = 600_000;

const AUTH_PASSWORD_HASH_BITS = 256;
const AUTH_PASSWORD_SALT_BYTES = 16;

/** A stored verifier records its own count, so one derived at an older count still verifies. */
export interface AuthPasswordVerifier {
    readonly passwordHash: string;
    readonly passwordSalt: string;
    readonly passwordAlgorithm: typeof AUTH_PASSWORD_ALGORITHM;
    readonly passwordIterations: number;
}

export function computeAuthPasswordVerifierNeedsUpgrade(
    verifier: Pick<AuthPasswordVerifier, 'passwordIterations'>
): boolean {
    return verifier.passwordIterations < AUTH_PASSWORD_ITERATIONS;
}

export async function createAuthPasswordVerifier(password: string, salt: Uint8Array): Promise<AuthPasswordVerifier> {
    const hash = await deriveAuthPasswordHash(password, salt, AUTH_PASSWORD_ITERATIONS);
    return {
        passwordHash: toBase64(hash),
        passwordSalt: toBase64(salt),
        passwordAlgorithm: AUTH_PASSWORD_ALGORITHM,
        passwordIterations: AUTH_PASSWORD_ITERATIONS
    };
}

export function createRandomAuthPasswordSalt(): Uint8Array {
    return crypto.getRandomValues(new Uint8Array(AUTH_PASSWORD_SALT_BYTES));
}

/** A seeded salt lets a replayed registration derive the same verifier its reservation holds. */
export async function toSeededAuthPasswordSalt(seed: string): Promise<Uint8Array> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed));
    return new Uint8Array(digest.slice(0, AUTH_PASSWORD_SALT_BYTES));
}

export async function verifyAuthUserPassword(password: string, verifier: AuthPasswordVerifier): Promise<boolean> {
    if (verifier.passwordAlgorithm !== AUTH_PASSWORD_ALGORITHM) {
        return false;
    }
    const actualHash = await deriveAuthPasswordHash(
        password,
        fromBase64(verifier.passwordSalt),
        verifier.passwordIterations
    );
    return constantTimeBytesEqual(actualHash, fromBase64(verifier.passwordHash));
}

async function deriveAuthPasswordHash(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
    const keyMaterial = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(password),
        'PBKDF2',
        false,
        ['deriveBits']
    );
    const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt: toArrayBuffer(salt), iterations },
        keyMaterial,
        AUTH_PASSWORD_HASH_BITS
    );
    return new Uint8Array(bits);
}

function constantTimeBytesEqual(left: Uint8Array, right: Uint8Array): boolean {
    if (left.length !== right.length) {
        return false;
    }
    let difference = 0;
    for (let index = 0; index < left.length; index += 1) {
        difference |= left[index] ^ right[index];
    }
    return difference === 0;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    return copy.buffer;
}

function toBase64(bytes: Uint8Array): string {
    let binary = '';
    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }
    return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
    return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}
