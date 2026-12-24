// A room unicast of 8,000 bytes or more, on a server with a live publication, crosses as the key of its stored row and
// reaches its addressee on either instance. Two controls keep the size the only difference: the same send below the
// limit, and the same bytes to the same session as a room broadcast.
import { describe, expect, it } from 'vitest';

import type { DecideSessionRouteDelivery } from '@shared-server/rallar-system/websocket/session-route/session-route-delivery.ts';
import { newALBroadcastMessage, newALRoute, type ALMessage, type ALTargets } from '@shared/al-contracts/al-contract.ts';

import {
    advanceLiveRoomClock,
    confirmLiveRoomSends,
    connectLiveRoomSession,
    createLiveRoomClusterFixture,
    LIVE_ROOM_OUTSIDE_TOPIC_ID,
    offerLiveRoomSends,
    readLiveRoomReceiptLines,
    readMessageCopies,
    type LiveRoomClusterFixture
} from './live-room-cluster-fixture.ts';
import { createLiveRoomSend, LIVE_ROOM_ORIGIN, LIVE_ROOM_REF, LIVE_ROOM_SESSION_IDS, LiveRoom } from './live-room.ts';

interface RoomSendInput {
    readonly ack: 'receiver' | 'none';
    readonly text: string;
    readonly targets: ALTargets;
}

const LIFETIME_MS = 10_000;
/** The default receipt policy's ACK timeout, after which an unconfirmed copy is sent again. */
const ACK_TIMEOUT_MS = 2_000;
const LIVE_ROOM_SCOPE = { applicationId: LIVE_ROOM_REF.applicationId, workspaceId: LIVE_ROOM_REF.workspaceId };
/** A payload whose notice stays under the 8,000 bytes below which a notice carries the message inline. */
const INLINE_NOTICE_TEXT = 'x'.repeat(1_000);
/** A payload whose inline notice is over 8,000 bytes, so the message can only cross as the key of its stored row. */
const LARGE_NOTICE_TEXT = 'x'.repeat(9_000);

describe('a room unicast on an undeclared topic, live-only across two instances', () => {
    it('delivers a unicast below the notice limit to its addressee on the other instance and completes its receipt', async () => {
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r1 = await connectLiveRoomSession(a, 'r1', undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);

        await offerLiveRoomSends(fixture, [createRoomSend(fixture, { ack: 'receiver', text: INLINE_NOTICE_TEXT, targets: toRoomUnicast('r2') })]);
        await confirmLiveRoomSends(fixture, [{ instance: b, recipient: 'r2', msgId: 'm-1' }]);

        expect([readMessageCopies(r2), readMessageCopies(r1)]).toEqual([['m-1'], []]);
        expect(fixture.bus.notices.map((notice) => notice.delivery)).toEqual(['inline']);
        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual(['admitted:', 'complete:r2']);
    });

    it('delivers the large payload to the same session when it is sent as a room broadcast that names it alone', async () => {
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r1 = await connectLiveRoomSession(a, 'r1', undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);
        const targets: ALTargets = { mode: 'broadcast', scope: 'room', groupRef: LIVE_ROOM_REF, recipientPeerIds: ['r2'] };

        await offerLiveRoomSends(fixture, [createRoomSend(fixture, { ack: 'none', text: LARGE_NOTICE_TEXT, targets })]);

        expect([readMessageCopies(r2), readMessageCopies(r1)]).toEqual([['m-1'], []]);
        expect(fixture.bus.notices.map((notice) => notice.delivery)).toEqual(['inbound-key']);
    });

    it('delivers a large unicast to its addressee on the other instance through one key notice', async () => {
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r1 = await connectLiveRoomSession(a, 'r1', undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);

        await offerLiveRoomSends(fixture, [createRoomSend(fixture, { ack: 'none', text: LARGE_NOTICE_TEXT, targets: toRoomUnicast('r2') })]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(r2), readMessageCopies(r1)]).toEqual([['m-1'], []]);
        expect(fixture.bus.notices.map((notice) => notice.delivery)).toEqual(['inbound-key']);
        expect([...a.handledMsgIds, ...b.handledMsgIds]).toEqual(['m-1']);
        expect(origin.sent).toEqual([]);
    });

    it('delivers a large unicast to its addressee on the instance that admitted it', async () => {
        const fixture = await createFixture();
        const { a } = fixture.instances;
        await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r1 = await connectLiveRoomSession(a, 'r1', undefined);

        await offerLiveRoomSends(fixture, [createRoomSend(fixture, { ack: 'none', text: LARGE_NOTICE_TEXT, targets: toRoomUnicast('r1') })]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect(readMessageCopies(r1)).toEqual(['m-1']);
        expect(fixture.bus.notices.map((notice) => notice.delivery)).toEqual(['inbound-key']);
    });

    it('completes the receipt of a large unicast once its addressee\'s ACK is counted', async () => {
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);

        await offerLiveRoomSends(fixture, [createRoomSend(fixture, { ack: 'receiver', text: LARGE_NOTICE_TEXT, targets: toRoomUnicast('r2') })]);
        await confirmLiveRoomSends(fixture, [{ instance: b, recipient: 'r2', msgId: 'm-1' }]);

        expect(readMessageCopies(r2)).toEqual(['m-1']);
        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual(['admitted:', 'complete:r2']);
    });

    it('sends a large unicast again as a second key notice once its addressee\'s socket lost the first copy', async () => {
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r1 = await connectLiveRoomSession(b, 'r1', undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', { msgId: 'm-1', copies: 1 });

        await offerLiveRoomSends(fixture, [createRoomSend(fixture, { ack: 'receiver', text: LARGE_NOTICE_TEXT, targets: toRoomUnicast('r2') })]);
        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS - 500);
        expect([readMessageCopies(r2), fixture.bus.notices.length]).toEqual([[], 1]);

        await advanceLiveRoomClock(fixture, 500);
        expect([readMessageCopies(r2), readMessageCopies(r1)]).toEqual([['m-1'], []]);
        expect(fixture.bus.notices.map((notice) => notice.delivery)).toEqual(['inbound-key', 'inbound-key']);

        await confirmLiveRoomSends(fixture, [{ instance: b, recipient: 'r2', msgId: 'm-1' }]);
        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual(['admitted:', 'complete:r2']);
    });
});

