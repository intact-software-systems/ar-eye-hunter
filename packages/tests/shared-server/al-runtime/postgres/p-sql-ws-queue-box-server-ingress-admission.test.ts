import { expect, it } from 'vitest';

import { createPSqlALInboundRuntimeStores } from '@shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts';
import { readWsQueueBoxServerIngressAdmission } from '@shared/services/ws-queue-box-server/receipt/read-ws-queue-box-server-ingress-admission.ts';

import {
    createInboundTestMessage,
    createInboundTestRuntime,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE
} from '../../../shared/alm/inbound-runtime-test-fixture.ts';
import { createPSqlAdmissionTestStorage } from './create-p-sql-admission-test-storage.ts';

const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };

it('answers a room send\'s audience and a room-less unicast\'s addressee, in the origin\'s scope, over PostgreSQL', async () => {
    const { repository } = await createPSqlAdmissionTestStorage();
    const stores = createPSqlALInboundRuntimeStores({
        nowMs: Date.now,
        repository,
        namespace: 'psql-ingress-audience',
        orderingTrackTtlMs: 60_000,
        supersedenceTrackTtlMs: 60_000,
        retention: undefined
    });
    const fixture = createInboundTestRuntime({
        stores,
        carrier: 'ws',
        effectWorkerId: 'al-inbound:psql-ingress-audience'
    });
    await fixture.runtime.ready();
    await fixture.runtime.admitIncomingMessage(createInboundTestMessage({ msgId: 'with-audience' }), {
        kind: 'ws-client',
        peerId: INBOUND_TEST_SENDER_PEER_ID,
        authenticatedScope: SCOPE,
        groupRecipientPeerIds: ['sender', 'peer-b']
    });
    await fixture.runtime.admitIncomingMessage(createInboundTestMessage({ msgId: 'without-audience' }), INBOUND_TEST_SOURCE);
    const read = async (msgId: string, senderId: string, asksReceipt = true) =>
        await readWsQueueBoxServerIngressAdmission({
            stores: [stores.admissionStore],
            reference: { senderId, msgId },
            nowMs: Date.now(),
            asksReceipt: () => asksReceipt
        });

    expect(await read('with-audience', 'sender')).toEqual({ recipientPeerIds: ['sender', 'peer-b'], authenticatedScope: SCOPE });
    expect(await read('without-audience', 'sender')).toEqual({
        recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID],
        authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
    });
    expect(await read('without-audience', 'sender', false)).toBeUndefined();
    expect(await read('unknown-message', 'sender')).toBeUndefined();
    expect(await read('with-audience', 'someone-else')).toBeUndefined();
});
