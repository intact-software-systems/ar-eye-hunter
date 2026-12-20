import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import type { ALInboundPlanner } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime, ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { describe, expect, it } from 'vitest';

import { toTestALAckPayload } from '../../../al-control-test-payloads.ts';
import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    readInboundTestWorkRows,
    runInboundWorkDueNow
} from '../inbound-runtime-test-fixture.ts';

const ROOM = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room' };
const FIRST_CHILD_PEER_IDS = ['downstream-1', 'downstream-2'];
/** A recipient of the frozen audience that the relay's planner names a next hop only after its first admission. */
const LATE_PLACED_PEER_ID = 'late-placed';

/** A `receiver` room multicast frozen to the relay's children and the late-placed recipient. */
function createRelayedReceiverMessage(msgId: string): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: INBOUND_TEST_SENDER_PEER_ID,
        route: { topicId: 'room.feed', resourceId: msgId, contextId: 'room' },
        groupRef: ROOM,
        typeId: 'room.feed.v1',
        resource: { text: msgId },
        options: { reliability: 'at-least-once', ack: 'receiver', ttlMs: 60_000 }
    });
    return {
        ...message,
        id: { ...message.id, msgId },
        targets: {
            mode: 'multicast',
            groupRef: ROOM,
            recipientPeerIds: [...FIRST_CHILD_PEER_IDS, LATE_PLACED_PEER_ID],
            snapshotVersion: 1
        }
    };
}

/** The relay's plan with `childPeerIds` below it, from whichever peer the source names. */
function createRelayPlanner(childPeerIds: readonly string[]): ALInboundPlanner {
    return (msg, source, observations) =>
        planALMessageHandling(msg, {
            ...observations,
            selfPeerId: INBOUND_TEST_SELF_PEER_ID,
            fromPeerId: source.kind === 'trusted-server' ? msg.id.senderId : source.peerId,
            connectedPeerIds: [INBOUND_TEST_SENDER_PEER_ID, ...childPeerIds],
            groupMemberPeerIds: [INBOUND_TEST_SELF_PEER_ID, INBOUND_TEST_SENDER_PEER_ID, ...childPeerIds],
            overlayNeighborPeerIds: [...childPeerIds]
        });
}

function toChildSource(childPeerId: string): ALInboundMessageRuntime.Source {
    return { kind: 'ws-client', peerId: childPeerId, authenticatedScope: { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId } };
}

function toChildAck(msg: ALMessage, childPeerId: string): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: `ack-${childPeerId}`, senderId: childPeerId, ts: Date.now(), traceId: 'trace-ws-relay-retried-copy' },
        toTestALAckPayload({
            ackedMsgId: msg.id.msgId,
            fromPeerId: childPeerId,
            toPeerId: INBOUND_TEST_SELF_PEER_ID,
            originPeerId: INBOUND_TEST_SENDER_PEER_ID,
            carrier: 'ws',
            observedAtEpochMs: Date.now()
        })
    );
}

/** How many forwards of a copy the relay's work queue holds. */
async function readForwardWorkCount(stores: ALInboundRuntimeStores): Promise<number> {
    return (await readInboundTestWorkRows(stores)).filter((row) => row.payload.kind === 'forward-message').length;
}

// Pin, green before and after D1126: the WS lanes compose no `forwardRetriedCopy`, so a relay row they keep never widens.
describe('a WS relay runtime answering its parent\'s retried copy after its receiver row completed', () => {
    it('pin: keeps its row and owner index to its first children and forwards nothing, even when its planner now names a late-placed hop', async () => {
        const stores = createInboundTestStores({
            namespace: 'ws-relay-retried-copy',
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const fixture = createInboundTestRuntime({
            stores,
            carrier: 'ws',
            effectWorkerId: 'al-inbound:ws-relay-retried-copy',
            // A WS runtime that forwards, as the server's does, so its first admission keeps a relay row.
            forwardMessage: async () => {}
        });
        const msg = createRelayedReceiverMessage('ws-relayed');
        expect((await fixture.runtime.admitIncomingMessage(msg, INBOUND_TEST_SOURCE, createRelayPlanner(FIRST_CHILD_PEER_IDS))).right)
            .toMatchObject({ kind: 'admitted' });
        for (const childPeerId of FIRST_CHILD_PEER_IDS) {
            await fixture.runtime.admitIncomingMessage(toChildAck(msg, childPeerId), toChildSource(childPeerId));
        }
        await runInboundWorkDueNow(fixture);
        expect(await readForwardWorkCount(stores)).toBe(1);

        const retried = { ...msg, forwarding: { nextHopPeerIds: [INBOUND_TEST_SELF_PEER_ID] } };
        await fixture.runtime.admitIncomingMessage(
            retried,
            INBOUND_TEST_SOURCE,
            createRelayPlanner([...FIRST_CHILD_PEER_IDS, LATE_PLACED_PEER_ID])
        );
        await runInboundWorkDueNow(fixture);

        const firstChild = { msgId: msg.id.msgId, fromPeerId: FIRST_CHILD_PEER_IDS[0]! };
        expect((await stores.admissionStore.readControlDecisionSurface(firstChild))?.pendingAck?.expectedFromPeerIds)
            .toEqual(FIRST_CHILD_PEER_IDS);
        expect(await stores.admissionStore.readControlDecisionSurface({ msgId: msg.id.msgId, fromPeerId: LATE_PLACED_PEER_ID }))
            .toBeUndefined();
        expect(await readForwardWorkCount(stores)).toBe(1);
    });
});