describe('a server unicast with no stored row, live-only across two instances', () => {
    it('reaches its session\'s connection on instance b alone when instance a still holds the session\'s old socket', async () => {
        const current = new Set<Parameters<DecideSessionRouteDelivery>[0]>();
        const fixture = await createLiveRoomClusterFixture({
            room: new LiveRoom(LIVE_ROOM_SESSION_IDS),
            volatileInbound: false,
            livePublication: true,
            decideDelivery: (connection) => current.has(connection) ? 'write' : 'not-here'
        });
        const { a, b } = fixture.instances;
        // The session reconnected to instance b; instance a has heard, and its old socket there is not yet closed.
        const stale = await connectLiveRoomSession(a, 'r1', undefined);
        const live = await connectLiveRoomSession(b, 'r1', undefined);
        current.add(b.server.connections.get('r1')!);
        const message = createServerUnicast(fixture, 'r1');

        const result = await a.router.publish({ message, fanout: 'live-only', scope: LIVE_ROOM_SCOPE });

        expect(result.status).toBe('cluster-published');
        expect([readMessageCopies(live), readMessageCopies(stale)]).toEqual([['s-1'], []]);
        expect(fixture.bus.notices.map((notice) => notice.delivery)).toEqual(['inline']);
    });
});

function createFixture(): Promise<LiveRoomClusterFixture> {
    return createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication: true });
}

function toRoomUnicast(toPeerId: string): ALTargets {
    return { mode: 'unicast', toPeerId, groupRef: LIVE_ROOM_REF };
}

/** The at-least-once send `m-1` of the origin's to the room, sent now and living `LIFETIME_MS`. */
function createRoomSend(fixture: LiveRoomClusterFixture, input: RoomSendInput): ALMessage {
    const send = createLiveRoomSend({ msgId: 'm-1', nowMs: fixture.clock.nowMs, lifetimeMs: LIFETIME_MS, ack: input.ack });
    return { ...send, targets: input.targets, payload: { ...send.payload, resource: JSON.stringify({ text: input.text }) } };
}

/** A server reply `s-1` to `toPeerId` outside any room, as a handler sends one. */
function createServerUnicast(fixture: LiveRoomClusterFixture, toPeerId: string): ALMessage {
    const base = newALBroadcastMessage({
        createdAtEpochMs: fixture.clock.nowMs,
        senderId: 'server',
        route: newALRoute(LIVE_ROOM_OUTSIDE_TOPIC_ID, 'reply', 's-1'),
        scope: 'all',
        typeId: `${LIVE_ROOM_OUTSIDE_TOPIC_ID}.v1`,
        resource: { text: 'reply' }
    });
    return { ...base, id: { ...base.id, msgId: 's-1' }, targets: { mode: 'unicast', toPeerId } };
}
