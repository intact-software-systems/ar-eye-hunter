import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
    type MockInstance
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    createInitialALDeliveryLifecycle,
    type ALDeliveryLifecycle,
    type ALDeliverySettlement
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { computeALDeliveryDeadline, computeALDeliveryLifecycle } from '@shared/alm/delivery/compute-al-delivery-lifecycle.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { WsQueueBoxServerReceiptAggregation } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts';

import {
    createWsReceiptedSendLink,
    LINK_MESSAGE_TTL_MS,
    LINK_START_MS,
    toListedRoomNotice,
    toOrderedRoomNotice,
    toRoomNotice,
    toRoomUnicast,
    type WsReceiptedSendLink,
    type WsReceiptedSendServerControl
} from './ws-receipted-send-link-fixture.ts';

/** An ACK for a send no admission committed yet: the record holds no head, and no admission row proves its sender. */
const NOT_ADMITTED = 'names no message its origin admitted to this sender';

/**
 * When a list whose admission read keeps failing gives up and ends failed, counted from its send. The sender retries its
 * own hop every ack timeout (`2_000` ms for an at-least-once send) and spends its retry budget (`maxAttempts` `3`), so
 * the first-hop wait is exhausted on the attempt after the last retry: `2_000 * (3 + 1)`. See the ack and retry QoS in
 * `packages/shared/al-contracts/normalize-al-qos-policy.ts` and the wait budget in
 * `packages/shared/alm/outbound/first-hop/compute-al-outbound-first-hop-wait.ts`. Held fixed here on purpose: the test
 * must break if the production schedule changes.
 */
const LIST_READ_GIVE_UP_MS = 2_000 * (3 + 1);

