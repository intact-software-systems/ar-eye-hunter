import '../../setup-browser-indexeddb.ts';

import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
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
/** The scope `INBOUND_TEST_SOURCE` authenticated in. */
const SOURCE_SCOPE = { applicationId: 'app-1', workspaceId: 'workspace-1' };
const ROOM = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room' };

describe('the WS server\'s read of a send\'s admission', () => {
    it.each<InboundTestStorage>(['memory', 'indexeddb'])(
        'answers a room send\'s audience and a receipted room-less unicast\'s addressee, in the origin\'s scope, over the %s store',
        async (storage) => {
            const { admissionStore, admit } = await createAdmittingStore(storage);
            await admit(createInboundTestMessage({ msgId: 'with-audience' }), {
                kind: 'ws-client',
                peerId: INBOUND_TEST_SENDER_PEER_ID,
                authenticatedScope: SCOPE,
                groupRecipientPeerIds: AUDIENCE
            });
            await admit(createInboundTestMessage({ msgId: 'room-less' }), INBOUND_TEST_SOURCE);

            expect(await readAdmission(admissionStore, 'with-audience', 'sender', false)).toEqual({ recipientPeerIds: AUDIENCE, authenticatedScope: SCOPE });
            expect(await readAdmission(admissionStore, 'room-less', 'sender', true)).toEqual({
                recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID],
                authenticatedScope: SOURCE_SCOPE
            });
            expect(await readAdmission(admissionStore, 'unknown-message', 'sender', true)).toBeUndefined();
            expect(await readAdmission(admissionStore, 'with-audience', 'someone-else', true)).toBeUndefined();
        }
    );

    it.each(
        [
            { case: 'a room-less unicast whose message asks no receipt', msgId: 'unreceipted', targets: undefined, asksReceipt: false },
            { case: 'a unicast to its own sender', msgId: 'to-self', targets: { mode: 'unicast', toPeerId: INBOUND_TEST_SENDER_PEER_ID }, asksReceipt: true },
            { case: 'a broadcast that names no room', msgId: 'world', targets: { mode: 'broadcast', scope: 'world' }, asksReceipt: true },
            {
                case: 'a unicast that names its room but was admitted with no audience',
                msgId: 'room-unicast',
                targets: { mode: 'unicast', toPeerId: INBOUND_TEST_SELF_PEER_ID, groupRef: ROOM },
                asksReceipt: true
            }
        ] as const
    )('answers nothing for $case', async ({ msgId, targets, asksReceipt }) => {
        const { admissionStore, admit } = await createAdmittingStore('memory');
        const message = createInboundTestMessage({ msgId });
        await admit(targets === undefined ? message : { ...message, targets }, INBOUND_TEST_SOURCE);

        expect(await readAdmission(admissionStore, msgId, 'sender', asksReceipt)).toBeUndefined();
    });
});

interface AdmittingStore {
    readonly admissionStore: ALInboundAdmissionStore;
    admit(message: ALMessage, source: ALInboundMessageRuntime.Source): Promise<void>;
}

async function createAdmittingStore(storage: InboundTestStorage): Promise<AdmittingStore> {
    const { stores } = createInboundTestBackendStores({
        namespace: `ingress-admission-${storage}`,
        storage,
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const fixture = createInboundTestRuntime({ stores, carrier: 'ws', effectWorkerId: `al-inbound:ingress-admission-${storage}` });
    await fixture.runtime.ready();
    return {
        admissionStore: stores.admissionStore,
        admit: async (message, source) => {
            expect((await fixture.runtime.admitIncomingMessage(message, source)).right?.kind).toBe('admitted');
        }
    };
}

async function readAdmission(
    store: ALInboundAdmissionStore,
    msgId: string,
    senderId: string,
    asksReceipt: boolean
): ReturnType<typeof readWsQueueBoxServerIngressAdmission> {
    return await readWsQueueBoxServerIngressAdmission({ stores: [store], reference: { senderId, msgId }, nowMs: Date.now(), asksReceipt: () => asksReceipt });
}
