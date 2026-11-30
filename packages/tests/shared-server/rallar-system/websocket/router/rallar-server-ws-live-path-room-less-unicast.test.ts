// R21 of plans/active/alm-v1-production-readiness.md: a unicast that names no room, sent over WS where the router owns
// the fan-out, travels as the router's `peer` live notice, as a room unicast does. Its receipt is not built yet.
import { describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

import { receiverAck } from '../../../../shared/services/ws-queue-box-server-receipt-fixture.ts';
import {
    advanceLiveRoomClock,
    connectLiveRoomSession,
    createLiveRoomClusterFixture,
    LIVE_ROOM_HOLD_SESSION_ID,
    LIVE_ROOM_OTHER_SCOPE_SESSION_ID,
    offerLiveRoomSendClaimedByB,
    offerLiveRoomSends,
    readLiveRoomReceiptLines,
    readMessageCopies,
    type LiveRoomClusterFixture
} from './live-room-cluster-fixture.ts';
import { LIVE_ROOM_ORIGIN, LIVE_ROOM_SESSION_IDS, LiveRoom } from './live-room.ts';
import { createRoomLessUnicast, readOriginAcks, ROOM_LESS_UNICAST_LIFETIME_MS as LIFETIME_MS, type RoomLessUnicastInput } from './room-less-unicast.ts';

/** The default receipt policy's ACK timeout: the wait before a send whose NOTIFY failed is published again. */
const ACK_TIMEOUT_MS = 2_000;
/** Over the 8,000 bytes below which a notice carries the message inline, so it carries the message's key instead. */
const KEY_NOTICE_TEXT = 'x'.repeat(9_000);

describe('a unicast that names no room, across two instances', () => {
    it.each(['none', 'receiver'] as const)('is written once to its addressee on the other instance, `%s`', async (ack) => {
        // Pins the R21 loss: the WS server forwarded it, and only to sockets on the instance that claimed the forward.
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);

        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack })]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(r2), readMessageCopies(origin)]).toEqual([['m-1'], []]);
        expect(fixture.bus.notices.map((notice) => notice.delivery)).toEqual(['inline']);
    });

    it('of 8,000 bytes or more is written once to its addressee on the other instance, as the key of its stored row', async () => {
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);

        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack: 'none', text: KEY_NOTICE_TEXT })]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(r2), readMessageCopies(origin)]).toEqual([['m-1'], []]);
        expect(fixture.bus.notices.map((notice) => notice.delivery)).toEqual(['inbound-key']);
    });

    it('is written once to its addressee on the instance it was sent on', async () => {
        // Pins a second copy: the WS server's own forward beside the router's publication.
        const fixture = await createFixture();
        const { a } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r1 = await connectLiveRoomSession(a, 'r1', undefined);

        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: 'r1', ack: 'receiver' })]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(r1), readMessageCopies(origin)]).toEqual([['m-1'], []]);
    });

    it('is written to no socket authenticated in another workspace, on either instance', async () => {
        // Pins the peer notice reaching a session id that only names the addressee in another scope.
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const otherOnA = await connectLiveRoomSession(a, LIVE_ROOM_OTHER_SCOPE_SESSION_ID, undefined);
        const otherOnB = await connectLiveRoomSession(b, LIVE_ROOM_OTHER_SCOPE_SESSION_ID, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);
        const sends = [
            createSend(fixture, { msgId: 'm-1', toPeerId: LIVE_ROOM_OTHER_SCOPE_SESSION_ID, ack: 'none' }),
            createSend(fixture, { msgId: 'm-2', toPeerId: 'r2', ack: 'none' })
        ];

        await offerLiveRoomSends(fixture, sends);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(otherOnA), readMessageCopies(otherOnB), readMessageCopies(r2)]).toEqual([[], [], ['m-2']]);
    });

    it('is handed to the server application\'s topic handler once, on the instance that admitted it', async () => {
        // Pins the ruling "Yes, as a room unicast": the handlers never saw a unicast outside a room.
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(b, 'r2', undefined);

        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack: 'receiver' })]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([[...a.handledMsgIds], [...b.handledMsgIds]]).toEqual([['m-1'], []]);
    });

    it('is published again once after its first NOTIFY failed', async () => {
        // Pins limit 13 of the WS server README for a send that names no room.
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);
        fixture.bus.failNextPublish();

        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack: 'none' })]);
        expect(readMessageCopies(r2)).toEqual([]);
        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS);
        expect(readMessageCopies(r2)).toEqual(['m-1']);

        await advanceLiveRoomClock(fixture, LIFETIME_MS);
        expect([readMessageCopies(r2), readMessageCopies(origin), fixture.bus.notices.length]).toEqual([['m-1'], [], 1]);
    });

    it.each([
        { addressee: 'r1', instance: 'a' as const },
        { addressee: 'r2', instance: 'b' as const }
    ])('of 8,000 bytes or more is written once to its addressee on instance $instance', async ({ addressee, instance }) => {
        // Pins the oversized peer notice that reached nobody, not even a socket on the instance that published it.
        const fixture = await createFixture();
        const origin = await connectLiveRoomSession(fixture.instances.a, LIVE_ROOM_ORIGIN, undefined);
        const recipient = await connectLiveRoomSession(fixture.instances[instance], addressee, undefined);
        const sent = createSend(fixture, { msgId: 'm-1', toPeerId: addressee, ack: 'none', text: KEY_NOTICE_TEXT });

        await offerLiveRoomSends(fixture, [sent]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(recipient), readMessageCopies(origin)]).toEqual([['m-1'], []]);
        expect(fixture.bus.notices.map((notice) => notice.delivery)).toEqual(['inbound-key']);
    });

    it.each([
        { ack: 'none' as const, acks: [] },
        { ack: 'hop' as const, acks: ['ack:server:delivered'] },
        { ack: 'subtree' as const, acks: ['ack:server:delivered'] },
        { ack: 'receiver' as const, acks: [] }
    ])('answers the origin of an `$ack` send only for the server, never for its addressee', async ({ ack, acks }) => {
        // Pins the server's own ACK standing in for the addressee's: a `receiver` send has no receipt yet. `hop` and
        // `subtree` read the server's `delivered`, as a room unicast's do.
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);

        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack })]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect(readMessageCopies(r2)).toEqual(['m-1']);
        expect([readOriginAcks(origin, 'm-1'), readLiveRoomReceiptLines(origin, 'm-1')]).toEqual([acks, []]);
    });

    it('refuses the addressee\'s ACK of a `receiver` send, and its origin still reads nothing', async () => {
        // Pins the addressee's ACK reaching the origin, or opening a receipt this pull request does not build.
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);
        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack: 'receiver' })]);

        const ack = receiverAck({ msgId: 'm-1', originPeerId: LIVE_ROOM_ORIGIN, recipient: 'r2', nowMs: fixture.clock.nowMs });
        const answer = await b.service.acceptIncomingMessage(ack, 'r2');
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(r2), answer.left?.code]).toEqual([['m-1'], 'unauthorized']);
        expect([readOriginAcks(origin, 'm-1'), readLiveRoomReceiptLines(origin, 'm-1')]).toEqual([[], []]);
    });

    it.each([
        { addressee: 'r1', instance: 'a' as const },
        { addressee: 'r2', instance: 'b' as const }
    ])('is written once to its addressee on $instance when instance b claims the stored send', async ({ addressee, instance }) => {
        // Pins the R21 mechanism: the instance that claims the work, not the one that admitted it, decides delivery.
        const fixture = await createLiveRoomClusterFixture({
            room: new LiveRoom([...LIVE_ROOM_SESSION_IDS, LIVE_ROOM_HOLD_SESSION_ID]),
            volatileInbound: false,
            livePublication: true
        });
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const recipient = await connectLiveRoomSession(fixture.instances[instance], addressee, undefined);

        await offerLiveRoomSendClaimedByB(fixture, createSend(fixture, { msgId: 'm-1', toPeerId: addressee, ack: 'none' }));
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(recipient), readMessageCopies(origin)]).toEqual([['m-1'], []]);
        expect([a.handledMsgIds.filter((id) => id === 'm-1'), [...b.handledMsgIds]]).toEqual([[], ['m-1']]);
    });

    it('addressed to its own sender is written to nobody and handed to no handler', async () => {
        // Pins a unicast to its own sender, which the planner gives no next hop, being handed to the router.
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const originOnA = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const originOnB = await connectLiveRoomSession(b, LIVE_ROOM_ORIGIN, undefined);

        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: LIVE_ROOM_ORIGIN, ack: 'none' })]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(originOnA), readMessageCopies(originOnB), [...a.handledMsgIds, ...b.handledMsgIds]])
            .toEqual([[], [], []]);
    });
});

async function createFixture(): Promise<LiveRoomClusterFixture> {
    return await createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication: true });
}

/** A room-less unicast of the origin's, sent now. */
function createSend(fixture: LiveRoomClusterFixture, input: Omit<RoomLessUnicastInput, 'nowMs'>): ALMessage {
    return createRoomLessUnicast({ ...input, nowMs: fixture.clock.nowMs });
}
