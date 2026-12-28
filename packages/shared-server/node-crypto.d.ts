// shared-server intentionally excludes ambient Node types. Node and Bun both provide this
// runtime API, which lets canonical identity hashing and token signatures stay synchronous.
declare module 'node:crypto' {
    export interface Sha256Hash {
        update(data: string, inputEncoding: 'utf8'): Sha256Hash;
        digest(encoding: 'hex'): string;
    }

    export function createHash(algorithm: 'sha256'): Sha256Hash;

    export interface Sha256Hmac {
        update(data: string, inputEncoding: 'utf8'): Sha256Hmac;
        digest(): Uint8Array;
    }

    export function createHmac(algorithm: 'sha256', key: string): Sha256Hmac;

    export function timingSafeEqual(left: Uint8Array, right: Uint8Array): boolean;
}
