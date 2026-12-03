// R21 of plans/active/alm-v1-production-readiness.md, the ruling "A receipt of one": a unicast that names no room and
// asks a receiver receipt is answered as a room unicast is, with a receipt that expects its addressee alone.
import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';

import { readOriginReceipts, readTerminalReceiptIdentities, receiverAck } from '../../../../shared/services/ws-queue-box-server-receipt-fixture.ts';
import {
    advanceLiveRoomClock,
    confirmLiveRoomSends,
    connectLiveRoomSession,
    createLiveRoomClusterFixture,
    LIVE_ROOM_OTHER_SCOPE_SESSION_ID,
    offerLiveRoomSends,
    readLiveRoomReceiptLines,
    readMessageCopies,
    settleLiveRoomCluster,
    type LiveRoomClusterFixture
} from './live-room-cluster-fixture.ts';
import { LIVE_ROOM_ORIGIN, LIVE_ROOM_SESSION_IDS, LiveRoom } from './live-room.ts';
import { createRoomLessUnicast, readOriginAcks, ROOM_LESS_UNICAST_LIFETIME_MS as LIFETIME_MS, type RoomLessUnicastInput } from './room-less-unicast.ts';

/** The default receipt policy's ACK timeout: the receipt's deadline, counted from admission. */
const ACK_TIMEOUT_MS = 2_000;

interface ReceiptSets {
    readonly phase: string;
    readonly expected: readonly string[];
    readonly confirmed: readonly string[];
    readonly outside: readonly string[];
    readonly snapshotVersion: number;
}

describe('a `receiver` unicast that names no room is answered with a receipt of one', () => {
    it.each([
        { addressee: 'r1', instance: 'a' as const },
        { addressee: 'r2', instance: 'b' as const }
    ])('expects its addressee alone and completes on its ACK offered on instance $instance', async ({ addressee, instance }) => {
        // Pins the R21 silence: no receipt record, the addressee's ACK refused, and an origin that reads nothing.
        const fixture = await createFixture();
        const origin = await connectLiveRoomSession(fixture.instances.a, LIVE_ROOM_ORIGIN, undefined);
        const recipient = await connectLiveRoomSession(fixture.instances[instance], addressee, undefined);

        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: addressee, ack: 'receiver' })]);
        expect(readReceiptSets(origin, 'm-1')).toEqual([sets('admitted', [addressee], [])]);
        await confirmLiveRoomSends(fixture, [{ instance: fixture.instances[instance], recipient: addressee, msgId: 'm-1' }]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect(readMessageCopies(recipient)).toEqual(['m-1']);
        expect(readReceiptSets(origin, 'm-1')).toEqual([sets('admitted', [addressee], []), sets('complete', [addressee], [addressee])]);
        expect(readTerminalReceiptIdentities([origin], 'm-1')).toHaveLength(1);
        expect(readOriginAcks(origin, 'm-1')).toEqual([]);
    });

    it.each([
        { case: 'connected and never acknowledging', connects: true },
        { case: 'connected nowhere', connects: false }
    ])('ends `timed-out` at its deadline for an addressee $case', async ({ connects }) => {
        // Pins a receipt that waits past its deadline, or one that ends having confirmed an addressee nobody heard from.
        const fixture = await createFixture();
        const origin = await connectLiveRoomSession(fixture.instances.a, LIVE_ROOM_ORIGIN, undefined);
        if (connects) {
            await connectLiveRoomSession(fixture.instances.b, 'r2', undefined);
        }

        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack: 'receiver' })]);
        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS - 500);
        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual(['admitted:']);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect(readReceiptSets(origin, 'm-1')).toEqual([sets('admitted', ['r2'], []), sets('timed-out', ['r2'], [])]);
        expect(readTerminalReceiptIdentities([origin], 'm-1')).toHaveLength(1);
    });

    it.each([
        { case: 'a session it is not addressed to', sender: 'r1' },
        { case: 'its addressee authenticated in another workspace', sender: LIVE_ROOM_OTHER_SCOPE_SESSION_ID }
    ])('refuses the ACK of $case, which confirms nobody', async ({ sender }) => {
        // Pins a receipt confirmed by an ACK from a session the origin's send could never reach.
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const acknowledging = await connectLiveRoomSession(b, sender, undefined);
        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: LIVE_ROOM_OTHER_SCOPE_SESSION_ID, ack: 'receiver' })]);

        const answer = await b.service.acceptIncomingMessage(ackOf(fixture, sender), sender);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(acknowledging), answer.left?.code]).toEqual([[], 'unauthorized']);
        expect(readReceiptSets(origin, 'm-1')).toEqual([
            sets('admitted', [LIVE_ROOM_OTHER_SCOPE_SESSION_ID], []),
            sets('timed-out', [LIVE_ROOM_OTHER_SCOPE_SESSION_ID], [])
        ]);
    });

    it.each(['none', 'hop'] as const)('refuses its addressee\'s ACK of an `%s` send, which records nothing', async (ack) => {
        // Pins a crafted ACK of a send that asked no receipt counted ahead of a head that never opens.
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(b, 'r2', undefined);
        const sent = createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack });
        await offerLiveRoomSends(fixture, [sent]);

        const answer = await b.service.acceptIncomingMessage(ackOf(fixture, 'r2'), 'r2');

        expect(answer.left?.code).toBe('unauthorized');
        expect(await readRecordedConfirmations(fixture, sent, 'r2')).toEqual([]);
    });

    it('refuses the ACK of a session it is not addressed to as a room receipt does: outside the frozen audience', async () => {
        // Pins the refusal of a head-backed receipt that read no room naming no record guard and no deadline.
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(b, 'r1', undefined);
        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack: 'receiver' })]);

        const answer = await b.service.acceptIncomingMessage(ackOf(fixture, 'r1'), 'r1');

        expect(answer.left).toEqual({ code: 'unauthorized', message: 'AL acknowledgement confirms no recipient of the frozen audience' });
    });

    it('answers a copy its origin sends again on the other instance from the record', async () => {
        // Pins a copy re-sent into silence: its admission found a duplicate and no receipt for it.
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const originOnA = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const originOnB = await connectLiveRoomSession(b, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(b, 'r2', undefined);
        const sent = createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack: 'receiver' });
        await offerLiveRoomSends(fixture, [sent]);
        await confirmLiveRoomSends(fixture, [{ instance: b, recipient: 'r2', msgId: 'm-1' }]);

        expect((await b.service.acceptIncomingMessage(sent, LIVE_ROOM_ORIGIN)).right).toEqual({ kind: 'duplicate', cause: 'dedup-row' });
        await settleLiveRoomCluster(fixture);

        expect(readReceiptSets(originOnB, 'm-1').map(({ phase }) => phase)).toContain('complete');
        expect(readReceiptSets(originOnA, 'm-1').at(-1)).toEqual(sets('complete', ['r2'], ['r2']));
    });

    it('reaches an origin connected only to the instance that did not end the receipt', async () => {
        // Pins the terminal receipt of a unicast with no room staying on the instance whose worker ended it.
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(b, 'r2', undefined);
        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack: 'receiver' })]);
        expect(readReceiptSets(origin, 'm-1')).toEqual([sets('admitted', ['r2'], [])]);

        await a.stop();
        const originOnB = await connectLiveRoomSession(b, LIVE_ROOM_ORIGIN, undefined);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect(readReceiptSets(originOnB, 'm-1')).toEqual([sets('timed-out', ['r2'], [])]);
    });

    it.each([
        { case: 'never confirms', copies: ['m-1', 'm-1', 'm-1', 'm-1'] },
        { case: 'confirms its first copy', copies: ['m-1'] }
    ])('is sent again, as a receipted room send is, to an addressee that $case', async ({ case: name, copies }) => {
        // Pins R16's resend skipping a receipted send that names no room: three resends one ACK timeout apart at most.
        const fixture = await createFixture();
        const { a, b } = fixture.instances;
        await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);

        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack: 'receiver' })]);
        if (name === 'confirms its first copy') {
            await confirmLiveRoomSends(fixture, [{ instance: b, recipient: 'r2', msgId: 'm-1' }]);
        }
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect(readMessageCopies(r2)).toEqual(copies);
    });

    it.each(['none', 'hop', 'subtree'] as const)('opens no receipt for an `%s` send', async (ack) => {
        // Pins a receipt opened for a send that asked none, or that the server answers for itself.
        const fixture = await createFixture();
        const origin = await connectLiveRoomSession(fixture.instances.a, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(fixture.instances.b, 'r2', undefined);

        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: 'r2', ack })]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual([]);
    });

    it('opens no receipt for a unicast to its own sender', async () => {
        const fixture = await createFixture();
        const origin = await connectLiveRoomSession(fixture.instances.a, LIVE_ROOM_ORIGIN, undefined);

        await offerLiveRoomSends(fixture, [createSend(fixture, { msgId: 'm-1', toPeerId: LIVE_ROOM_ORIGIN, ack: 'receiver' })]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual([]);
    });
});

