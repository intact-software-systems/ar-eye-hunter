import '../../setup-browser-indexeddb.ts';

import { describe, expect, it } from 'vitest';

import type { ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { readWsQueueBoxServerIngressAdmission } from '@shared/services/ws-queue-box-server/receipt/read-ws-queue-box-server-ingress-admission.ts';

import {
    createInboundTestBackendStores,
    createInboundTestMessage,
    createInboundTestRuntime,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    type InboundTestStorage
} from '../alm/inbound-runtime-test-fixture.ts';

const AUDIENCE = ['sender', 'peer-b', 'peer-c'];

const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };

describe('the WS server\'s read of a send\'s admission', () => {
    it.each<InboundTestStorage>(['memory', 'indexeddb'])(
        'answers a room send\'s audience and a room-less unicast\'s addressee, in the origin\'s scope, over the %s store',
        async (storage) => {
            const { stores } = createInboundTestBackendStores({
                namespace: `ingress-audience-${storage}`,
                storage,
                observer: createPassThroughIndexedDbOperationObserver()
            });
            const fixture = createInboundTestRuntime({
                stores,
                carrier: 'ws',
                effectWorkerId: `al-inbound:ingress-audience-${storage}`
            });
            await fixture.runtime.ready();
            const audienceMessage = createInboundTestMessage({ msgId: 'with-audience' });
            const plainMessage = createInboundTestMessage({ msgId: 'without-audience' });
            await fixture.runtime.admitIncomingMessage(audienceMessage, {
                kind: 'ws-client',
                peerId: INBOUND_TEST_SENDER_PEER_ID,
                authenticatedScope: SCOPE,
                groupRecipientPeerIds: AUDIENCE
            });
            await fixture.runtime.admitIncomingMessage(plainMessage, INBOUND_TEST_SOURCE);
            const { admissionStore } = stores;

            expect(await readAdmission(admissionStore, 'with-audience', 'sender')).toEqual({ recipientPeerIds: AUDIENCE, authenticatedScope: SCOPE });
            expect(await readAdmission(admissionStore, 'without-audience', 'sender')).toEqual({
                recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID],
                authenticatedScope: INBOUND_TEST_SOURCE.kind === 'ws-client' ? INBOUND_TEST_SOURCE.authenticatedScope : undefined
            });
            expect(await readAdmission(admissionStore, 'unknown-message', 'sender')).toBeUndefined();
            expect(await readAdmission(admissionStore, 'with-audience', 'someone-else')).toBeUndefined();
        }
    );
});

async function readAdmission(store: ALInboundAdmissionStore, msgId: string, senderId: string): ReturnType<typeof readWsQueueBoxServerIngressAdmission> {
    return await readWsQueueBoxServerIngressAdmission({ stores: [store], reference: { senderId, msgId }, nowMs: Date.now() });
}
