// R21 of plans/active/alm-v1-production-readiness.md: a unicast that names no room, sent over WS where the router owns
// the fan-out, travels as the router's `peer` live notice, as a room unicast does. Its receipt is not built yet.
import { describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_ACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { decodeALAckPayload } from '@shared/al-contracts/al-control-value-codec.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';

import type { SimulatedWebSocket } from '../../../../shared/native-websocket-fixture.ts';
import {
    advanceLiveRoomClock,
    connectLiveRoomSession,
    createLiveRoomClusterFixture,
    LIVE_ROOM_OTHER_SCOPE_SESSION_ID,
    LIVE_ROOM_OUTSIDE_TOPIC_ID,
    offerLiveRoomSends,
    readLiveRoomReceiptLines,
    readMessageCopies,
    type LiveRoomClusterFixture
} from './live-room-cluster-fixture.ts';
import { createLiveRoomSend, LIVE_ROOM_ORIGIN, LIVE_ROOM_SESSION_IDS, LiveRoom } from './live-room.ts';

const LIFETIME_MS = 10_000;
/** The default receipt policy's ACK timeout: the wait before a send whose NOTIFY failed is published again. */
const ACK_TIMEOUT_MS = 2_000;
/** Over the 8,000 bytes below which a notice carries the message inline, so it carries the message's key instead. */
const KEY_NOTICE_TEXT = 'x'.repeat(9_000);

interface RoomLessUnicastInput {
    readonly msgId: string;
    readonly toPeerId: string;
    /** `hop` is asked as the QoS ACK algorithm, the server's own answer; the others as the delivery's receipt. */
    readonly ack: 'none' | 'hop' | 'receiver';
    readonly text?: string;
}

describe('a unicast that names no room, across two instances', () => {
    it.each(['none', 'receiver'] as const)('is written once to its addressee on the other instance, `%s`', async (ack) => {
        // Pins the R21 loss: the WS server forwarded it, and only to sockets on the instance that claimed the forward.
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);

        await offerLiveRoomSends(fixture, [createRoomLessUnicast(fixture, { msgId: 'm-1', toPeerId: 'r2', ack })]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(r2), readMessageCopies(origin)]).toEqual([['m-1'], []]);
        expect(fixture.bus.notices.map((notice) => notice.delivery)).toEqual(['inline']);
    });

    it('is written once to its addressee on the instance it was sent on', async () => {
        // Pins a second copy: the WS server's own forward beside the router's publication.
        const fixture = await createFixture();
        const { a } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r1 = await connectLiveRoomSession(a, 'r1', undefined);

        await offerLiveRoomSends(fixture, [createRoomLessUnicast(fixture, { msgId: 'm-1', toPeerId: 'r1', ack: 'receiver' })]);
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
        const sent = createRoomLessUnicast(fixture, { msgId: 'm-1', toPeerId: LIVE_ROOM_OTHER_SCOPE_SESSION_ID, ack: 'none' });

        await offerLiveRoomSends(fixture, [sent]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(otherOnA), readMessageCopies(otherOnB)]).toEqual([[], []]);
    });

    it('is handed to the server application\'s topic handler once, on the instance that admitted it', async () => {
        // Pins the ruling "Yes, as a room unicast": the handlers never saw a unicast outside a room.
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(b, 'r2', undefined);

        await offerLiveRoomSends(fixture, [createRoomLessUnicast(fixture, { msgId: 'm-1', toPeerId: 'r2', ack: 'receiver' })]);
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

        await offerLiveRoomSends(fixture, [createRoomLessUnicast(fixture, { msgId: 'm-1', toPeerId: 'r2', ack: 'none' })]);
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
        const sent = createRoomLessUnicast(fixture, { msgId: 'm-1', toPeerId: addressee, ack: 'none', text: KEY_NOTICE_TEXT });

        await offerLiveRoomSends(fixture, [sent]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(recipient), readMessageCopies(origin)]).toEqual([['m-1'], []]);
        expect(fixture.bus.notices.map((notice) => notice.delivery)).toEqual(['inbound-key']);
    });

    it.each([
        { ack: 'none' as const, controls: [] },
        { ack: 'hop' as const, controls: ['ack:server'] },
        { ack: 'receiver' as const, controls: [] }
    ])('answers the origin of an `$ack` send only for the server, never for its addressee', async ({ ack, controls }) => {
        // Pins the server's own ACK standing in for the addressee's: a `receiver` send has no receipt yet.
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);

        await offerLiveRoomSends(fixture, [createRoomLessUnicast(fixture, { msgId: 'm-1', toPeerId: 'r2', ack })]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect(readMessageCopies(r2)).toEqual(['m-1']);
        expect([readControlSenders(origin, 'm-1'), readLiveRoomReceiptLines(origin, 'm-1')]).toEqual([controls, []]);
    });
});

async function createFixture(): Promise<LiveRoomClusterFixture> {
    return await createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication: true });
}

/** An at-least-once send of the origin's to one session, outside any room, asking the receipt `ack`. */
function createRoomLessUnicast(fixture: LiveRoomClusterFixture, input: RoomLessUnicastInput): ALMessage {
    const send = createLiveRoomSend({ msgId: input.msgId, nowMs: fixture.clock.nowMs, lifetimeMs: LIFETIME_MS, ack: 'none' });
    return {
        ...send,
        route: { ...send.route, topicId: LIVE_ROOM_OUTSIDE_TOPIC_ID },
        targets: { mode: 'unicast', toPeerId: input.toPeerId },
        ...(input.ack === 'hop'
            ? { delivery: { reliability: 'at-least-once', ack: 'none' }, qos: { ack: { algo: 'hop' } } }
            : { delivery: { reliability: 'at-least-once', ack: input.ack } }),
        payload: input.text === undefined ? send.payload : { ...send.payload, resource: JSON.stringify({ text: input.text }) }
    };
}

/** Each ACK the origin's socket was written for `msgId`, as `ack:<the peer it speaks for>`. */
function readControlSenders(origin: SimulatedWebSocket, msgId: string): readonly string[] {
    return origin.sent
        .map((frame) => decodePersistedALMessage(frame))
        .filter((message) => message.payload.typeId === AL_CONTROL_ACK_TYPE_ID)
        .map((message) => decodeALAckPayload(JSON.parse(message.payload.resource)))
        .filter((ack) => ack.ackedMsgId === msgId)
        .map((ack) => `ack:${ack.fromPeerId}`);
}
