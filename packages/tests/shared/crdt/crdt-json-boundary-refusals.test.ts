import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    createRallarCrdtDocument,
    decodeRallarCrdtSnapshotEnvelope,
    decodeRallarCrdtSyncResponseEnvelope,
    decodeRallarCrdtUpdateEnvelope,
    decryptRallarCrdtUpdateEnvelope,
    encryptRallarCrdtUpdateEnvelope,
    RALLAR_CRDT_PROTOCOL_VERSION,
    rallarCrdtBatch,
    type RallarCrdtDocumentRef
} from '@shared/crdt/mod.ts';

// Each case reached the hash serializer undecoded and threw there; the decoder now refuses it as a value.

const documentRef: RallarCrdtDocumentRef = {
    applicationId: 'rallar-test',
    scope: 'app',
    documentType: 'settings',
    documentId: 'global'
};

const nonFiniteIssue = {
    code: 'non-finite-number',
    message: 'CRDT JSON values must not contain non-finite numbers.'
};

afterEach(() => {
    vi.restoreAllMocks();
});

function createHashedEnvelopes() {
    const document = createRallarCrdtDocument({ ref: documentRef, replicaId: 'replica-a', initialValue: {} });
    const update = document.createLocalUpdate(
        rallarCrdtBatch([{ kind: 'register.set', path: ['title'], policy: 'lww', value: 'Original' }])
    );
    document.applyLocalUpdate(update);
    return { update, snapshot: document.snapshot() };
}

/** JSON.parse reads an out-of-range literal such as 1e999 as Infinity: the one non-JSON number parsed text holds. */
function parseWithOutOfRangeNumber(value: object, before: string): unknown {
    const text = JSON.stringify(value);
    expect(text).toContain(before);
    return JSON.parse(text.replace(before, `"junk":1e999,${before}`));
}

describe('CRDT contract decoders decode the whole contract as JSON', () => {
    it('refuses a parsed update whose payload carries 1e999, without a payload limit', () => {
        const { update } = createHashedEnvelopes();

        const decoded = decodeRallarCrdtUpdateEnvelope(parseWithOutOfRangeNumber(update, '"operations":'));

        expect(decoded.left).toEqual([{ path: '$.payload.junk', ...nonFiniteIssue }]);
    });

    it('refuses a parsed update whose document ref carries 1e999', () => {
        const { update } = createHashedEnvelopes();

        const decoded = decodeRallarCrdtUpdateEnvelope(parseWithOutOfRangeNumber(update, '"documentId":'));

        expect(decoded.left).toEqual([{ path: '$.document.junk', ...nonFiniteIssue }]);
    });

    it('refuses a parsed snapshot whose metadata carries 1e999', () => {
        const { snapshot } = createHashedEnvelopes();

        const decoded = decodeRallarCrdtSnapshotEnvelope(parseWithOutOfRangeNumber(snapshot, '"createdByReplicaId":'));

        expect(decoded.left).toEqual([{ path: '$.metadata.junk', ...nonFiniteIssue }]);
    });

    it('refuses a parsed sync response whose update payload carries 1e999', () => {
        const { update } = createHashedEnvelopes();
        const response = {
            protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
            document: documentRef,
            requestId: 'request-1',
            responseId: 'response-1',
            replicaId: 'replica-b',
            createdAtEpochMs: 3_000,
            updates: [update]
        };

        const decoded = decodeRallarCrdtSyncResponseEnvelope(parseWithOutOfRangeNumber(response, '"operations":'));

        expect(decoded.left).toEqual([{ path: '$.updates[0].payload.junk', ...nonFiniteIssue }]);
    });

    it('refuses a stored update whose payload carries a bigint, which structured clone keeps', () => {
        const { update } = createHashedEnvelopes();

        const decoded = decodeRallarCrdtUpdateEnvelope({ ...update, payload: { ...update.payload, note: 10n } });

        expect(decoded.left).toEqual([{
            path: '$.payload.note',
            code: 'unsupported-json-value',
            message: 'CRDT JSON values must not contain bigint.'
        }]);
    });

    it('rejects a peer update parsed with 1e999 instead of throwing from apply', () => {
        const { update } = createHashedEnvelopes();
        const receiver = createRallarCrdtDocument({ ref: documentRef, replicaId: 'replica-b', initialValue: {} });

        const result = receiver.apply(parseWithOutOfRangeNumber(update, '"operations":') as typeof update);

        expect(result.status).toBe('rejected');
        expect(result.validation?.issues).toEqual([{ path: '$.payload.junk', ...nonFiniteIssue }]);
    });

    it('names decrypted plaintext that parses to 1e999 as not CRDT JSON, before its hash is computed', async () => {
        const { update } = createHashedEnvelopes();
        const keyring = { activeKeyId: 'key-1', keys: [{ keyId: 'key-1', secret: 'rallar-crdt-refusal-secret' }] };
        const encrypted = await encryptRallarCrdtUpdateEnvelope(update, keyring);
        vi.spyOn(globalThis.crypto.subtle, 'decrypt').mockResolvedValueOnce(
            new TextEncoder().encode('{"score":1e999}').buffer
        );

        await expect(decryptRallarCrdtUpdateEnvelope(encrypted, keyring)).rejects.toThrow(
            'CRDT encrypted payload plaintext is not CRDT JSON: CRDT JSON values must not contain non-finite numbers.'
        );
    });
});