describe('a WS sender\'s reading of a room send its server kept', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(LINK_START_MS);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('kept behind the room view, then admitted: not-yet-in-sync, then admitted, then complete', async () => {
        const link = await createWsReceiptedSendLink('behind');
        const sent = await link.send(toRoomNotice());
        await link.advance(1_000);
        // The room view behind refuses the ACK as a control: only a data message is kept for its view.
        expect((await link.acknowledge(sent)).left?.message).toBe('Room snapshot is catching up');

        link.setRoomView('in-sync');
        await link.advance(200);
        expect(link.deliveredToPeer(sent)).toBe(1);
        expect((await link.acknowledge(sent)).left).toBeUndefined();
        await link.advance(200);

        expect(toControlsOf(link, sent)).toEqual([
            { control: 'nack:not-yet-in-sync', admission: 'committed' },
            { control: 'receipt:admitted', admission: 'committed' },
            { control: 'receipt:complete', admission: 'committed' }
        ]);
        expect(link.readReceiptsToOrigin(sent)[0]).toMatchObject({
            phase: 'admitted',
            expectedRecipientPeerIds: ['peer-b'],
            snapshotVersion: 2
        });
        expect(link.written).toEqual([sent.id.msgId]);
        expect(link.settlements.filter((fact) => fact.kind === 'acknowledgement').at(-1)).toMatchObject({
            complete: true,
            confirmedRecipientPeerIds: ['peer-b']
        });
        expect((await link.readSenderRows(sent)).ended).toBe(true);
    });

    it('characterization: kept behind the room view to its deadline: not-yet-in-sync and nothing after it', async () => {
        const link = await createWsReceiptedSendLink('behind');
        const sent = await link.send(toRoomNotice());
        await advanceInSecondsTo(link, LINK_MESSAGE_TTL_MS + 31_000);

        expect(toControlsOf(link, sent)).toEqual([{ control: 'nack:not-yet-in-sync', admission: 'committed' }]);
        expect(link.deliveredToPeer(sent)).toBe(0);
        expect(link.written).toEqual([sent.id.msgId]);
        expect(link.settlements.filter((fact) => fact.kind === 'acknowledgement' || fact.kind === 'relay-rejected' || fact.kind === 'receipt-exhausted'))
            .toEqual([]);
        expect((await link.readSenderRows(sent)).ended).toBe(false);
    });

    it('kept behind the room view, then refused: not-yet-in-sync, then the refusal\'s NACK; the send ends rejected', async () => {
        const link = await createWsReceiptedSendLink('behind');
        const sent = await link.send(toRoomNotice());
        await link.advance(1_000);
        link.setRoomView('fenced');
        await link.advance(200);

        expect(toControlsOf(link, sent)).toEqual([
            { control: 'nack:not-yet-in-sync', admission: 'committed' },
            { control: 'nack:membership-fenced', admission: 'committed' }
        ]);
        const facts = link.settlements.filter((fact) => fact.msgId === sent.id.msgId);
        expect(facts.map(({ kind }) => kind)).toEqual(['attempt-started', 'attempt-settled', 'relay-rejected']);
        expect(facts.at(-1)).toMatchObject({ relayRejection: { relay: 'trusted-server', reason: 'membership-fenced' } });
        expect(toLifecycleState(facts, sent)).toBe('rejected');
        expect((await link.readSenderRows(sent)).ended).toBe(true);
        expect(link.deliveredToPeer(sent)).toBe(0);

        await advanceInSecondsTo(link, LINK_MESSAGE_TTL_MS + 31_000);
        expect(toControlsOf(link, sent)).toHaveLength(2);
    });

    it('a kept send polled while the view stays behind is sent nothing more', async () => {
        const link = await createWsReceiptedSendLink('behind');
        const sent = await link.send(toRoomNotice());
        for (let step = 0; step < 30; step += 1) {
            await link.advance(1_000);
        }

        expect(toControlsOf(link, sent)).toEqual([{ control: 'nack:not-yet-in-sync', admission: 'committed' }]);
    });

    it('a kept unicast whose addressee is outside the audience at catch-up is refused, not admitted to nobody', async () => {
        const link = await createWsReceiptedSendLink('behind');
        const sent = await link.send(toRoomUnicast('peer-c'));
        await link.advance(1_000);
        link.setRoomView('in-sync');
        await link.advance(200);

        expect(toControlsOf(link, sent)).toEqual([
            { control: 'nack:not-yet-in-sync', admission: 'committed' },
            { control: 'nack:unauthorized', admission: 'committed' }
        ]);
        expect(link.settlements.filter((fact) => fact.msgId === sent.id.msgId).at(-1)?.kind).toBe('relay-rejected');
        expect(link.readReceiptsToOrigin(sent)).toEqual([]);
    });

    it.each([
        { name: 'its sender alone', recipientPeerIds: ['origin'] },
        { name: 'a session that left', recipientPeerIds: ['peer-b'] }
    ])(
        'a kept receipted send whose list names $name when the view catches up is refused, not admitted to nobody (D1433)',
        async ({ recipientPeerIds }) => {
            const link = await createWsReceiptedSendLink('behind');
            const sent = await link.send(toListedRoomNotice(recipientPeerIds));
            await link.advance(1_000);
            link.setRoomView('peer-b-left');
            await link.advance(200);

            expect(toControlsOf(link, sent)).toEqual([
                { control: 'nack:not-yet-in-sync', admission: 'committed' },
                { control: 'nack:unauthorized', admission: 'committed' }
            ]);
            expect(link.readReceiptsToOrigin(sent)).toEqual([]);
            expect(readHandleState(link, sent)).toBe('rejected');
        }
    );

    it('a kept list whose refusal never reaches its sender reads expired at its deadline, never acknowledged (D1433)', async () => {
        const link = await createWsReceiptedSendLink('behind');
        const sent = await link.send(toListedRoomNotice(['peer-b']));
        await link.advance(1_000);
        link.setRoomView('peer-b-left');
        link.loseFramesToOrigin(1);
        await advanceInSecondsTo(link, LINK_MESSAGE_TTL_MS + 31_000);

        // The not-yet-in-sync answer ended the sender's retries, so no copy is judged again.
        expect(link.written).toEqual([sent.id.msgId]);
        expect(toControlsOf(link, sent)).toEqual([{ control: 'nack:not-yet-in-sync', admission: 'committed' }]);
        expect(readHandleState(link, sent)).toBe('expired');
    });

    it('a list whose refusal is lost on the wire reads rejected once its retried copy is answered again (D1433)', async () => {
        const link = await createWsReceiptedSendLink('peer-b-left');
        link.loseFramesToOrigin(1);
        const sent = await link.send(toListedRoomNotice(['peer-b']));
        await advanceInSecondsTo(link, 5_000);

        expect(link.written.filter((id) => id === sent.id.msgId).length).toBeGreaterThan(1);
        expect(toControlsOf(link, sent)).toEqual([{ control: 'nack:unauthorized', admission: 'committed' }]);
        expect(link.readReceiptsToOrigin(sent)).toEqual([]);
        expect(readHandleState(link, sent)).toBe('rejected');
    });

    it('a list kept after a lost race whose refusal never reaches its sender reads rejected once its retried copy is judged (D1433)', async () => {
        const link = await createWsReceiptedSendLink('in-sync');
        link.holdFrames();
        const { targets } = toListedRoomNotice(['peer-b']);
        await link.send({ ...toOrderedRoomNotice(), targets });
        const list = await link.send({ ...toOrderedRoomNotice(), targets });
        link.loseServerAdmissionWritesAfterTheFirstLoss();
        expect(await link.writeHeldFramesSideBySide()).toEqual(['admitted', 'pending-admission']);
        link.setRoomView('peer-b-left');
        link.loseFramesToOrigin(1);
        await advanceInSecondsTo(link, LINK_MESSAGE_TTL_MS + 31_000);

        expect(link.written.filter((id) => id === list.id.msgId).length).toBeGreaterThan(1);
        expect(toControlsOf(link, list).map(({ control }) => control)).toEqual(['nack:unauthorized']);
        expect(readHandleState(link, list)).toBe('rejected');
    });

    // The admission-read retry schedule resends every ACK_TIMEOUT_MS and gives up after the send's retry budget, so a
    // read that fails and works again on any try within that window still judges the copy; see LIST_READ_GIVE_UP_MS.
    it.each([
        { name: 'the first retry', failReadsForMs: 0, stillFailingAtMs: 1_000, judgedWithinWindowAtMs: 3_000 },
        { name: 'the last retry before the send gives up', failReadsForMs: 5_000, stillFailingAtMs: 5_000, judgedWithinWindowAtMs: 7_000 }
    ])(
        'a list whose admission read fails and works again on $name is judged by that copy: rejected when nobody is there (D1433)',
        async ({ failReadsForMs, stillFailingAtMs, judgedWithinWindowAtMs }) => {
            const link = await createWsReceiptedSendLink('peer-b-left');
            failListReads({ forMs: failReadsForMs });
            const sent = await link.send(toListedRoomNotice(['peer-b']));

            // While the read keeps failing the copy is unjudged: neither refused nor yet given up for good.
            await advanceInSecondsTo(link, stillFailingAtMs);
            expect(toControlsOf(link, sent)).toEqual([]);
            expect(readHandleState(link, sent)).toBe('transport-accepted');

            // The retry whose read works again, still before the give-up deadline, judges the copy: nobody is there, so
            // it is refused. The number of tries it took does not matter, only that one within the window succeeded.
            await advanceInSecondsTo(link, judgedWithinWindowAtMs);
            expect(toControlsOf(link, sent)).toEqual([{ control: 'nack:unauthorized', admission: 'committed' }]);
            expect(readHandleState(link, sent)).toBe('rejected');
        }
    );

    it('a receipted list whose named session is in the room when it is read is admitted and, once acked, reads acknowledged (D1433)', async () => {
        const link = await createWsReceiptedSendLink('in-sync');
        const sent = await link.send(toListedRoomNotice(['peer-b']));
        await link.advance(200);
        expect(link.deliveredToPeer(sent)).toBe(1);

        expect((await link.acknowledge(sent)).left).toBeUndefined();
        await link.advance(200);

        // The other edge of the same judgement: a reachable list is admitted and, once its one recipient acks, read
        // acknowledged, never refused. Only the nobody-there list above is refused.
        expect(toControlsOf(link, sent)).toEqual([
            { control: 'receipt:admitted', admission: 'committed' },
            { control: 'receipt:complete', admission: 'committed' }
        ]);
        expect(readHandleState(link, sent)).toBe('acknowledged');
    });

    it('a list whose admission reads fail past the give-up deadline ends failed, as a room send whose receipt cannot be stored does (D1433)', async () => {
        const link = await createWsReceiptedSendLink('peer-b-left');
        // Fail every admission read well past the deadline, so no copy is ever judged and the send can only give up.
        failListReads({ forMs: LIST_READ_GIVE_UP_MS * 2 });
        const sent = await link.send(toListedRoomNotice(['peer-b']));

        // Just before the deadline the send has not given up: its reads are still being retried.
        await advanceInSecondsTo(link, LIST_READ_GIVE_UP_MS - 1_000);
        expect(readHandleState(link, sent)).not.toBe('failed');
        await link.advance(999);
        expect(readHandleState(link, sent)).not.toBe('failed');

        // At the deadline the exhausted send ends failed; nothing was ever judged, so no control reached its sender.
        await link.advance(1);
        expect(readHandleState(link, sent)).toBe('failed');
        expect(toControlsOf(link, sent)).toEqual([]);
    });

    it.each([{ name: 'once', forMs: 0 }, { name: 'for 10 s', forMs: 10_000 }])(
        'a kept list whose replay cannot read its admission $name stays kept, and is refused once the read answers (D1433)',
        async ({ forMs }) => {
            const link = await createWsReceiptedSendLink('behind');
            const sent = await link.send(toListedRoomNotice(['peer-b']));
            await link.advance(1_000);
            const reads = failListReads({ forMs });
            link.setRoomView('peer-b-left');
            await advanceInSecondsTo(link, 20_000);

            expect(reads.mock.calls.length).toBeGreaterThan(1);
            expect(toControlsOf(link, sent).map(({ control }) => control)).toEqual(['nack:not-yet-in-sync', 'nack:unauthorized']);
            expect(link.deliveredToPeer(sent)).toBe(0);
            expect(readHandleState(link, sent)).toBe('rejected');
        }
    );

    it('a copy of an admitted list written after its one session left is a duplicate answered from its head, not refused (D1433)', async () => {
        const link = await createWsReceiptedSendLink('in-sync');
        const sent = await link.send(toListedRoomNotice(['peer-b']));
        await link.advance(200);
        expect(link.deliveredToPeer(sent)).toBe(1);

        link.setRoomView('peer-b-left');
        expect(await link.writeCopy(sent)).toBe('duplicate');
        await link.advance(200);

        expect(toControlsOf(link, sent).map(({ control }) => control)).toEqual(['receipt:admitted', 'receipt:admitted']);
        expect(link.readReceiptsToOrigin(sent).map(({ expectedRecipientPeerIds }) => expectedRecipientPeerIds)).toEqual([['peer-b'], ['peer-b']]);
        expect(readHandleState(link, sent)).toBe('transport-accepted');
        expect(link.deliveredToPeer(sent)).toBe(1);
    });

    it('a kept list a copy got admitted is not refused by its replay after its one session left (D1433)', async () => {
        const link = await createWsReceiptedSendLink('behind');
        const sent = await link.send(toListedRoomNotice(['peer-b']));
        await link.advance(0);
        const releaseClaims = link.holdServerWorkClaims();
        link.setRoomView('in-sync');
        vi.setSystemTime(Date.now() + 100);
        expect(await link.writeCopy(sent)).toBe('admitted');

        link.setRoomView('peer-b-left');
        releaseClaims();
        await link.advance(200);
        await link.advance(200);

        expect(toControlsOf(link, sent).map(({ control }) => control)).toEqual(['nack:not-yet-in-sync', 'receipt:admitted']);
        expect(readHandleState(link, sent)).toBe('transport-accepted');
    });

    it('kept after a lost race, then admitted: no receipt exists before the replay, then admitted and complete', async () => {
        const link = await createWsReceiptedSendLink('in-sync');
        const [, second] = await sendTwoOrderedSideBySide(link);
        expect((await link.acknowledge(second)).left?.message).toContain(NOT_ADMITTED);

        await link.advance(0);
        await link.advance(200);
        expect(link.deliveredToPeer(second)).toBe(1);
        expect((await link.acknowledge(second)).left).toBeUndefined();
        await link.advance(200);

        expect(toControlsOf(link, second)).toEqual([
            { control: 'receipt:admitted', admission: 'committed' },
            { control: 'receipt:complete', admission: 'committed' }
        ]);
    });

    it('kept after a lost race, then refused by its room: no receipt is ever written for it, and the refusal\'s NACK ends it', async () => {
        const link = await createWsReceiptedSendLink('in-sync');
        const [, second] = await sendTwoOrderedSideBySide(link);
        link.setRoomView('fenced');
        await advanceInSecondsTo(link, LINK_MESSAGE_TTL_MS + 31_000);

        expect(link.readReceiptsToOrigin(second)).toEqual([]);
        expect(link.deliveredToPeer(second)).toBe(0);
        // The fenced room refuses its sender's peer before the receipt record is read.
        expect((await link.acknowledge(second)).left?.message).toBe('Sender left the room');
        expect(toControlsOf(link, second)).toEqual([{ control: 'nack:membership-fenced', admission: 'committed' }]);
        expect(link.settlements.filter((fact) => fact.msgId === second.id.msgId).at(-1)?.kind).toBe('relay-rejected');
        expect((await link.readSenderRows(second)).ended).toBe(true);
        expect(link.written.filter((id) => id === second.id.msgId)).toHaveLength(1);
    });

    it('a send kept after a lost race whose captured audience has left by its replay expects that audience: admitted at once, timed-out at its deadline, and its handle reads expired', async () => {
        const link = await createWsReceiptedSendLink('in-sync');
        const [, second] = await sendTwoOrderedSideBySide(link);
        link.setRoomView('peer-b-left');
        await link.advance(0);
        await link.advance(200);
        await link.advance(200);

        expect(toControlsOf(link, second)).toEqual([{ control: 'receipt:admitted', admission: 'committed' }]);
        expect(link.readReceiptsToOrigin(second)).toEqual([expect.objectContaining({
            phase: 'admitted',
            expectedRecipientPeerIds: ['peer-b'],
            confirmedRecipientPeerIds: [],
            snapshotVersion: 3
        })]);

        await advanceInSecondsTo(link, LINK_MESSAGE_TTL_MS - 1_000);
        expect(readHandleState(link, second)).toBe('transport-accepted');
        await link.advance(LINK_MESSAGE_TTL_MS - 1 - (Date.now() - LINK_START_MS));
        expect(readHandleState(link, second)).toBe('transport-accepted');

        await advanceInSecondsTo(link, LINK_MESSAGE_TTL_MS + 31_000);
        expect(toControlsOf(link, second)).toEqual([
            { control: 'receipt:admitted', admission: 'committed' },
            { control: 'receipt:timed-out', admission: 'committed' }
        ]);
        expect(link.settlements.filter((fact) => fact.msgId === second.id.msgId).at(-1)).toMatchObject({
            kind: 'acknowledgement',
            complete: false,
            expectedRecipientPeerIds: ['peer-b'],
            unconfirmedRecipientPeerIds: ['peer-b']
        });
        expect(readHandleState(link, second)).toBe('expired');
        expect(link.written.filter((id) => id === second.id.msgId)).toHaveLength(1);
        expect(link.deliveredToPeer(second)).toBe(0);
        expect((await link.readSenderRows(second)).ended).toBe(true);
    });

    it('characterization: a send kept behind the view, nothing captured at ingress, whose audience is the origin alone when the view catches up is admitted to nobody and reads acknowledged', async () => {
        const link = await createWsReceiptedSendLink('behind');
        const sent = await link.send(toRoomNotice());
        await link.advance(1_000);
        link.setRoomView('peer-b-left');
        await link.advance(200);

        expect(toControlsOf(link, sent)).toEqual([
            { control: 'nack:not-yet-in-sync', admission: 'committed' },
            { control: 'receipt:admitted', admission: 'committed' }
        ]);
        expect(link.readReceiptsToOrigin(sent)).toEqual([expect.objectContaining({
            phase: 'admitted',
            expectedRecipientPeerIds: [],
            snapshotVersion: 3
        })]);
        expect(readHandleState(link, sent)).toBe('acknowledged');
        expect(link.deliveredToPeer(sent)).toBe(0);
    });

    it('characterization: a send kept after a lost race whose captured audience keeps one member at its replay expects exactly that member, not the one who left', async () => {
        const link = await createWsReceiptedSendLink('peer-c-joined');
        const [, second] = await sendTwoOrderedSideBySide(link);
        link.setRoomView('in-sync');
        await link.advance(0);
        await link.advance(200);
        await link.advance(200);

        expect(toControlsOf(link, second)).toEqual([{ control: 'receipt:admitted', admission: 'committed' }]);
        expect(link.readReceiptsToOrigin(second)).toEqual([expect.objectContaining({
            phase: 'admitted',
            expectedRecipientPeerIds: ['peer-b'],
            snapshotVersion: 2
        })]);
    });

    it('in a send kept after a lost race whose captured audience has left, an ACK from peer-b, which was never sent the frame, is refused and the handle reads expired', async () => {
        const link = await createWsReceiptedSendLink('in-sync');
        const [, second] = await sendTwoOrderedSideBySide(link);
        link.setRoomView('peer-b-left');
        await link.advance(0);
        await link.advance(200);
        await link.advance(200);

        expect((await link.acknowledge(second)).left?.message).toContain('never sent the message');
        await link.advance(1_000);
        expect(toControlsOf(link, second)).toEqual([{ control: 'receipt:admitted', admission: 'committed' }]);

        await advanceInSecondsTo(link, LINK_MESSAGE_TTL_MS + 31_000);
        expect(toControlsOf(link, second)).toEqual([
            { control: 'receipt:admitted', admission: 'committed' },
            { control: 'receipt:timed-out', admission: 'committed' }
        ]);
        expect(readHandleState(link, second)).toBe('expired');
        expect(link.deliveredToPeer(second)).toBe(0);
    });

    it('in a send kept after a lost race whose captured audience has left, peer-b, who rejoins right after the replay admitted the send, is never sent its frame, and its ACK is refused', async () => {
        const link = await createWsReceiptedSendLink('in-sync');
        const [, second] = await sendTwoOrderedSideBySide(link);
        link.setRoomView('peer-b-left');
        // Read 1 was ingress, read 2 the replay's: every read after it, the dispatch's and any retry's, finds peer-b back.
        link.setRoomViewAfterReadsOf(second, 2, 'in-sync');
        await link.advance(0);
        await link.advance(200);
        await link.advance(200);

        expect(link.readReceiptsToOrigin(second)).toEqual([expect.objectContaining({
            phase: 'admitted',
            expectedRecipientPeerIds: ['peer-b'],
            snapshotVersion: 3
        })]);
        expect((await link.acknowledge(second)).left?.message).toContain('never sent the message');

        await advanceInSecondsTo(link, LINK_MESSAGE_TTL_MS + 31_000);
        expect(link.deliveredToPeer(second)).toBe(0);
        expect(toControlsOf(link, second)).toEqual([
            { control: 'receipt:admitted', admission: 'committed' },
            { control: 'receipt:timed-out', admission: 'committed' }
        ]);
        expect(readHandleState(link, second)).toBe('expired');
    });

    it('a copy written while the original is kept behind the view: one admitted, delivered once', async () => {
        const link = await createWsReceiptedSendLink('behind');
        const sent = await link.send(toRoomNotice());
        await link.advance(1_000);
        expect(await link.writeCopy(sent)).toBe('pending-admission');
        await link.advance(0);

        link.setRoomView('in-sync');
        await link.advance(200);
        expect((await link.acknowledge(sent)).left).toBeUndefined();
        await link.advance(200);

        expect(toControlsOf(link, sent)).toEqual([
            { control: 'nack:not-yet-in-sync', admission: 'committed' },
            { control: 'nack:not-yet-in-sync', admission: 'duplicate' },
            { control: 'receipt:admitted', admission: 'committed' },
            { control: 'receipt:complete', admission: 'committed' }
        ]);
        expect(link.deliveredToPeer(sent)).toBe(1);
    });

    it('characterization: a copy admitted after the view caught up and before the replay ran: one admitted, and the replay adds none', async () => {
        const link = await createWsReceiptedSendLink('behind');
        const sent = await link.send(toRoomNotice());
        await link.advance(0);

        link.setRoomView('in-sync');
        vi.setSystemTime(Date.now() + 10);
        expect(await link.writeCopy(sent)).toBe('admitted');
        await link.advance(200);
        expect((await link.acknowledge(sent)).left).toBeUndefined();
        await link.advance(200);

        const controls = toControlsOf(link, sent).map(({ control }) => control);
        expect(controls.filter((control) => control === 'receipt:admitted')).toHaveLength(1);
        expect(controls.filter((control) => control === 'receipt:complete')).toHaveLength(1);
        expect(link.deliveredToPeer(sent)).toBe(1);
    });

    it('characterization: a copy of a send kept after a lost race, written before its replay ran: one admitted for it', async () => {
        const link = await createWsReceiptedSendLink('in-sync');
        const releaseClaims = link.holdServerWorkClaims();
        const [first, second] = await sendTwoOrderedSideBySide(link);
        // The kept row's replay is not claimed until the copy is written, so the copy is admitted on its own.
        expect(await link.writeCopy(second)).toBe('admitted');
        releaseClaims();
        expect(await link.writeCopy(first)).toBe('duplicate');
        await link.advance(0);
        await link.advance(200);
        await link.advance(200);
        await advanceInSecondsTo(link, LINK_MESSAGE_TTL_MS + 31_000);

        expect(toControlsOf(link, second)).toEqual([
            { control: 'receipt:admitted', admission: 'committed' },
            { control: 'receipt:timed-out', admission: 'committed' }
        ]);
        expect(toControlsOf(link, first)).toEqual([
            { control: 'receipt:admitted', admission: 'committed' },
            { control: 'receipt:admitted', admission: 'rejected' },
            { control: 'receipt:timed-out', admission: 'committed' }
        ]);
        expect(link.deliveredToPeer(first)).toBe(1);
        expect(link.deliveredToPeer(second)).toBe(1);
    });

    it('characterization: a copy of a send kept after a lost race, whose replay commits between its reads and its write: it loses its write, reads the replay\'s admission and is a duplicate answered from its head, one admitted for it', async () => {
        const link = await createWsReceiptedSendLink('in-sync');
        const releaseClaims = link.holdServerWorkClaims();
        const [first, second] = await sendTwoOrderedSideBySide(link);
        const copyWrite = link.holdServerNextAdmissionWrite(second, 'before-write');
        const keptRowRelease = link.holdServerKeptRowRelease(second);
        const copy = link.writeCopy(second);
        await copyWrite.arrived;
        releaseClaims();
        await keptRowRelease.arrived;
        // The replay admitted the kept row while the copy's write waited after its reads; the row is still claimed.
        expect(link.readReceiptsToOrigin(second).map((receipt) => receipt.phase)).toEqual(['admitted']);
        copyWrite.release();
        // Its lost write is read again at once: the replay's admission makes it a duplicate rather than a second kept row.
        expect(await copy).toBe('duplicate');
        keptRowRelease.release();
        expect(await link.writeCopy(first)).toBe('duplicate');
        await link.advance(0);
        await link.advance(200);
        await link.advance(200);
        await advanceInSecondsTo(link, LINK_MESSAGE_TTL_MS + 31_000);

        // The copy finds the head the replay opened and is answered from it again; the origin refuses the repeat.
        expect(toControlsOf(link, second)).toEqual([
            { control: 'receipt:admitted', admission: 'committed' },
            { control: 'receipt:admitted', admission: 'rejected' },
            { control: 'receipt:timed-out', admission: 'committed' }
        ]);
        expect(toControlsOf(link, first)).toEqual([
            { control: 'receipt:admitted', admission: 'committed' },
            { control: 'receipt:admitted', admission: 'rejected' },
            { control: 'receipt:timed-out', admission: 'committed' }
        ]);
        expect(link.deliveredToPeer(first)).toBe(1);
        expect(link.deliveredToPeer(second)).toBe(1);
    });

    it('characterization: a copy of a send kept after a lost race, whose replay commits before it writes and answers after it: it loses its write, reads the replay\'s admission and is a duplicate answered nothing, one admitted for it', async () => {
        const link = await createWsReceiptedSendLink('in-sync');
        const releaseClaims = link.holdServerWorkClaims();
        const [first, second] = await sendTwoOrderedSideBySide(link);
        const copyWrite = link.holdServerNextAdmissionWrite(second, 'before-write');
        const replayCommit = link.holdServerNextAdmissionWrite(second, 'after-commit');
        const copy = link.writeCopy(second);
        await copyWrite.arrived;
        releaseClaims();
        await replayCommit.arrived;
        // The replay committed while the copy's write waited after its reads; it has opened no head and answered nothing.
        expect(link.readReceiptsToOrigin(second)).toEqual([]);
        copyWrite.release();
        // Its lost write is read again at once: the replay's commit makes it a duplicate, and only the replay answers.
        expect(await copy).toBe('duplicate');
        replayCommit.release();
        expect(await link.writeCopy(first)).toBe('duplicate');
        await link.advance(0);
        await link.advance(200);
        await link.advance(200);
        await advanceInSecondsTo(link, LINK_MESSAGE_TTL_MS + 31_000);

        expect(toControlsOf(link, second)).toEqual([
            { control: 'receipt:admitted', admission: 'committed' },
            { control: 'receipt:timed-out', admission: 'committed' }
        ]);
        expect(toControlsOf(link, first)).toEqual([
            { control: 'receipt:admitted', admission: 'committed' },
            { control: 'receipt:admitted', admission: 'rejected' },
            { control: 'receipt:timed-out', admission: 'committed' }
        ]);
        expect(link.deliveredToPeer(first)).toBe(1);
        expect(link.deliveredToPeer(second)).toBe(1);
    });

    // Pins a lost admitted frame leaving its sender resending into silence.
    it('an admitted the origin never reads is answered again at the first-hop window, from the record', async () => {
        const link = await createWsReceiptedSendLink('in-sync');
        link.loseFramesToOrigin(1);
        const sent = await link.send(toRoomNotice());
        await link.advance(0);
        // The server wrote the admitted at the send's admission; the wire lost it.
        expect(link.readReceiptsToOrigin(sent).map((receipt) => receipt.phase)).toEqual(['admitted']);
        expect(toControlsOf(link, sent)).toEqual([]);
        expect((await link.readSenderRows(sent)).waits).toBe(true);
        await link.advance(2_000);
        expect(link.written).toEqual([sent.id.msgId, sent.id.msgId]);
        expect(toControlsOf(link, sent)).toEqual([{ control: 'receipt:admitted', admission: 'committed' }]);
        expect(link.deliveredToPeer(sent)).toBe(1);
        expect((await link.readSenderRows(sent)).waits).toBe(false);
        expect((await link.acknowledge(sent)).left).toBeUndefined();
        await link.advance(200);
        expect(toControlsOf(link, sent).at(-1)).toEqual({ control: 'receipt:complete', admission: 'committed' });
        expect(link.settlements.filter((fact) => fact.kind === 'acknowledgement').at(-1)).toMatchObject({
            complete: true,
            confirmedRecipientPeerIds: ['peer-b']
        });
    });

    // Pins a send with no first-hop wait that a lost admitted leaves without its terminal receipt, or resending.
    it('a send with retry none whose admitted is lost reads its complete receipt and nothing else', async () => {
        const link = await createWsReceiptedSendLink('in-sync');
        link.loseFramesToOrigin(1);
        const notice = toRoomNotice();
        const sent = await link.send({ ...notice, qos: { ...notice.qos, retry: { algo: 'none' } } });
        await link.advance(0);
        // The server wrote the admitted at the send's admission and the wire lost it; the send stays open.
        expect(link.readReceiptsToOrigin(sent).map((receipt) => receipt.phase)).toEqual(['admitted']);
        expect(link.deliveredToPeer(sent)).toBe(1);
        expect((await link.readSenderRows(sent)).ended).toBe(false);
        // A send with retry none holds no first-hop wait and no first-hop timeout work row: nothing resends it.
        expect((await link.readSenderRows(sent)).waits).toBe(false);
        expect(await link.readFirstHopTimeoutStatus(sent)).toBeUndefined();

        expect((await link.acknowledge(sent)).left).toBeUndefined();
        await link.advance(200);

        expect(toControlsOf(link, sent)).toEqual([{ control: 'receipt:complete', admission: 'committed' }]);
        expect(link.written).toHaveLength(1);
        expect(link.settlements.filter((fact) => fact.msgId === sent.id.msgId).at(-1)?.kind).toBe('acknowledgement');
    });

    // Pins a kept send whose wait its NACK ended being sent again for an admitted that never arrived.
    it('a kept send\'s admitted, lost after its not-yet-in-sync answer, is not sent again', async () => {
        const link = await createWsReceiptedSendLink('behind');
        const sent = await link.send(toRoomNotice());
        await link.advance(0);
        expect(toControlsOf(link, sent)).toEqual([{ control: 'nack:not-yet-in-sync', admission: 'committed' }]);
        link.loseFramesToOrigin(1);

        link.setRoomView('in-sync');
        await link.advance(200);
        expect(link.deliveredToPeer(sent)).toBe(1);
        // The server wrote the replay's admitted, which the wire lost. The NACK ended the first-hop wait, and that end
        // completed its timeout work row: this run reads COMPLETED, not an absent row.
        expect(link.readReceiptsToOrigin(sent).map((receipt) => receipt.phase)).toEqual(['admitted']);
        expect((await link.readSenderRows(sent)).waits).toBe(false);
        expect(await link.readFirstHopTimeoutStatus(sent)).toBe(EntityStatus.COMPLETED);

        expect((await link.acknowledge(sent)).left).toBeUndefined();
        await link.advance(200);

        expect(toControlsOf(link, sent)).toEqual([
            { control: 'nack:not-yet-in-sync', admission: 'committed' },
            { control: 'receipt:complete', admission: 'committed' }
        ]);
        expect(link.written).toHaveLength(1);
    });

    it('a kept send that names no deadline: the client stamps one, and the receipt times out at it', async () => {
        const link = await createWsReceiptedSendLink('behind');
        const { constraints: _named, ...unbounded } = toRoomNotice();
        const sent = await link.send(unbounded);
        expect(sent.constraints).toEqual({ expiresAtMs: LINK_START_MS + LINK_MESSAGE_TTL_MS });

        await link.advance(0);
        await link.advance(1_000);
        link.setRoomView('in-sync');
        await link.advance(200);
        await advanceInSecondsTo(link, LINK_MESSAGE_TTL_MS + 1_000);

        expect(toControlsOf(link, sent)).toEqual([
            { control: 'nack:not-yet-in-sync', admission: 'committed' },
            { control: 'receipt:admitted', admission: 'committed' },
            { control: 'receipt:timed-out', admission: 'committed' }
        ]);
        expect(link.readReceiptsToOrigin(sent).map(({ phase, observedAtEpochMs }) => [phase, observedAtEpochMs - LINK_START_MS]))
            .toEqual([['admitted', 1_200], ['timed-out', 30_200]]);
        expect(link.deliveredToPeer(sent)).toBe(1);
        expect((await link.readSenderRows(sent)).ended).toBe(true);
    });
});

