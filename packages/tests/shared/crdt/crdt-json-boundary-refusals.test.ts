import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    decryptRallarCrdtUpdateEnvelope,
    encryptRallarCrdtUpdateEnvelope,
    RALLAR_CRDT_OPERATION_VERSION,
    RALLAR_CRDT_PROTOCOL_VERSION,
    rallarCrdtBatch,
    validateRallarCrdtSnapshotEnvelope,
    validateRallarCrdtUpdateEnvelope,
    type RallarCrdtSnapshotEnvelope,
    type RallarCrdtUpdateEnvelope
} from '@shared/crdt/mod.ts';

// Each case below was a throw inside the JSON hash before the decoder; it now arrives as a refusal value.

const updateEnvelope: RallarCrdtUpdateEnvelope = {
    protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
    document: { applicationId: 'rallar-test', scope: 'app', documentType: 'settings', documentId: 'global' },
    updateId: 'update-1',
    replicaId: 'replica-a',
    lamport: 1,
    parents: [],
    schemaVersion: 1,
    operationVersion: RALLAR_CRDT_OPERATION_VERSION,
    createdAtEpochMs: 1_000,
    payload: rallarCrdtBatch([{ kind: 'register.set', path: ['title'], policy: 'lww', value: 'Original' }])
};

const snapshotEnvelope: RallarCrdtSnapshotEnvelope = {
    protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
    document: updateEnvelope.document,
    snapshotId: 'snapshot-1',
    schemaVersion: 1,
    createdAtEpochMs: 2_000,
    maxLamport: 1,
    includedUpdateIds: ['update-1'],
    value: { title: 'Original' },
    metadata: { updateCount: 1 }
};

afterEach(() => {
    vi.restoreAllMocks();
});

describe('CRDT boundaries that decode JSON', () => {
    it('refuses an update payload with a non-plain prototype as payload-not-json', () => {
        const payload = Object.assign(Object.create({ inherited: true }), updateEnvelope.payload);

        const validation = validateRallarCrdtUpdateEnvelope({ ...updateEnvelope, payload }, '$', {
            maxPayloadBytes: 10_000
        });

        expect(validation).toEqual({
            valid: false,
            issues: [{
                path: '$.payload',
                code: 'payload-not-json',
                message: 'Value is not CRDT JSON-compatible: CRDT JSON values must use plain objects, arrays, and primitives.'
            }]
        });
    });

    it('refuses an update payload with an undefined property as payload-not-json', () => {
        const payload = { ...updateEnvelope.payload, note: undefined };

        const validation = validateRallarCrdtUpdateEnvelope({ ...updateEnvelope, payload }, '$', {
            maxPayloadBytes: 10_000
        });

        expect(validation).toEqual({
            valid: false,
            issues: [{
                path: '$.payload',
                code: 'payload-not-json',
                message: 'Value is not CRDT JSON-compatible: CRDT JSON object properties must not be undefined.'
            }]
        });
    });

    it('still measures a JSON payload against the payload limit', () => {
        const validation = validateRallarCrdtUpdateEnvelope(updateEnvelope, '$', { maxPayloadBytes: 8 });

        expect(validation).toEqual({
            valid: false,
            issues: [{ path: '$.payload', code: 'payload-too-large', message: 'CRDT update payload exceeds 8 bytes.' }]
        });
    });

    it('refuses a snapshot value that is not CRDT JSON with every decoder issue', () => {
        const validation = validateRallarCrdtSnapshotEnvelope({
            ...snapshotEnvelope,
            value: { score: Number.NaN, nested: [Number.POSITIVE_INFINITY] }
        });

        expect(validation.valid).toBe(false);
        expect(validation.issues).toEqual([
            {
                path: '$.value.score',
                code: 'non-finite-number',
                message: 'CRDT JSON values must not contain non-finite numbers.'
            },
            {
                path: '$.value.nested[0]',
                code: 'non-finite-number',
                message: 'CRDT JSON values must not contain non-finite numbers.'
            }
        ]);
    });

    it('refuses decrypted plaintext that parses to a non-finite number', async () => {
        const keyring = {
            activeKeyId: 'key-1',
            keys: [{ keyId: 'key-1', secret: 'rallar-crdt-refusal-secret' }]
        };
        const encrypted = await encryptRallarCrdtUpdateEnvelope(updateEnvelope, keyring);
        // JSON.parse turns an out-of-range literal into Infinity, the one non-JSON value parsed text can hold.
        vi.spyOn(globalThis.crypto.subtle, 'decrypt').mockResolvedValueOnce(
            new TextEncoder().encode('{"score":1e400}').buffer
        );

        await expect(decryptRallarCrdtUpdateEnvelope(encrypted, keyring)).rejects.toThrow(
            'CRDT encrypted payload plaintext is not CRDT JSON: CRDT JSON values must not contain non-finite numbers.'
        );
    });
});
