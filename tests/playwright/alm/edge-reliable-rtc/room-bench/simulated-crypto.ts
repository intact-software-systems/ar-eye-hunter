import {
    createECDH,
    createHash,
    createHmac,
    createPrivateKey,
    createPublicKey,
    createSecretKey,
    hkdfSync,
    KeyObject,
    pbkdf2Sync,
    sign,
    verify
} from 'node:crypto';

const P256_PRIVATE_KEY_BYTES = 32;

type EcdsaKeyAlgorithm = { readonly name: string; readonly namedCurve: string; };

/**
 * The WebCrypto of one page or of the server, computed by Node within the call. Node's own answers from other threads,
 * at a time that no virtual clock knows. The algorithms are the real ones: every signature is made and checked.
 */
export function createSimulatedCrypto(
    random: () => number
): Pick<Crypto, 'getRandomValues' | 'randomUUID' | 'subtle'> & {
    readonly SubtleCrypto: new() => SubtleCrypto;
} {
    const fillRandom = (bytes: Uint8Array): Uint8Array => {
        for (let index = 0; index < bytes.length; index += 1) {
            bytes[index] = Math.floor(random() * 256);
        }
        return bytes;
    };
    /** A class of its own for each page, since the trial's page counts signatures by patching its prototype. */
    class SimulatedSubtleCrypto {
        async digest(algorithm: AlgorithmIdentifier, data: BufferSource): Promise<ArrayBuffer> {
            return toArrayBuffer(createHash(toHashName(algorithm)).update(toBytes(data)).digest());
        }

        async generateKey(algorithm: EcdsaKeyAlgorithm, extractable: boolean): Promise<CryptoKeyPair> {
            const pair = createECDH('prime256v1');
            pair.setPrivateKey(Buffer.from(fillRandom(new Uint8Array(P256_PRIVATE_KEY_BYTES))));
            const point = pair.getPublicKey();
            const jwk = {
                kty: 'EC',
                crv: 'P-256',
                x: point.subarray(1, 33).toString('base64url'),
                y: point.subarray(33).toString('base64url')
            };
            const privateJwk = { ...jwk, d: pair.getPrivateKey().toString('base64url') };
            return {
                privateKey: createPrivateKey({ key: privateJwk, format: 'jwk' })
                    .toCryptoKey(algorithm, extractable, ['sign']) as CryptoKey,
                publicKey: createPublicKey({ key: jwk, format: 'jwk' })
                    .toCryptoKey(algorithm, true, ['verify']) as CryptoKey
            };
        }

        async exportKey(format: string, key: CryptoKey): Promise<JsonWebKey> {
            assertSupported(format === 'jwk', `exportKey ${format}`);
            return { ...KeyObject.from(key).export({ format: 'jwk' }), key_ops: key.usages, ext: key.extractable };
        }

        async importKey(
            format: string,
            key: JsonWebKey | BufferSource,
            algorithm: EcdsaKeyAlgorithm,
            extractable: boolean,
            usages: KeyUsage[]
        ): Promise<CryptoKey> {
            if (format === 'raw') {
                const secret = createSecretKey(toBytes(key as BufferSource));
                return secret.toCryptoKey(algorithm as unknown as HmacImportParams, extractable, usages) as CryptoKey;
            }
            assertSupported(format === 'jwk', `importKey ${format}`);
            return createPublicKey({ key: key as object, format: 'jwk' })
                .toCryptoKey(algorithm, extractable, usages) as CryptoKey;
        }

        async deriveBits(algorithm: Pbkdf2Params, key: CryptoKey, bitCount: number): Promise<ArrayBuffer> {
            return toArrayBuffer(pbkdf2Sync(
                KeyObject.from(key).export(),
                toBytes(algorithm.salt),
                algorithm.iterations,
                bitCount / 8,
                toHashName(algorithm.hash)
            ));
        }

        async deriveKey(
            { hash, salt, info }: HkdfParams,
            key: CryptoKey,
            derived: AesKeyGenParams,
            extractable: boolean,
            usages: KeyUsage[]
        ): Promise<CryptoKey> {
            const material = KeyObject.from(key).export();
            const bytes = hkdfSync(toHashName(hash), material, toBytes(salt), toBytes(info), derived.length / 8);
            return createSecretKey(Buffer.from(bytes)).toCryptoKey(derived, extractable, usages) as CryptoKey;
        }

        async sign(_algorithm: AlgorithmIdentifier, key: CryptoKey, data: BufferSource): Promise<ArrayBuffer> {
            return toArrayBuffer(
                key.algorithm.name === 'HMAC'
                    ? createHmac('sha256', KeyObject.from(key)).update(toBytes(data)).digest()
                    : sign('sha256', toBytes(data), { key: KeyObject.from(key), dsaEncoding: 'ieee-p1363' })
            );
        }

        async verify(
            _algorithm: AlgorithmIdentifier,
            key: CryptoKey,
            signature: BufferSource,
            data: BufferSource
        ): Promise<boolean> {
            const checked = { key: KeyObject.from(key), dsaEncoding: 'ieee-p1363' } as const;
            return verify('sha256', toBytes(data), checked, toBytes(signature));
        }
    }
    const SubtleCrypto = SimulatedSubtleCrypto as unknown as new() => SubtleCrypto;
    return {
        SubtleCrypto,
        subtle: new SubtleCrypto(),
        getRandomValues: (values) => {
            const view = values as unknown as ArrayBufferView;
            fillRandom(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
            return values;
        },
        randomUUID: () => toUuid(fillRandom(new Uint8Array(16)))
    };
}

function toUuid(bytes: Uint8Array): ReturnType<Crypto['randomUUID']> {
    bytes[6] = (bytes[6]! & 0x0F) | 0x40;
    bytes[8] = (bytes[8]! & 0x3F) | 0x80;
    const hex = Buffer.from(bytes).toString('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function toHashName(algorithm: AlgorithmIdentifier): string {
    return (typeof algorithm === 'string' ? algorithm : algorithm.name).replace('-', '').toLowerCase();
}

function toBytes(data: BufferSource): Buffer {
    return data instanceof ArrayBuffer
        ? Buffer.from(data)
        : Buffer.from(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
    return new Uint8Array(buffer).buffer;
}

function assertSupported(supported: boolean, call: string): void {
    if (!supported) {
        throw new Error(`The simulated WebCrypto does not answer ${call}`);
    }
}
