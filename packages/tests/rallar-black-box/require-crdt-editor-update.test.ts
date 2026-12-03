import type { RallarCrdtUpdateRefusal } from '@shared-web/browser/rallar-crdt.ts';
import { rallarCrdtBatch, type RallarCrdtUpdateEnvelope } from '@shared/crdt/mod.ts';
import { Either } from '@shared/resilience/Either.ts';
import { describe, expect, it } from 'vitest';

import { requireCrdtEditorUpdate } from '../../../apps/rallar-black-box/src/legacy/diagnostics/crdt/require-crdt-editor-update.ts';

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

describe('requireCrdtEditorUpdate', () => {
    it('answers the update of an edit the page did not refuse', () => {
        expect(requireCrdtEditorUpdate(Either.ofRight<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope>(update))).toBe(update);
    });

    it('throws what the editor shows the operator when the page refused the update', () => {
        const refused = Either.ofLeft<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope>({
            kind: 'refused',
            reason: 'oversized',
            update
        });

        expect(() => requireCrdtEditorUpdate(refused)).toThrow(
            'CRDT update update-1 was refused as oversized. The edit stays in this browser; ' +
                'peers and the server never receive it. It is listed in failedPendingUpdates().'
        );
    });
});
