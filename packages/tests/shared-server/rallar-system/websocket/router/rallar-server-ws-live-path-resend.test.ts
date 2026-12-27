// The rulings M1, M2 and D1 cited below are the maintainer's rulings on R16 of plans/active/alm-v1-production-readiness.md
// (a room copy missed on the default fan-out, resent by the publishing server from memory); slice 4 is that item's
// repair on a server with no live publication, numbered within R16 and not the plan's own slices.
import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_NACK_TYPE_ID, isALControlTypeId } from '@shared/al-contracts/al-control-type-ids.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';

import type { SimulatedWebSocket } from '../../../../shared/native-websocket-fixture.ts';
import { UNREACHED_TRACK_RATE_CAPACITY_LIMITS } from '../../../../shared/services/ws-queue-box-server-ingress-fixture.ts';
import { readOriginReceipts } from '../../../../shared/services/ws-queue-box-server-receipt-fixture.ts';
import {
    advanceLiveRoomClock,
    confirmLiveRoomSends,
    connectLiveRoomSession,
    createLiveRoomClusterFixture,
    offerLiveRoomSends,
    readLiveRoomReceiptLines,
    readMessageCopies,
    type LiveRoomClusterFixture,
    type LiveRoomCopyLoss
} from './live-room-cluster-fixture.ts';
import { createLiveRoomSend, LIVE_ROOM_ORIGIN, LIVE_ROOM_REF, LIVE_ROOM_SESSION_IDS, LiveRoom } from './live-room.ts';

const LIFETIME_MS = 10_000;
/** The default receipt policy's ACK timeout, which is the interval between resends. */
const ACK_TIMEOUT_MS = 2_000;
/** Over the 8,000 bytes below which a notice carries the message inline, so a resend of it carries its key instead. */
const LARGE_TEXT = 'x'.repeat(9_000);

interface LiveRoomResendCase {
    readonly fixture: LiveRoomClusterFixture;
    readonly room: LiveRoom;
    readonly origin: SimulatedWebSocket;
    readonly r1: SimulatedWebSocket;
    readonly r2: SimulatedWebSocket;
}