/**
 * Holds the frames of two ordered notices and hands them to ingress side by side: the second loses the race to the
 * store's own fence, and every later attempt's write of it is lost too, so the server keeps it however often it looks
 * again.
 */
async function sendTwoOrderedSideBySide(link: WsReceiptedSendLink): Promise<readonly [ALMessage, ALMessage]> {
    link.holdFrames();
    const first = await link.send(toOrderedRoomNotice());
    const second = await link.send(toOrderedRoomNotice());
    link.loseServerAdmissionWritesAfterTheFirstLoss();
    expect(await link.writeHeldFramesSideBySide()).toEqual(['admitted', 'pending-admission']);
    return [first, second];
}

/** Steps of one second until the link's clock reads `elapsedMs` past its start. */
async function advanceInSecondsTo(link: WsReceiptedSendLink, elapsedMs: number): Promise<void> {
    while (Date.now() - LINK_START_MS < elapsedMs) {
        await link.advance(1_000);
    }
}

function toControlsOf(link: WsReceiptedSendLink, msg: ALMessage): readonly Omit<WsReceiptedSendServerControl, 'msgId'>[] {
    return link.serverControls
        .filter((answer) => answer.msgId === msg.id.msgId)
        .map(({ control, admission }) => ({ control, admission }));
}

