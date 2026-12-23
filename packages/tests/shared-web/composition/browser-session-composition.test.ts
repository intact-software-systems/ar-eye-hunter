import { describe, expect, it } from 'vitest';

import { requireRallarCrdtUpdate } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/crdt/require-rallar-crdt-update.ts';
import {
    createBrowserCrdtComposition,
    type BrowserSessionCoreComposition,
    type CreateBrowserCrdtCompositionInput
} from '@shared-web/browser/composition/browser-session-composition.ts';
import { createRallarDataFacade } from '@shared-web/browser/rallar-data.ts';
import type { RallarSessionController } from '@shared-web/browser/session/rallar-session-controller.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import { RALLAR_CRDT_ROOM_TOPIC_ID, RALLAR_CRDT_UPDATE_TYPE_ID, rallarCrdtBatch } from '@shared/crdt/mod.ts';

import { NO_DECLARATIONS } from '../../shared/api/ws-topic-policy/ws-topic-policy-messages.ts';
import { requireRefusal } from '../crdt/rallar-crdt-test-runtime.ts';

const DECLARED_UPDATE_MAX_PAYLOAD_BYTES = 1_024;
/** A policy whose room update topic declares a limit far under the page's own. */
const DECLARED_POLICY: RallarServerWsTopicPolicy = {
    ...NO_DECLARATIONS,
    topics: [{
        topicId: RALLAR_CRDT_ROOM_TOPIC_ID,
        typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
        participation: 'members',
        fanout: 'outbox',
        maxPayloadBytes: DECLARED_UPDATE_MAX_PAYLOAD_BYTES
    }]
};

describe('the CRDT composition', () => {
    it('measures an edit against the topic policy the session kept, while no middleware is connected', async () => {
        const roomRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
        const { crdt } = createBrowserCrdtComposition(createDisconnectedInput(DECLARED_POLICY));
        const document = await crdt.open('notes', {
            applicationId: roomRef.applicationId,
            workspaceId: roomRef.workspaceId,
            documentId: roomRef.groupId,
            scope: { kind: 'room', roomRef },
            transport: 'ws',
            persist: false,
            tabSync: false
        });

        const refusal = requireRefusal(
            await document.applyLocal(
                rallarCrdtBatch([{ kind: 'register.set', path: ['title'], policy: 'lww', value: 'x'.repeat(2_048) }])
            )
        );

        expect(refusal.maxPayloadBytes).toBe(DECLARED_UPDATE_MAX_PAYLOAD_BYTES);
        expect(document.read()).toEqual({});
    });

    it('names the signed-in account in an undo', async () => {
        const { crdt } = createBrowserCrdtComposition(createDisconnectedInput(DECLARED_POLICY));
        const document = await crdt.open('notes', { applicationId: 'app', workspaceId: 'workspace', persist: false, tabSync: false });
        const operations = [{ kind: 'register.set', path: ['title'], policy: 'lww', value: 'x' }] as const;
        await document.applyLocal(rallarCrdtBatch(operations, { operationGroupId: 'group' }));

        const undo = requireRallarCrdtUpdate(await document.undoOperationGroup({ targetOperationGroupId: 'group', operations }));

        expect(undo.payload.undo?.actorId).toBe('client-a');
    });
});

/** A page that read `policy` at its last connect and is disconnected now: it has no middleware. */
function createDisconnectedInput(policy: RallarServerWsTopicPolicy): CreateBrowserCrdtCompositionInput {
    return {
        session: toTestDouble<BrowserSessionCoreComposition>({
            data: createRallarDataFacade({ manager: new RepositoryManager(), resolveScopeKey: (scope) => String(scope) }),
            identity: { readClientId: () => 'client-a', resolveDataScopeKey: (scope) => String(scope) },
            session: toTestDouble<RallarSessionController>({
                readMiddleware: () => undefined,
                readWsTopicPolicy: () => policy
            })
        }),
        state: toTestDouble<CreateBrowserCrdtCompositionInput['state']>({ readDefaults: () => undefined }),
        messaging: toTestDouble<CreateBrowserCrdtCompositionInput['messaging']>({
            messagesController: toTestDouble<CreateBrowserCrdtCompositionInput['messaging']['messagesController']>({
                crdtTransport: {}
            }),
            readMessageMaxPayloadBytes: () => 64 * 1_024
        })
    };
}

/** Asserts the members a composition reads onto its real input type; every member stays checked against it. */
function toTestDouble<T>(members: Partial<T>): T {
    return members as T;
}