describe('the publishing server sends a receipted live-path room message again', () => {
    it('stops sending a copy again after three resends', async () => {
        // Pins a resend past the send's retry count. r2 has its copy and never confirms: the lost ACK as the server
        // sees it (D15), which no resend can repair.
        const { fixture, origin, r2 } = await createResendCase(undefined);
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-1', LIFETIME_MS)]);
        await confirmLiveRoomSends(fixture, [{ instance: fixture.instances.a, recipient: 'r1', msgId: 'm-1' }]);

        await advanceLiveRoomClock(fixture, 3 * ACK_TIMEOUT_MS);
        expect(readMessageCopies(r2)).toEqual(['m-1', 'm-1', 'm-1', 'm-1']);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);
        expect(readMessageCopies(r2)).toEqual(['m-1', 'm-1', 'm-1', 'm-1']);
        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual(['admitted:', 'timed-out:r1']);
    });

    it('sends nothing again at or after the message\'s deadline', async () => {
        const { fixture, r2 } = await createResendCase(undefined);
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-5s', 5_000), createReceiptedSend(fixture, 'm-2s', 2_000)]);

        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect(readMessageCopies(r2)).toEqual(['m-5s', 'm-2s', 'm-5s', 'm-5s']);
    });

    it('does not send a copy again to a recipient that left the room', async () => {
        const { fixture, room, r2 } = await createResendCase({ msgId: 'm-1', copies: 1 });
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-1', LIFETIME_MS)]);

        room.leave('r2');
        await advanceLiveRoomClock(fixture, 3 * ACK_TIMEOUT_MS);

        expect(readMessageCopies(r2)).toEqual([]);
    });

    it('does not send a copy again to a recipient whose presence has expired', async () => {
        const { fixture, room, r2 } = await createResendCase({ msgId: 'm-1', copies: 1 });
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-1', LIFETIME_MS)]);

        room.expirePresence('r2');
        await advanceLiveRoomClock(fixture, 3 * ACK_TIMEOUT_MS);

        expect(readMessageCopies(r2)).toEqual([]);
    });

    // An RTC leg handed over for its missing recipients names them alone. On the live path no receipt records anybody
    // outside, so a leaver named alone ends the message as one named beside a recipient that confirmed.
    it.each([
        { named: ['r1', 'r2'], leaves: 'before its copy arrives', copies: 1, afterMs: 0, end: 'timed-out:r1' },
        { named: ['r2'], leaves: 'before its copy arrives', copies: 1, afterMs: 0, end: 'timed-out:' },
        { named: ['r1', 'r2'], leaves: 'after a resend', copies: 2, afterMs: ACK_TIMEOUT_MS, end: 'timed-out:r1' },
        { named: ['r2'], leaves: 'after a resend', copies: 2, afterMs: ACK_TIMEOUT_MS, end: 'timed-out:' }
    ])('ends $end for a copy naming $named when r2, on another instance, leaves $leaves', async ({ named, copies, afterMs, end }) => {
        const { fixture, room, origin } = await createResendCase({ msgId: 'm-1', copies });
        const send = createReceiptedSend(fixture, 'm-1', LIFETIME_MS);
        const targets = { mode: 'multicast' as const, groupRef: LIVE_ROOM_REF, recipientPeerIds: named, snapshotVersion: 3 };
        await offerLiveRoomSends(fixture, [{ ...send, targets }]);
        if (named.includes('r1')) {
            await confirmLiveRoomSends(fixture, [{ instance: fixture.instances.a, recipient: 'r1', msgId: 'm-1' }]);
        }

        await advanceLiveRoomClock(fixture, afterMs);
        room.leave('r2');
        fixture.instances.b.server.closeConnection('r2');
        await advanceLiveRoomClock(fixture, 2 * LIFETIME_MS);

        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual(['admitted:', end]);
        expect(readOriginReceipts([origin], 'm-1').map(({ receipt }) => receipt.outsideAudienceRecipientPeerIds)).toEqual([[], []]);
    });

    it('does not send a copy again for a sender removed from the room, and tells the origin nothing', async () => {
        // Pins D1's refusal, and a refused resend that answers the origin, which was told `admitted`, with a NACK.
        const { fixture, room, origin, r2 } = await createResendCase({ msgId: 'm-1', copies: 1 });
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-1', LIFETIME_MS)]);
        const linesBeforeTick = readLiveRoomReceiptLines(origin, 'm-1');

        room.remove(LIVE_ROOM_ORIGIN);
        await advanceLiveRoomClock(fixture, 3 * ACK_TIMEOUT_MS);

        expect(readMessageCopies(r2)).toEqual([]);
        expect(readControlTypeIds(origin)).not.toContain(AL_CONTROL_NACK_TYPE_ID);
        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual(linesBeforeTick);
    });

    it('sends a copy again though its sender\'s presence has ended', async () => {
        // Pins D1: a resend judges its sender by membership, so a sender that lost its connection keeps the repair.
        const { fixture, room, r2 } = await createResendCase({ msgId: 'm-1', copies: 1 });
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-1', LIFETIME_MS)]);

        room.expirePresence(LIVE_ROOM_ORIGIN);
        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS);

        expect(readMessageCopies(r2)).toEqual(['m-1']);
    });

    it('sends the missed copy of a hop-ordered receipted send again, in the order the sends were published', async () => {
        const { fixture, r2 } = await createResendCase({ msgId: 'm-2', copies: 1 });
        const { a, b } = fixture.instances;
        await offerLiveRoomSends(fixture, [1, 2, 3].map((seq) => createOrderedSend(fixture, seq)));
        await confirmLiveRoomSends(fixture, [
            { instance: a, recipient: 'r1', msgId: 'm-1' },
            { instance: a, recipient: 'r1', msgId: 'm-2' },
            { instance: a, recipient: 'r1', msgId: 'm-3' },
            { instance: b, recipient: 'r2', msgId: 'm-1' }
        ]);

        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS);

        expect(readMessageCopies(r2)).toEqual(['m-1', 'm-3', 'm-2', 'm-3']);
    });

    it('sends a receipted room unicast again to its addressee alone', async () => {
        const { fixture, r1, r2 } = await createResendCase({ msgId: 'm-1', copies: 1 });
        const unicast: ALMessage = {
            ...createReceiptedSend(fixture, 'm-1', LIFETIME_MS),
            targets: { mode: 'unicast', toPeerId: 'r2', groupRef: LIVE_ROOM_REF }
        };
        await offerLiveRoomSends(fixture, [unicast]);

        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS);

        expect([readMessageCopies(r1), readMessageCopies(r2)]).toEqual([[], ['m-1']]);
    });

    it('sends a copy again with the deadline its policy gives the message, which the republication clamps it to', async () => {
        // Pins the policy's deadline reaching the page through the resend: the send asks to be fresh for 5 s and names
        // its own deadline 10 s on, and r2 reads the 5 s one. The store already keeps an unsigned envelope at that
        // deadline, so the republication's clamp is pinned by its own unit case, with a later stored deadline.
        const { fixture, r2 } = await createResendCase({ msgId: 'm-1', copies: 1 });
        const sentAtMs = fixture.clock.nowMs;
        const fresh: ALMessage = {
            ...createReceiptedSend(fixture, 'm-1', LIFETIME_MS),
            qos: { expiry: { algo: 'fresh-until', opts: { maxStalenessMs: 5_000 } } }
        };
        await offerLiveRoomSends(fixture, [fresh]);

        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS);

        expect(readMessageDeadlines(r2)).toEqual([sentAtMs + 5_000]);
    });

    it('sends nothing again once the instance that published has stopped', async () => {
        // Pins ruling M2's stated limit: the schedule lives in the publishing process's memory and dies with it.
        const { fixture, r2 } = await createResendCase({ msgId: 'm-1', copies: 1 });
        const { a, b } = fixture.instances;
        const originOnB = await connectLiveRoomSession(b, LIVE_ROOM_ORIGIN, undefined);
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-1', LIFETIME_MS)]);
        await confirmLiveRoomSends(fixture, [{ instance: a, recipient: 'r1', msgId: 'm-1' }]);

        await a.stop();
        await advanceLiveRoomClock(fixture, 2 * LIFETIME_MS);

        expect(readMessageCopies(r2)).toEqual([]);
        expect(readLiveRoomReceiptLines(originOnB, 'm-1')).toContain('timed-out:r1');
    });

    it('writes a large message\'s resent copy to every admitted session on another instance but the origin\'s', async () => {
        // Pins D3's stated limit: a resend of 8,000 bytes or more travels as a key, which names no recipients, so the
        // receiving instance writes it to the owed recipient, to one that confirmed and to one that left the room but is
        // still connected. On the publishing instance the resend reaches the owed recipients alone.
        const room = new LiveRoom([...LIVE_ROOM_SESSION_IDS, 'r3', 'r4']);
        const fixture = await createLiveRoomClusterFixture({ room, volatileInbound: false, livePublication: true });
        const { a, b } = fixture.instances;
        await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r1 = await connectLiveRoomSession(a, 'r1', undefined);
        const originOnB = await connectLiveRoomSession(b, LIVE_ROOM_ORIGIN, undefined);
        const [r2, r3, r4] = await Promise.all(['r2', 'r3', 'r4'].map(async (sessionId) => await connectLiveRoomSession(b, sessionId, undefined)));
        const send = createReceiptedSend(fixture, 'm-1', LIFETIME_MS);
        await offerLiveRoomSends(fixture, [{ ...send, payload: { ...send.payload, resource: JSON.stringify({ text: LARGE_TEXT }) } }]);
        await confirmLiveRoomSends(fixture, [{ instance: a, recipient: 'r1', msgId: 'm-1' }, { instance: b, recipient: 'r3', msgId: 'm-1' }]);

        room.leave('r4');
        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS);

        expect([r1, r2, r3, r4, originOnB].map(readMessageCopies)).toEqual([['m-1'], ['m-1', 'm-1'], ['m-1', 'm-1'], ['m-1', 'm-1'], []]);
    });

    // Turned by slice 4 (ruling M1 on a server with no live publication): such a server keeps no schedule today.
    it('does not yet send a copy again on a server with no live publication', async () => {
        const fixture = await createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication: false });
        const { a } = fixture.instances;
        await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(a, 'r1', undefined);
        const r2 = await connectLiveRoomSession(a, 'r2', { msgId: 'm-1', copies: 1 });
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-1', LIFETIME_MS)]);

        await advanceLiveRoomClock(fixture, 3 * ACK_TIMEOUT_MS);

        expect(readMessageCopies(r2)).toEqual([]);
    });
});