function readHandleState(link: WsReceiptedSendLink, msg: ALMessage): ALDeliveryLifecycle['state'] {
    return toLifecycleState(link.settlements.filter((fact) => fact.msgId === msg.id.msgId), msg);
}

/** The state a receipted notice's handle reads now, once it has seen `facts` in order, with its own deadline applied. */
function toLifecycleState(facts: readonly ALDeliverySettlement[], msg: ALMessage): ALDeliveryLifecycle['state'] {
    const lifecycle = facts.reduce(
        computeALDeliveryLifecycle,
        createInitialALDeliveryLifecycle({
            msgId: msg.id.msgId,
            typeId: 'notice.v1',
            ackMode: 'receiver',
            receiptAlgo: 'receiver',
            expiresAtMs: msg.constraints?.expiresAtMs,
            submittedAtMs: 0
        })
    );
    return computeALDeliveryDeadline(lifecycle, Date.now()).state;
}

/** The first read of a list's admission fails, and so does each one within `forMs` of it. */
function failListReads({ forMs }: { readonly forMs: number; }): MockInstance {
    const { prototype } = WsQueueBoxServerReceiptAggregation;
    const read = prototype.readReceiptView;
    let failsUntilMs: number | undefined;
    return vi.spyOn(prototype, 'readReceiptView').mockImplementation(async function (this: WsQueueBoxServerReceiptAggregation, ref) {
        const isFirst = failsUntilMs === undefined;
        failsUntilMs ??= Date.now() + forMs;
        if (isFirst || Date.now() < failsUntilMs) {
            throw new Error('storage down');
        }
        return await read.call(this, ref);
    });
}
