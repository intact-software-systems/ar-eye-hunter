import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import type { ALInboundCommitBundle, ALInboundPlanner } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { describe, expect, it, vi } from 'vitest';

import { toTestALAckPayload } from '../../../al-control-test-payloads.ts';
import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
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

function toWrittenKinds(bundle: ALInboundCommitBundle): readonly string[] {
    return [...bundle.mutations.map((mutation) => mutation.kind), ...bundle.durableEffects.map((effect) => effect.payload.kind)];
}

// Pin, green before and after D1126: the WS lanes compose no `forwardRetriedCopy`, so a relay row they keep never widens.
describe('a WS relay runtime answering its parent\'s retried copy after its receiver row completed', () => {
    it('pin: commits no row, no owner index and no forward, even when its planner now names a late-placed hop', async () => {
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
        const commits = vi.spyOn(stores.admissionStore, 'commitBundle');
        expect((await fixture.runtime.admitIncomingMessage(msg, INBOUND_TEST_SOURCE, createRelayPlanner(FIRST_CHILD_PEER_IDS))).right)
            .toMatchObject({ kind: 'admitted' });
        for (const childPeerId of FIRST_CHILD_PEER_IDS) {
            await fixture.runtime.admitIncomingMessage(toChildAck(msg, childPeerId), toChildSource(childPeerId));
        }
        await runInboundWorkDueNow(fixture);
        expect(toWrittenKinds(commits.mock.calls[0]![0])).toEqual(expect.arrayContaining(['set-control-pending', 'forward-message']));
        commits.mockClear();

        const retried = { ...msg, forwarding: { nextHopPeerIds: [INBOUND_TEST_SELF_PEER_ID] } };
        await fixture.runtime.admitIncomingMessage(
            retried,
            INBOUND_TEST_SOURCE,
            createRelayPlanner([...FIRST_CHILD_PEER_IDS, LATE_PLACED_PEER_ID])
        );
        await runInboundWorkDueNow(fixture);

        const kinds = commits.mock.calls.flatMap(([bundle]) => toWrittenKinds(bundle));
        expect(kinds).toContain('send-control');
        expect(kinds).not.toContain('set-control-pending');
        expect(kinds).not.toContain('set-control-owners');
        expect(kinds).not.toContain('forward-message');
    });
});
