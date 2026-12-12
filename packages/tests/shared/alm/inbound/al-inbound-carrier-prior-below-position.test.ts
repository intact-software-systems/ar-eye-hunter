import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow
} from '../inbound-runtime-test-fixture.ts';

const ROOM = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room' };

describe('the WS server releases a held WS-leg copy whose carrier prior the track has passed', () => {
    // The origin sent 9, 10 and 12 over WS; 11 never reached the server (it ended, or went over RTC). 12 replaces 10
    // under one supersedence key, so at 12's send 10 is no longer awaited and 12 names 9, as 10 did. 9 was lost and
    // its repair arrives last.
    it('delivers the newer copy after the older one of its key that shares its carrier prior', async () => {
        const delivered = await admitInOrder([copy(1, 0), copy(10, 9, 'K'), copy(12, 9, 'K'), copy(9, 1)]);

        expect(delivered).toEqual([1, 9, 10, 12]);
    });

    // The same release, where the origin's walk passed 10 because the server's receipt confirmed it.
    it('delivers the higher of two held copies that name one carrier prior, their sequences not adjacent', async () => {
        const delivered = await admitInOrder([copy(1, 0), copy(10, 9), copy(12, 9), copy(9, 1)]);

        expect(delivered).toEqual([1, 9, 10, 12]);
    });
});

async function admitInOrder(copies: readonly ALMessage[]): Promise<readonly (number | undefined)[]> {
    const name = `carrier-prior-below-position-${copies.map((msg) => msg.ordering?.seq).join('-')}-${copies.length}`;
    const stores = createInboundTestStores({
        namespace: name,
        storage: 'memory',
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const fixture = createInboundTestRuntime({
        carrier: 'ws',
        orderingObserver: 'every-track',
        canDispatchMessage: () => true,
        stores,
        random: () => 0,
        effectWorkerId: name,
        onResyncRequired: undefined
    });
    for (const msg of copies) {
        await fixture.runtime.admitIncomingMessage(msg, INBOUND_TEST_SOURCE);
        await runInboundWorkDueNow(fixture);
    }
    fixture.runtime.dispose();
    return fixture.deliveredMessages.map((msg) => msg.ordering?.seq);
}

/** A browser origin's WS-leg copy at the WS server: its sequence, the carrier prior it states, and its key, if any. */
function copy(seq: number, carrierPriorSeq: number, supersedenceKey?: string): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: INBOUND_TEST_SENDER_PEER_ID,
        route: { topicId: 'chat', resourceId: String(seq), contextId: 'room' },
        groupRef: ROOM,
        typeId: 'chat.message.v1',
        resource: { text: String(seq) },
        options: {
            ack: 'none',
            reliability: 'at-least-once',
            ttlMs: 60_000,
            ...(supersedenceKey === undefined ? {} : {
                qos: { supersedence: { algo: 'latest-wins', opts: { supersedenceKey } } }
            })
        }
    });
    const frozen = toALFrozenMulticastMessage(
        { ...message, id: { ...message.id, msgId: String(seq) } },
        { recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID], snapshotVersion: 1 }
    );
    return {
        ...frozen,
        ordering: {
            orderingKey: 'chat',
            seq,
            priorSeqByRecipient: {},
            originPriorSeqByRecipient: {},
            carrierPriorSeq
        }
    };
}
