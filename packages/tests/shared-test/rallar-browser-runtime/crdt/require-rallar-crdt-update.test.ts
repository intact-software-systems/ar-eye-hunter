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

    it('throws what became of the update when the page refused it', () => {
        const refused = Either.ofLeft<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope>({
            kind: 'refused',
            reason: 'oversized',
            update
        });

        expect(() => requireRallarCrdtUpdate(refused)).toThrow(
            'CRDT update update-1 was refused as oversized. The edit is in the local document; the update stays pending ' +
                'and is listed in failedPendingUpdates(), and the server does not store it.'
        );
    });
});
