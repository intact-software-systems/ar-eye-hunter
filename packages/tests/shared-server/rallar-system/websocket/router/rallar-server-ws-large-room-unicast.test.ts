// R22 of plans/active/alm-v1-production-readiness.md: a room unicast of 8,000 bytes or more, on a server with a live
// publication, reaches no addressee while its sender reads `admitted`. The cases marked "R22 pin" hold today's behaviour
// and are turned by the fix; the two unmarked cases are controls: the same send below the limit, and the same bytes to
// the same session as a room broadcast.
import { describe, expect, it, vi } from 'vitest';

import type { ALMessage, ALTargets } from '@shared/al-contracts/al-contract.ts';

import {
    advanceLiveRoomClock,
    confirmLiveRoomSends,
    connectLiveRoomSession,
    createLiveRoomClusterFixture,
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

    // R22 pin. `offerLiveRoomSends` expects the server's answer to the origin's offer to be `admitted`. The server's own
    // topic handler is handed the message, so only the addressee misses it.
    it('writes a large unicast to nobody when its addressee is on the other instance, and tells no instance', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);

        await offerLiveRoomSends(fixture, [createRoomSend(fixture, { ack: 'none', text: LARGE_NOTICE_TEXT, targets: toRoomUnicast('r2') })]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(r2), fixture.bus.notices]).toEqual([[], []]);
        expect([...a.handledMsgIds, ...b.handledMsgIds]).toEqual(['m-1']);
        expect(origin.sent).toEqual([]);
    });

    // R22 pin: the failure returns before the publishing instance writes to its own sockets.
    it('writes a large unicast to nobody when its addressee is on the instance that admitted it', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const fixture = await createFixture();
        const { a } = fixture.instances;
        await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r1 = await connectLiveRoomSession(a, 'r1', undefined);

        await offerLiveRoomSends(fixture, [createRoomSend(fixture, { ack: 'none', text: LARGE_NOTICE_TEXT, targets: toRoomUnicast('r1') })]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(r1), fixture.bus.notices]).toEqual([[], []]);
    });

    // R22 pin: the origin of a receipted large unicast reads `admitted`, and only at the message's deadline a receipt
    // that ends `timed-out`, the same one a silent addressee that was written its copy ends.
    it('ends the receipt of a large unicast as timed-out at its deadline, its addressee written nothing', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);

        await offerLiveRoomSends(fixture, [createRoomSend(fixture, { ack: 'receiver', text: LARGE_NOTICE_TEXT, targets: toRoomUnicast('r2') })]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS - 500);
        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual(['admitted:']);

        await advanceLiveRoomClock(fixture, 500);
        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual(['admitted:', 'timed-out:']);
        expect(readMessageCopies(r2)).toEqual([]);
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
