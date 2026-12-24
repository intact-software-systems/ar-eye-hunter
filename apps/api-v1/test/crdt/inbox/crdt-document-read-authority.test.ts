import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { PersistedAuthSession } from '@shared-server/rallar-system/auth/persistence/persisted-auth-session.ts';
import type {
    RallarCrdtServerDocumentAuthorizationInput,
    RallarCrdtServerEnvelopeKind
} from '@shared-server/rallar-system/crdt/realtime/rallar-crdt-server-contracts.ts';
import { newALRoute, newALUntargetedMessage } from '@shared/al-contracts/al-contract.ts';
import { RALLAR_CRDT_PROTOCOL_VERSION, type RallarCrdtDocumentRef, type RallarCrdtSyncRequestEnvelope } from '@shared/crdt/mod.ts';

import {
    createApiCrdtDocumentReadAuthorizer,
    createApiCrdtLiveReadAuthorizer
} from '../../../src/crdt/create-api-crdt-document-read-authorizer.ts';

const NOW = 10_000;
const DOCUMENT: RallarCrdtDocumentRef = {
    applicationId: 'app-1',
    workspaceId: 'workspace-1',
    scope: 'principal',
    documentType: 'checklist',
    documentId: 'document-1',
    principalId: 'client-1'
};
const OWNER: PersistedAuthSession = {
    clientId: 'client-1',
    username: 'alice',
    sessionId: 'session-1',
    accessTokenDigest: 'digest',
    issuedAtEpochMs: NOW - 1_000,
    expiresAtEpochMs: NOW + 1_000
};
const NAMESAKE: PersistedAuthSession = { ...OWNER, clientId: 'client-2', username: 'client-1', sessionId: 'session-2' };

const authorizeRead = createApiCrdtDocumentReadAuthorizer({
    readGroupSnapshot: () => Promise.resolve(undefined),
    readClientSnapshot: (ref) =>
        Promise.resolve({
            principal: {
                applicationId: 'app-1',
                workspaceId: 'workspace-1',
                principalId: ref.principalId,
                status: 'active'
            },
            activeSessions: [OWNER, NAMESAKE]
                .filter((session) => session.clientId === ref.principalId)
                .map((session) => ({
                    sessionId: session.sessionId,
                    generationId: 'generation-1',
                    generationVersion: 1,
                    transport: 'ws',
                    connectionId: 'generation-1',
                    status: 'active',
                    expiresAtEpochMs: NOW + 1_000
                }))
        }),
    nowEpochMs: () => NOW
});

test('a principal document is read by the account whose client id it names', async () => {
    assert.equal((await authorizeRead({ document: DOCUMENT, session: OWNER })).allowed, true);
    assert.equal((await authorizeRead({ document: DOCUMENT, session: NAMESAKE })).allowed, false);
});

test('a live document request needs a session that is signed in and may read the document', async () => {
    const authorizeLive = createApiCrdtLiveReadAuthorizer({
        readSession: (sessionId) =>
            Promise.resolve(
                [OWNER, NAMESAKE, { ...OWNER, sessionId: 'expired-session', expiresAtEpochMs: NOW }]
                    .find((session) => session.sessionId === sessionId)
            ),
        authorizeRead,
        nowEpochMs: () => NOW
    });

    for (const kind of ['catch-up-request', 'catch-up-response', 'sync-request', 'sync-response'] as const) {
        assert.equal(await authorizeLive(toLiveInput(kind, 'session-1')), true, `${kind}: the owner`);
        assert.equal(await authorizeLive(toLiveInput(kind, 'session-2')), false, `${kind}: another account`);
        assert.equal(await authorizeLive(toLiveInput(kind, 'expired-session')), false, `${kind}: an expired session`);
        assert.equal(await authorizeLive(toLiveInput(kind, 'signed-out-session')), false, `${kind}: a signed-out session`);
    }
    assert.equal(await authorizeLive(toLiveInput('update', 'session-2')), true, 'AppInbox authorizes updates');
});

function toLiveInput(kind: RallarCrdtServerEnvelopeKind, sessionId: string): RallarCrdtServerDocumentAuthorizationInput {
    const envelope: RallarCrdtSyncRequestEnvelope = {
        protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
        document: DOCUMENT,
        requestId: 'request-1',
        replicaId: 'replica-1',
        createdAtEpochMs: NOW,
        knownUpdateIds: []
    };
    const raw = newALUntargetedMessage({
        createdAtEpochMs: NOW,
        senderId: sessionId,
        route: newALRoute('app.crdt', 'client-1', 'request-1'),
        typeId: 'rallar.crdt.test',
        resource: envelope
    });
    return {
        kind,
        document: DOCUMENT,
        envelope,
        trusted: { senderId: sessionId, sessionId, receivedAtEpochMs: NOW, topicId: 'app.crdt', typeId: 'rallar.crdt.test' },
        raw
    };
}
