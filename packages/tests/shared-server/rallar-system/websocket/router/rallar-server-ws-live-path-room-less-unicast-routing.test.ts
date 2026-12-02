// R21 of plans/active/alm-v1-production-readiness.md: a unicast that names no room is handed to the router as a room
// unicast is, so the topic's fan-out, its handlers and its proxy rules govern it ("R21's delivery on an outbox topic").
import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_NACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AppTopics } from '@shared/api/api-config.ts';

import type { SimulatedWebSocket } from '../../../../shared/native-websocket-fixture.ts';
import {
    advanceLiveRoomClock,
    confirmLiveRoomSends,
    connectLiveRoomSession,
    createLiveRoomClusterFixture,
    offerLiveRoomSends,
    readLiveRoomReceiptLines,
    readMessageCopies,
    type LiveRoomClusterFixture,
    type LiveRoomInstance
} from './live-room-cluster-fixture.ts';
import { LIVE_ROOM_ORIGIN, LIVE_ROOM_SESSION_IDS, LiveRoom } from './live-room.ts';
import { createRoomLessUnicast, ROOM_LESS_UNICAST_LIFETIME_MS, type RoomLessUnicastInput } from './room-less-unicast.ts';

describe('a unicast that names no room, as the topic governs it', () => {
    it('is written once to its addressee through the router when the API has no live publication', async () => {
        // Pins the memory API: no notice, the router's own local write.
        const fixture = await createFixture(false);
        const { a } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r1 = await connectLiveRoomSession(a, 'r1', undefined);

        await offerAndSettle(fixture, createSend(fixture, { msgId: 'm-1', toPeerId: 'r1', ack: 'none' }));

        expect([readMessageCopies(r1), readMessageCopies(origin), fixture.bus.notices.length]).toEqual([['m-1'], [], 0]);
        expect(a.handledMsgIds).toEqual(['m-1']);
    });

    it('is redirected by a proxy rule that suppresses the topic\'s own fan-out', async () => {
        // Pins the ruling "A proxy rule can suppress or redirect it, as for a room unicast".
        const fixture = await createFixture(true);
        const { a, b } = fixture.instances;
        await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r1 = await connectLiveRoomSession(a, 'r1', undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);
        for (const instance of [a, b]) {
            instance.router.proxy({
                from: { topicId: 'app.redirected' },
                targets: () => ({ mode: 'unicast', toPeerId: 'r1' }),
                suppressDefaultFanout: true
            });
        }

        await offerAndSettle(fixture, createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack: 'none', topicId: 'app.redirected' }));

        expect([readMessageCopies(r1), readMessageCopies(r2)]).toEqual([['m-1'], []]);
    });

    it('on an `outbox` topic is enqueued and written once to its addressee on the other instance', async () => {
        // Pins the ruling "Approve: the topic's fan-out governs": the outbox carries it, not a live notice.
        const fixture = await createFixture(true);
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);
        defineTopic([a, b], 'app.outboxed', 'outbox');

        await offerAndSettle(fixture, createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack: 'none', topicId: 'app.outboxed' }));

        expect([readMessageCopies(r2), readMessageCopies(origin), fixture.bus.notices.length]).toEqual([['m-1'], [], 0]);
    });

    it.each([
        { case: 'acknowledges it', confirms: true, receipts: ['admitted:', 'complete:r2'] },
        { case: 'never acknowledges it', confirms: false, receipts: ['admitted:', 'timed-out:'] }
    ])('asking `receiver` on an `outbox` topic is enqueued, and its receipt ends when the addressee $case', async ({ confirms, receipts }) => {
        // Pins the ruling "Lift it for a WS unicast": the server's outbound planner refused such a unicast, so it was
        // dropped while its origin read `admitted` and then `timed-out`.
        const fixture = await createFixture(true);
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);
        defineTopic([a, b], 'app.outboxed', 'outbox');

        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack: 'receiver', topicId: 'app.outboxed' })]);
        if (confirms) {
            await confirmLiveRoomSends(fixture, [{ instance: b, recipient: 'r2', msgId: 'm-1' }]);
        }
        await advanceLiveRoomClock(fixture, ROOM_LESS_UNICAST_LIFETIME_MS);

        expect([readMessageCopies(r2)[0], readLiveRoomReceiptLines(origin, 'm-1'), fixture.bus.notices.length]).toEqual(['m-1', receipts, 0]);
        expect(readFrameTypeIds(origin)).not.toContain(AL_CONTROL_NACK_TYPE_ID);
        if (confirms) {
            expect(readMessageCopies(r2)).toEqual(['m-1']);
        }
    });

    it('on a `none` topic is handed to the topic\'s handler and written to nobody', async () => {
        // Pins the ruling's `none` case: the server's handlers have it, no socket does.
        const fixture = await createFixture(true);
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);
        const handled = defineTopic([a, b], 'app.handled-only', 'none');

        await offerAndSettle(fixture, createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack: 'none', topicId: 'app.handled-only' }));

        expect([readMessageCopies(r2), readMessageCopies(origin), handled]).toEqual([[], [], ['m-1']]);
    });

    it.each([
        { topicId: AppTopics.rtt, typeId: 'app.notice.v1' },
        { topicId: 'al-control', typeId: 'app.notice.v1' }
    ])('on the middleware-owned topic `$topicId` reaches nobody, and its sender reads nothing', async ({ topicId, typeId }) => {
        // Pins what the sender reads of a client unicast the router leaves to the middleware, which handles none.
        const fixture = await createFixture(true);
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);
        const send = createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack: 'none', topicId });

        await offerAndSettle(fixture, { ...send, payload: { ...send.payload, typeId } });

        expect([readMessageCopies(r2), readFrameTypeIds(origin)]).toEqual([[], []]);
    });
});

async function createFixture(livePublication: boolean): Promise<LiveRoomClusterFixture> {
    return await createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication });
}

function createSend(fixture: LiveRoomClusterFixture, input: Omit<RoomLessUnicastInput, 'nowMs'>): ALMessage {
    return createRoomLessUnicast({ ...input, nowMs: fixture.clock.nowMs });
}

async function offerAndSettle(fixture: LiveRoomClusterFixture, message: ALMessage): Promise<void> {
    await offerLiveRoomSends(fixture, [message]);
    await advanceLiveRoomClock(fixture, ROOM_LESS_UNICAST_LIFETIME_MS);
}

/** Defines the topic on each instance with `fanout`; the msgIds its handlers were handed, on any instance. */
function defineTopic(instances: readonly LiveRoomInstance[], topicId: string, fanout: 'outbox' | 'none'): readonly string[] {
    const handled: string[] = [];
    for (const instance of instances) {
        instance.router.defineTopic({ participation: 'members', topicId, fanout });
        instance.router.on({ topicId }, (message) => {
            handled.push(message.raw.id.msgId);
        });
    }
    return handled;
}

/** The payload type of every frame the socket was written, controls included. */
function readFrameTypeIds(socket: SimulatedWebSocket): readonly string[] {
    return socket.sent.map((frame) => decodePersistedALMessage(frame).payload.typeId);
}
