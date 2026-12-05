import { requireRallarCrdtUpdate } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/crdt/require-rallar-crdt-update.ts';
import type { RallarCrdtUpdateRefusal } from '@shared-web/browser/rallar-crdt.ts';
import { rallarCrdtBatch, type RallarCrdtUpdateEnvelope } from '@shared/crdt/mod.ts';
import { Either } from '@shared/resilience/Either.ts';
import { describe, expect, it } from 'vitest';

const update: RallarCrdtUpdateEnvelope = {
    protocolVersion: 1,
    document: {
        applicationId: 'app',
        workspaceId: 'workspace',
        scope: 'app',
        documentType: 'black-box-crdt-editor',
        documentId: 'editor'
    },
    updateId: 'update-1',
    replicaId: 'replica-a',
    lamport: 1,
    parents: [],
    schemaVersion: 1,
    operationVersion: 1,
    createdAtEpochMs: 1,
    payload: rallarCrdtBatch([{ kind: 'register.set', path: ['title'], policy: 'lww', value: 'title' }])
};

describe('requireRallarCrdtUpdate', () => {
    it('answers the update of an edit the page did not refuse', () => {
        expect(requireRallarCrdtUpdate(Either.ofRight<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope>(update))).toBe(update);
    });

    it('throws the sizes the edit was refused for, and that it was not applied', () => {
        const refused = Either.ofLeft<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope>({
            kind: 'refused',
            reason: 'oversized',
            payloadBytes: 17_408,
            maxPayloadBytes: 16_384
        });

        expect(() => requireRallarCrdtUpdate(refused)).toThrow(
            'CRDT edit was refused as oversized: its update is 17408 bytes, over the 16384-byte limit. ' +
                'The edit was not applied.'
        );
    });
});