/** The origin and r1 on instance a, r2 on instance b losing the copies `r2Loss` names, in a room of all three. */
async function createResendCase(r2Loss: LiveRoomCopyLoss | undefined): Promise<LiveRoomResendCase> {
    const room = new LiveRoom(LIVE_ROOM_SESSION_IDS);
    // The ordered cases send three of one track at one instant, past the track rate's burst of 2.
    const fixture = await createLiveRoomClusterFixture({
        room,
        volatileInbound: false,
        livePublication: true,
        capacityLimits: UNREACHED_TRACK_RATE_CAPACITY_LIMITS
    });
    const { a, b } = fixture.instances;
    return {
        fixture,
        room,
        origin: await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined),
        r1: await connectLiveRoomSession(a, 'r1', undefined),
        r2: await connectLiveRoomSession(b, 'r2', r2Loss)
    };
}

function createReceiptedSend(fixture: LiveRoomClusterFixture, msgId: string, lifetimeMs: number): ALMessage {
    return createLiveRoomSend({ msgId, nowMs: fixture.clock.nowMs, lifetimeMs, ack: 'receiver' });
}

/** The `seq`th receipted send of the origin's one ordering key, as `m-<seq>`. */
function createOrderedSend(fixture: LiveRoomClusterFixture, seq: number): ALMessage {
    return { ...createReceiptedSend(fixture, `m-${seq}`, LIFETIME_MS), ordering: { orderingKey: 'k', epoch: 1, seq } };
}

/** The payload type of each control frame a socket was written. */
function readControlTypeIds(socket: SimulatedWebSocket): readonly string[] {
    return socket.sent.map((frame) => decodePersistedALMessage(frame).payload.typeId).filter(isALControlTypeId);
}

/** The deadline each message frame a socket was written carries. */
function readMessageDeadlines(socket: SimulatedWebSocket): readonly (number | undefined)[] {
    return socket.sent
        .map((frame) => decodePersistedALMessage(frame))
        .filter((message) => !isALControlTypeId(message.payload.typeId))
        .map((message) => message.constraints?.expiresAtMs);
}
