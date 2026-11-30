import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_LIVE_CHANNEL_TTL_MS } from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';

import {
    acceptMeshLayout,
    createLayoutMesh,
    exchangeUntilQuiet,
    readAdmissionReasons,
    toOpenEdgePeerIds,
    toPromotedLayout,
    type LayoutMesh,
    type SessionNextHops
} from './rtc-layout-mesh-fixture.ts';
import {
    createOriginSnapshot,
    enqueueAndDrain,
    ORIGIN_ROOM,
    readCopies,
    toOriginSnapshotAfterLeave,
    useFakeClock
} from './rtc-origin-overlay-fixture.ts';

/**
 * The relay `b` of the chain `a`, `b`, `c` leaves the room (`rooms.leave`). The server writes its departure at once and
 * plans the next layout, which puts `c` on an edge from `a`, about a second later. A live frame the origin sends in that
 * gap must still reach `c`, the subscriber below the relay: make-before-break covers only a planned re-plan, whose
 * replaced edges stay up, and a live frame is never sent again.
 */

const SESSION_IDS = ['a', 'b', 'c'];

const RELAY_CHAIN: SessionNextHops = { a: ['b'], b: ['a', 'c'], c: ['b'] };

/** The layout the server plans once `b` has left: `c` hangs below the origin. */
const AFTER_LEAVE: SessionNextHops = { a: ['c'], c: ['a'] };

const EXCHANGE_COPY_BUDGET = 20;

/** The open edges of each session: the relay chain's, and those of every further layout given, as early dial leaves them. */
function createRelayChainMesh(earlyDialled: readonly SessionNextHops[]): LayoutMesh {
    return createLayoutMesh({
        snapshot: createOriginSnapshot(SESSION_IDS, 4),
        initialTree: RELAY_CHAIN,
        sessionIds: SESSION_IDS,
        openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, [RELAY_CHAIN, ...earlyDialled]),
        copyBudget: EXCHANGE_COPY_BUDGET
    });
}

/** `a` and `c` take the snapshot without `b`; `b` itself has not seen its own leave yet. */
function acceptLeaveAtOriginAndSubscriber(mesh: LayoutMesh): ReturnType<typeof toOriginSnapshotAfterLeave> {
    const afterLeave = toOriginSnapshotAfterLeave(mesh.snapshot, 'b');
    mesh.origin.groups.accept('room', afterLeave);
    mesh.peers.get('c')!.acceptSnapshot(afterLeave);
    return afterLeave;
}

/** `b`'s lanes close: no edge of the mesh reaches `b` any more, nor leaves it. */
async function closeRelayEdges(mesh: LayoutMesh): Promise<LayoutMesh> {
    mesh.origin.ready.peerIds = mesh.origin.ready.peerIds.filter((peerId) => peerId !== 'b');
    await mesh.peers.get('c')!.closeEdge('b');
    const edges = new Map(
        [...mesh.edges]
            .filter(([fromPeerId]) => fromPeerId !== 'b')
            .map(([fromPeerId, toPeerIds]) => [fromPeerId, toPeerIds.filter((toPeerId) => toPeerId !== 'b')])
    );
    return { ...mesh, edges };
}

/** One frame of a live position stream: best-effort, no receipt, volatile, stale after a second. */
function createLiveFrame(resourceId: string): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'position', resourceId, contextId: 'room' },
            groupRef: ORIGIN_ROOM,
            typeId: 'position.frame.v1',
            resource: { resourceId },
            options: {
                reliability: 'best-effort',
                ack: 'none',
                ttlMs: AL_LIVE_CHANNEL_TTL_MS,
                qos: { durability: { algo: 'volatile' } }
            }
        }
    );
}

/**
 * What each session did with the frame, for a failure message, and the subscriber's room verdict now for a copy of it
 * from each of its possible parents, whether or not one was carried.
 */
function describeFrame(mesh: LayoutMesh, frame: ALMessage, sent: ALOutboundEnqueueResult): string {
    const subscriber = mesh.peers.get('c')!;
    return JSON.stringify({
        originVerdict: sent.verdict,
        originCopies: Object.fromEntries(['b', 'c'].map((peerId) => [peerId, readCopies(mesh.origin.channels[peerId]!.sent, frame)])),
        relayAdmission: readAdmissionReasons(mesh.peers.get('b')!, frame),
        subscriberAdmission: readAdmissionReasons(subscriber, frame),
        subscriberVerdictFromA: subscriber.readRoomAdmission(frame, 'a').kind,
        subscriberVerdictFromB: subscriber.readRoomAdmission(frame, 'b')
    });
}

describe('a live frame across a relay\'s leave, before the next layout is accepted', () => {
    useFakeClock();

    // `b` has not torn down yet: its lanes to `a` and `c` are still open, and it still holds the room with itself in it
    // and the relay chain, so it would relay a copy it is given. No other edge is open.
    it('a live frame the origin sends while the leaving relay still holds its lanes open reaches the subscriber below the relay', async () => {
        const mesh = createRelayChainMesh([]);
        acceptLeaveAtOriginAndSubscriber(mesh);
        const frame = createLiveFrame('relay-still-up');

        const sent = await enqueueAndDrain(mesh.origin.manager, frame);
        await exchangeUntilQuiet(mesh);

        expect(readCopies(mesh.peers.get('c')!.delivered, frame), describeFrame(mesh, frame, sent)).toBe(1);
    });

    it('once the origin and the subscriber accept the next layout over the open edge `a`-`c`, the live frame reaches the subscriber', async () => {
        const mesh = await closeRelayEdges(createRelayChainMesh([AFTER_LEAVE]));
        const afterLeave = acceptLeaveAtOriginAndSubscriber(mesh);
        for (const sessionId of ['a', 'c']) {
            acceptMeshLayout({ ...mesh, snapshot: afterLeave }, sessionId, toPromotedLayout(AFTER_LEAVE));
        }
        const frame = createLiveFrame('next-layout');

        const sent = await enqueueAndDrain(mesh.origin.manager, frame);
        await exchangeUntilQuiet(mesh);

        expect(readCopies(mesh.peers.get('c')!.delivered, frame), describeFrame(mesh, frame, sent)).toBe(1);
    });
});
