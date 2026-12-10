// @vitest-environment happy-dom

import '../../setup-browser-indexeddb.ts';

import { describe, expect, it } from 'vitest';

import { createRallarCrdtLocalStore } from '@shared-web/browser/crdt/browser-crdt-local-store.ts';
import { createRallarDataFacade, type RallarDataScope } from '@shared-web/browser/rallar-data.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import {
    toRallarCrdtDocumentKey,
    type RallarCrdtDocumentRef,
    type RallarCrdtSnapshotEnvelope
} from '@shared/crdt/mod.ts';

const documentRef: RallarCrdtDocumentRef = {
    applicationId: 'app-1',
    workspaceId: 'workspace-1',
    scope: 'principal',
    documentType: 'checklist',
    documentId: 'document-1',
    principalId: 'principal-1'
};

const snapshot: RallarCrdtSnapshotEnvelope = {
    protocolVersion: 1,
    document: documentRef,
    snapshotId: 'snapshot-1',
    schemaVersion: 1,
    createdAtEpochMs: 2000,
    maxLamport: 0,
    includedUpdateIds: [],
    value: {},
    metadata: { updateCount: 0 }
};

async function createLocalStore(dbName: string) {
    return await createRallarCrdtLocalStore({
        data: createRallarDataFacade({
            manager: new RepositoryManager(),
            resolveScopeKey: (scope: RallarDataScope) => String(scope)
        }),
        dbName
    });
}

describe('browser CRDT local store snapshot artifacts', () => {
    it('replays a persisted snapshot that decodes', async () => {
        const store = await createLocalStore('crdt-local-store-valid-snapshot');
        await store.writeSnapshot(snapshot);

        const state = await store.loadDocument(documentRef);

        expect(state.snapshot).toEqual(snapshot);
        expect(state.corruptArtifacts).toEqual([]);
    });

    it('reports a persisted snapshot that fails to decode as a corrupt artifact and does not replay it', async () => {
        const store = await createLocalStore('crdt-local-store-corrupt-snapshot');
        await store.writeSnapshot({ ...snapshot, maxLamport: -1 });

        const state = await store.loadDocument(documentRef);

        expect(state.snapshot).toBeUndefined();
        expect(state.corruptArtifacts).toEqual([
            {
                store: 'crdt:snapshots',
                key: encodeURIComponent(toRallarCrdtDocumentKey(documentRef)),
                reason: 'Persisted CRDT snapshot failed validation and was not replayed.',
                issueCodes: ['invalid-non-negative-integer']
            }
        ]);
    });
});
