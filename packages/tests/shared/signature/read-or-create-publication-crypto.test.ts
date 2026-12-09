import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PublicationCrypto } from '@shared/signature/publication-crypto.ts';
import { readOrCreatePublicationCrypto } from '@shared/signature/read-or-create-publication-crypto.ts';

import { createPagePublicationKeyStore, InMemoryDurablePublicationKeyStore } from './publication-key-store-fixtures.ts';

const subtle = globalThis.crypto.subtle;

describe('the session publication key, read or created', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('gives every page of one session the pair the first page stored', async () => {
        const durable = new InMemoryDurablePublicationKeyStore();
        const warnings = captureWarnings();

        const first = await readOrCreatePublicationCrypto({ subtle, store: createPagePublicationKeyStore({ durable }), sessionId: 'session-1' });
        const second = await readOrCreatePublicationCrypto({ subtle, store: createPagePublicationKeyStore({ durable }), sessionId: 'session-1' });

        expect(readKeyId(first)).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(readKeyId(second)).toBe(readKeyId(first));
        expect(durable.pairs.get('session-1')?.keyId).toBe(readKeyId(first));
        expect(first.kind === 'available' && first.keyPair.privateKey.extractable).toBe(false);
        expect(warnings).toStrictEqual([]);
    });

    it('signs with the pair the store answers for its offer, which another page offered first', async () => {
        const durable = new InMemoryDurablePublicationKeyStore();
        const store = createPagePublicationKeyStore({ durable });
        const other = await readOrCreatePublicationCrypto({ subtle, store: createPagePublicationKeyStore({ durable }), sessionId: 'session-1' });
        vi.spyOn(store, 'read').mockResolvedValueOnce(null);

        const crypto = await readOrCreatePublicationCrypto({ subtle, store, sessionId: 'session-1' });

        expect(readKeyId(crypto)).toBe(readKeyId(other));
    });

    it('creates another pair for another session and leaves the first session\'s stored', async () => {
        const durable = new InMemoryDurablePublicationKeyStore();
        const store = createPagePublicationKeyStore({ durable });

        const first = await readOrCreatePublicationCrypto({ subtle, store, sessionId: 'session-1' });
        const next = await readOrCreatePublicationCrypto({ subtle, store, sessionId: 'session-2' });

        expect(readKeyId(next)).not.toBe(readKeyId(first));
        expect([...durable.pairs.keys()]).toStrictEqual(['session-1', 'session-2']);
    });

    it('leaves a page without SubtleCrypto keyless, warns once, and stores nothing', async () => {
        const durable = new InMemoryDurablePublicationKeyStore();
        const warnings = captureWarnings();

        await expect(
            readOrCreatePublicationCrypto({ subtle: undefined, store: createPagePublicationKeyStore({ durable }), sessionId: 'session-1' })
        ).resolves.toStrictEqual({ kind: 'unavailable', reason: 'subtle-unavailable' });

        expect(durable.pairs.size).toBe(0);
        expect(warnings).toStrictEqual([['Publication signing is unavailable: subtle-unavailable.']]);
    });

    it('leaves a page whose SubtleCrypto refuses key generation keyless and stores nothing', async () => {
        const durable = new InMemoryDurablePublicationKeyStore();
        vi.spyOn(subtle, 'generateKey').mockRejectedValueOnce(new Error('refused'));
        const warnings = captureWarnings();

        await expect(readOrCreatePublicationCrypto({ subtle, store: createPagePublicationKeyStore({ durable }), sessionId: 'session-1' }))
            .resolves.toStrictEqual({ kind: 'unavailable', reason: 'key-generation-failed' });

        expect(durable.pairs.size).toBe(0);
        expect(warnings).toStrictEqual([['Publication signing is unavailable: key-generation-failed.']]);
    });
});

function readKeyId(crypto: PublicationCrypto): string | undefined {
    return crypto.kind === 'available' ? crypto.keyPair.keyId : undefined;
}

function captureWarnings(): string[][] {
    const warnings: string[][] = [];
    vi.spyOn(console, 'warn').mockImplementation((...messages: string[]) => {
        warnings.push(messages);
    });
    return warnings;
}