async function createFixture(): Promise<LiveRoomClusterFixture> {
    return await createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication: true });
}

/** A room-less unicast of the origin's, sent now. */
function createSend(fixture: LiveRoomClusterFixture, input: Omit<RoomLessUnicastInput, 'nowMs'>): ALMessage {
    return createRoomLessUnicast({ ...input, nowMs: fixture.clock.nowMs });
}

function ackOf(fixture: LiveRoomClusterFixture, recipient: string): ALMessage {
    return receiverAck({ msgId: 'm-1', originPeerId: LIVE_ROOM_ORIGIN, recipient, nowMs: fixture.clock.nowMs });
}

function sets(phase: string, expected: readonly string[], confirmed: readonly string[]): ReceiptSets {
    return { phase, expected, confirmed, outside: [], snapshotVersion: 0 };
}

/** Each receipt the origin's socket read for the message, in the order the server observed them. */
function readReceiptSets(origin: Parameters<typeof readOriginReceipts>[0][number], msgId: string): readonly ReceiptSets[] {
    return readOriginReceipts([origin], msgId).map(({ receipt }) => ({
        phase: receipt.phase,
        expected: receipt.expectedRecipientPeerIds,
        confirmed: receipt.confirmedRecipientPeerIds,
        outside: receipt.outsideAudienceRecipientPeerIds,
        snapshotVersion: receipt.snapshotVersion
    }));
}

/**
 * The confirmations the record counted for `recipient`'s ACK of the send, read through the record's own open: a head
 * opened after the ACK reads every confirmation counted ahead of it.
 */
async function readRecordedConfirmations(fixture: LiveRoomClusterFixture, sent: ALMessage, recipient: string): Promise<readonly string[]> {
    const record = new ALReceiptRecord({ ...fixture.instances.a.stores.receiptRecordStores, nowMs: () => fixture.clock.nowMs });
    const opened = await record.open({
        msgId: sent.id.msgId,
        originPeerId: LIVE_ROOM_ORIGIN,
        traceId: sent.id.traceId,
        expectedRecipientPeerIds: [recipient],
        neverSentRecipientPeerIds: [],
        snapshotVersion: 0,
        deadlineAtMs: fixture.clock.nowMs + ACK_TIMEOUT_MS
    });
    return opened.right?.tally.confirmedRecipientPeerIds ?? ['no head opened'];
}
