const LEGACY_PASSWORD_ITERATIONS = 120_000;

export interface LegacyAuthPasswordVerifier {
    readonly passwordHash: string;
    readonly passwordSalt: string;
    readonly passwordAlgorithm: 'pbkdf2-sha256';
    readonly passwordIterations: number;
}

/** Derived here with WebCrypto, independently of production, as a verifier stored before the 600,000 count. */
export async function createLegacyAuthPasswordVerifier(password: string): Promise<LegacyAuthPasswordVerifier> {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const keyMaterial = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(password),
        'PBKDF2',
        false,
        ['deriveBits']
    );
    const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: LEGACY_PASSWORD_ITERATIONS },
        keyMaterial,
        256
    );
    return {
        passwordHash: toBase64(new Uint8Array(bits)),
        passwordSalt: toBase64(salt),
        passwordAlgorithm: 'pbkdf2-sha256',
        passwordIterations: LEGACY_PASSWORD_ITERATIONS
    };
}

function toBase64(bytes: Uint8Array): string {
    return btoa(String.fromCharCode(...bytes));
}
