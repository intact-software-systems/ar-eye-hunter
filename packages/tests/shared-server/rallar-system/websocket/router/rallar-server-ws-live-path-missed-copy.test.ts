// The rulings M1, M7 and M8 cited below are the maintainer's rulings on R16 of plans/active/alm-v1-production-readiness.md
// (a room copy missed on the default fan-out); slices 2 and 3 are that item's resend and its failed-NOTIFY republication,
// numbered within R16 and not the plan's own slices.
import { describe, expect, it, vi } from 'vitest';

import type { LiveWsNotice } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';

import { toTestALNackPayload } from '../../../../al-control-test-payloads.ts';
import {
    advanceLiveRoomClock,
    confirmLiveRoomSends,
    connectLiveRoomSession,
    createLiveRoomClusterFixture,
    LIVE_ROOM_OUTSIDE_TOPIC_ID,
    offerLiveRoomSends,
    readDeliveryWorkStatuses,
    readLiveRoomReceiptLines,
    readMessageCopies,
    settleLiveRoomCluster,
    type LiveRoomClusterFixture,
    type LiveRoomInstance
} from './live-room-cluster-fixture.ts';
import { createLiveRoomSend, LIVE_ROOM_ORIGIN, LIVE_ROOM_REF, LIVE_ROOM_SESSION_IDS, LiveRoom } from './live-room.ts';

/** Each recipient's ACK, offered on the instance its socket is on: instance, recipient, msgId. */
type Confirmation = readonly [LiveRoomInstance, string, string];

interface OfferAndConfirmInput {
    readonly sends: readonly ALMessage[];
    readonly confirmations: readonly Confirmation[];
}

const LIFETIME_MS = 10_000;
/** The default receipt policy's ACK timeout; three of them are the default retry count's windows. */
const ACK_TIMEOUT_MS = 2_000;
/** The line `publishRallarServerLiveWsNotice` prints for an admitted message whose notice failed to publish. */
const PUBLICATION_FAILED_LINE = 'Rallar server WS admitted publication failed for room.notification (m-1): NOTIFY failed';
/** The line the router prints for an admitted message whose notice cannot be encoded; a byte count follows it. */
const OVERSIZED_NOTICE_LINE = /^Rallar server WS admitted publication failed for room\.notification \(m-1\): Live WS notice is oversized/;
/** Over the 8,000 bytes below which a notice carries the message inline, so it carries the message's key instead. */
const KEY_NOTICE_TEXT = 'x'.repeat(9_000);

describe('a room send on an undeclared topic, live-only across two instances', () => {
    // Pins the fixture: two instances, each a recipient's, one receipt counted in the record both share.
    it('delivers a receipted send to a recipient on each instance once and completes its receipt', async () => {
        const fixture = await createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication: true });
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r1 = await connectLiveRoomSession(a, 'r1', undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);

        await offerAndConfirm(fixture, { sends: [createReceiptedSend(fixture, 'm-1')], confirmations: [[a, 'r1', 'm-1'], [b, 'r2', 'm-1']] });

        expect([readMessageCopies(r1), readMessageCopies(r2)]).toEqual([['m-1'], ['m-1']]);
        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual(['admitted:', 'complete:r1,r2']);
        expect(fixture.bus.notices).toHaveLength(1);
    });

    // P1, turned by ruling M1 (option 1): the server sends a receipted message again to each recipient that has not
    // confirmed it, one ACK timeout after the publication, and to that recipient alone.
    it('sends a copy again that a recipient\'s socket lost, once its ACK timeout has passed', async () => {
        const fixture = await createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication: true });
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(a, 'r1', undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', { msgId: 'm-2', copies: 1 });
        await offerAndConfirm(fixture, {
            sends: [createReceiptedSend(fixture, 'm-1'), createReceiptedSend(fixture, 'm-2')],
            confirmations: [[a, 'r1', 'm-1'], [a, 'r1', 'm-2'], [b, 'r2', 'm-1']]
        });

        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS - 500);
        expect([readMessageCopies(r2), fixture.bus.notices.length]).toEqual([['m-1'], 2]);

        await advanceLiveRoomClock(fixture, 500);
        expect(readMessageCopies(r2)).toEqual(['m-1', 'm-2']);
        expect(fixture.bus.notices.map(toNoticeAudience)).toEqual([
            'inline:r1,r2',
            'inline:r1,r2',
            'inline:r2'
        ]);
        expect([...a.handledMsgIds, ...b.handledMsgIds]).toEqual(['m-1', 'm-2']);

        await confirm(fixture, [b, 'r2', 'm-2']);
        expect(readLiveRoomReceiptLines(origin, 'm-2')).toEqual(['admitted:', 'complete:r1,r2']);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);
        expect([readMessageCopies(r2), fixture.bus.notices.length]).toEqual([['m-1', 'm-2'], 3]);
    });

    // P2, turned by ruling M1 (option 1): a resend reaches the sessions of an instance that never received the first
    // notice.
    it('sends a copy again whose notice the recipient\'s instance never received', async () => {
        const fixture = await createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication: true });
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(a, 'r1', undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);
        fixture.bus.withholdFrom('b');
        await offerAndConfirm(fixture, { sends: [createReceiptedSend(fixture, 'm-1')], confirmations: [[a, 'r1', 'm-1']] });
        fixture.bus.deliverToAll();

        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS);
        expect(readMessageCopies(r2)).toEqual(['m-1']);

        await confirm(fixture, [b, 'r2', 'm-1']);
        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual(['admitted:', 'complete:r1,r2']);
    });

    // P3, turned by ruling M1 (option 1): the resend reaches a recipient wherever it is connected at the tick, a
    // session of the admitted audience whose socket opened just after the hand-off included.
    it('sends a copy to a session of the audience whose socket opens after the hand-off', async () => {
        const fixture = await createLiveRoomClusterFixture({
            room: new LiveRoom([...LIVE_ROOM_SESSION_IDS, 'r3']),
            volatileInbound: false,
            livePublication: true
        });
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(a, 'r1', undefined);
        await connectLiveRoomSession(b, 'r2', undefined);
        await offerAndConfirm(fixture, { sends: [createReceiptedSend(fixture, 'm-1')], confirmations: [[a, 'r1', 'm-1'], [b, 'r2', 'm-1']] });

        const r3 = await connectLiveRoomSession(b, 'r3', undefined);
        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS);
        expect(readMessageCopies(r3)).toEqual(['m-1']);

        await confirm(fixture, [b, 'r3', 'm-1']);
        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual(['admitted:', 'complete:r1,r2,r3']);
    });

    // P5. No ruling turns it: M1 chose the server's own schedule, not the origin's second offer (R16 design, the second
    // offer as a trigger). Pins the second offer of a receipted send answered from the record, with nothing published
    // again. The clock does not move, so no resend of slice 2 falls inside the case.
    it('answers the origin\'s second offer from the receipt and publishes nothing', async () => {
        const fixture = await createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication: true });
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(a, 'r1', undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', { msgId: 'm-2', copies: 1 });
        const lost = createReceiptedSend(fixture, 'm-2');
        await offerAndConfirm(fixture, { sends: [createReceiptedSend(fixture, 'm-1'), lost], confirmations: [[a, 'r1', 'm-2']] });

        expect((await a.service.acceptIncomingMessage(lost, LIVE_ROOM_ORIGIN)).right).toEqual({ kind: 'duplicate' });
        await settleLiveRoomCluster(fixture);

        expect(fixture.bus.notices).toHaveLength(2);
        expect(readMessageCopies(r2)).toEqual(['m-1']);
        expect(readLiveRoomReceiptLines(origin, 'm-2')).toEqual(['admitted:', 'admitted:r1']);
    });

    // P4, receipted, turned by rulings M1 and M7 (option 1): a receipted send whose NOTIFY failed is published again
    // from the resend's schedule, and its topic handler is not run again.
    it('publishes a receipted send again whose publication failed', async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const fixture = await createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication: true });
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r1 = await connectLiveRoomSession(a, 'r1', undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);
        fixture.bus.failNextPublish();

        await offerAndConfirm(fixture, { sends: [createReceiptedSend(fixture, 'm-1')], confirmations: [] });
        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS);

        expect([readMessageCopies(r1), readMessageCopies(r2)]).toEqual([['m-1'], ['m-1']]);
        expect([...a.handledMsgIds, ...b.handledMsgIds]).toEqual(['m-1']);
        expect(await readDeliveryWorkStatuses(fixture)).toEqual(['COMPLETED']);
        expect(errors.mock.calls).toEqual([[PUBLICATION_FAILED_LINE]]);
        await confirm(fixture, [a, 'r1', 'm-1'], [b, 'r2', 'm-1']);
        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual(['admitted:', 'complete:r1,r2']);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);
        expect([readMessageCopies(r1), readMessageCopies(r2)]).toEqual([['m-1'], ['m-1']]);
    });

    // P4, unreceipted, turned by ruling M7 (option 1): an at-least-once send whose NOTIFY failed is published again,
    // receipted or not, one ACK timeout later and once, and its topic handler is not run again.
    it('publishes an unreceipted send again whose publication failed', async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const fixture = await createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication: true });
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r1 = await connectLiveRoomSession(a, 'r1', undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);
        fixture.bus.failNextPublish();

        await offerAndConfirm(fixture, { sends: [createUnreceiptedSend(fixture, 'm-1')], confirmations: [] });
        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS - 500);
        expect([readMessageCopies(r1), readMessageCopies(r2)]).toEqual([[], []]);

        await advanceLiveRoomClock(fixture, 500);
        expect([readMessageCopies(r1), readMessageCopies(r2)]).toEqual([['m-1'], ['m-1']]);
        expect([...a.handledMsgIds, ...b.handledMsgIds]).toEqual(['m-1']);
        expect(await readDeliveryWorkStatuses(fixture)).toEqual(['COMPLETED']);
        expect(errors.mock.calls).toEqual([[PUBLICATION_FAILED_LINE]]);
        await advanceLiveRoomClock(fixture, LIFETIME_MS);
        expect([readMessageCopies(r1), readMessageCopies(r2)]).toEqual([['m-1'], ['m-1']]);
        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual([]);
    });

    // Ruling M7 publishes again a send whose NOTIFY failed; a notice that cannot be encoded fails the same way at every
    // attempt. Pins such a first publication scheduled and failing again at each resend, one error line each time. The
    // copy reaching nobody is the large room unicast's own defect, reported apart from the resend.
    it('does not publish again a receipted room unicast whose notice is too large to encode', async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const fixture = await createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication: true });
        const { a, b } = fixture.instances;
        await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);
        const unicast = createReceiptedSend(fixture, 'm-1');
        const large: ALMessage = {
            ...unicast,
            targets: { mode: 'unicast', toPeerId: 'r2', groupRef: LIVE_ROOM_REF },
            payload: { ...unicast.payload, resource: JSON.stringify({ text: KEY_NOTICE_TEXT }) }
        };

        await offerAndConfirm(fixture, { sends: [large], confirmations: [] });
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(r2), fixture.bus.notices]).toEqual([[], []]);
        expect(errors.mock.calls).toEqual([[expect.stringMatching(OVERSIZED_NOTICE_LINE)]]);
    });

    // Ruling M7 and D14: a send whose NOTIFY keeps failing is published again up to three times, like any resend.
    it('stops publishing an unreceipted send again after three resends whose NOTIFY failed too', async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const fixture = await createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication: true });
        const { a, b } = fixture.instances;
        await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r1 = await connectLiveRoomSession(a, 'r1', undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);
        for (let attempt = 0; attempt < 4; attempt += 1) {
            fixture.bus.failNextPublish();
        }

        await offerAndConfirm(fixture, { sends: [createUnreceiptedSend(fixture, 'm-1')], confirmations: [] });
        await advanceLiveRoomClock(fixture, LIFETIME_MS);

        expect([readMessageCopies(r1), readMessageCopies(r2), fixture.bus.notices]).toEqual([[], [], []]);
        expect(errors.mock.calls).toEqual(Array.from({ length: 4 }, () => [PUBLICATION_FAILED_LINE]));
    });

    // D16 (a), ruled "Cover (a)": a send that names no room and whose NOTIFY failed is published again as it was first
    // published, here to every session of the workspace, nothing narrowed. A unicast outside a room never takes the
    // live publication: the WS server forwards it to the addressee's socket on its own process.
    it('publishes a broadcast to the workspace again whose publication failed', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const fixture = await createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication: true });
        const { a, b } = fixture.instances;
        const origin = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const r1 = await connectLiveRoomSession(a, 'r1', undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);
        fixture.bus.failNextPublish();

        await offerAndConfirm(fixture, { sends: [createWorkspaceBroadcast(fixture)], confirmations: [] });
        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS);
        expect([readMessageCopies(r1), readMessageCopies(r2)]).toEqual([['m-1'], ['m-1']]);

        await advanceLiveRoomClock(fixture, LIFETIME_MS);
        expect([readMessageCopies(r1), readMessageCopies(r2), readMessageCopies(origin)]).toEqual([['m-1'], ['m-1'], []]);
        expect([...a.handledMsgIds, ...b.handledMsgIds]).toEqual(['m-1']);
    });

    // P6. No ruling turns it: ruling M8 (option 1) keeps hop order on an undeclared topic a stated limit. Pins the
    // refusal of a recipient's gap NACK for a live-path message, which has no outbound row to repair from.
    it('refuses a recipient\'s gap NACK for a hop-ordered send on a default topic', async () => {
        const fixture = await createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication: true });
        const { a, b } = fixture.instances;
        await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(a, 'r1', undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', { msgId: 'm-2', copies: 1 });
        const sends = [1, 2, 3].map((seq) => createOrderedSend(fixture, seq));
        await offerAndConfirm(fixture, { sends, confirmations: [] });
        expect(readMessageCopies(r2)).toEqual(['m-1', 'm-3']);

        const answer = await b.service.acceptIncomingMessage(createGapNack(fixture, sends[2]!), 'r2');
        await settleLiveRoomCluster(fixture);

        expect(answer.left).toEqual({ code: 'unauthorized', message: 'AL repair request names no relayed message admitted to its sender' });
        expect(readMessageCopies(r2)).toEqual(['m-1', 'm-3']);
    });

    // P7, turned for the origin. Pins what a resend sent as a key notice meets: such a notice names no recipients, so
    // the receiving instance writes the copy to every session of the stored admitted audience it holds, but never to the
    // origin's own socket, which an inline notice leaves out too. The origin's socket on b stands for an origin
    // connected to another instance than the one it sent on. A key notice still cannot be narrowed to the recipients
    // that have not confirmed.
    it('writes a key notice\'s copy to every admitted session on the receiving instance but the origin\'s', async () => {
        const fixture = await createLiveRoomClusterFixture({ room: new LiveRoom(LIVE_ROOM_SESSION_IDS), volatileInbound: false, livePublication: true });
        const { a, b } = fixture.instances;
        const originOnA = await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
        const originOnB = await connectLiveRoomSession(b, LIVE_ROOM_ORIGIN, undefined);
        await connectLiveRoomSession(a, 'r1', undefined);
        const r2 = await connectLiveRoomSession(b, 'r2', undefined);
        const inline = createReceiptedSend(fixture, 'm-1');
        const keyed: ALMessage = {
            ...createReceiptedSend(fixture, 'm-2'),
            payload: { ...inline.payload, resource: JSON.stringify({ text: KEY_NOTICE_TEXT }) }
        };

        await offerAndConfirm(fixture, { sends: [inline, keyed], confirmations: [] });

        expect(fixture.bus.notices.map((notice) => notice.delivery)).toEqual(['inline', 'inbound-key']);
        expect(readMessageCopies(r2)).toEqual(['m-1', 'm-2']);
        expect([readMessageCopies(originOnA), readMessageCopies(originOnB)]).toEqual([[], []]);
    });
});

/** A receipted send from the origin, sent now and living `LIFETIME_MS`. */
function createReceiptedSend(fixture: LiveRoomClusterFixture, msgId: string): ALMessage {
    return createLiveRoomSend({ msgId, nowMs: fixture.clock.nowMs, lifetimeMs: LIFETIME_MS, ack: 'receiver' });
}

/** The lane send: at-least-once, no receipt. */
function createUnreceiptedSend(fixture: LiveRoomClusterFixture, msgId: string): ALMessage {
    return createLiveRoomSend({ msgId, nowMs: fixture.clock.nowMs, lifetimeMs: LIFETIME_MS, ack: 'none' });
}

/** An unreceipted at-least-once send `m-1` from the origin to every session of its workspace, on a topic outside rooms. */
function createWorkspaceBroadcast(fixture: LiveRoomClusterFixture): ALMessage {
    const send = createUnreceiptedSend(fixture, 'm-1');
    return {
        ...send,
        route: { ...send.route, topicId: LIVE_ROOM_OUTSIDE_TOPIC_ID },
        targets: { mode: 'broadcast', scope: 'world' }
    };
}

/** The `seq`th unreceipted send of the origin's one ordering key, as `m-<seq>`. */
function createOrderedSend(fixture: LiveRoomClusterFixture, seq: number): ALMessage {
    return { ...createUnreceiptedSend(fixture, `m-${seq}`), ordering: { orderingKey: 'k', epoch: 1, seq } };
}

/** The gap NACK a recipient sends the origin on reading `later` while it misses the sequence before it. */
function createGapNack(fixture: LiveRoomClusterFixture, later: ALMessage): ALMessage {
    const nowMs = fixture.clock.nowMs;
    const missingSeq = later.ordering!.seq! - 1;
    return newALNackControlMessage(
        { v: 4, msgId: 'r2-gap-1', senderId: 'r2', ts: nowMs, traceId: 'trace-live-path-missed-copy' },
        toTestALNackPayload({
            msgId: later.id.msgId,
            fromPeerId: 'r2',
            toPeerId: LIVE_ROOM_ORIGIN,
            reason: 'gap',
            observedAtEpochMs: nowMs,
            orderingKey: toALOrderingTrackKey(later)!,
            expectedSeq: missingSeq,
            missingRanges: [{ from: missingSeq, to: missingSeq }]
        })
    );
}

/** Offers each send from the origin on instance a and settles the cluster after each, then offers the ACKs. */
async function offerAndConfirm(fixture: LiveRoomClusterFixture, { sends, confirmations }: OfferAndConfirmInput): Promise<void> {
    await offerLiveRoomSends(fixture, sends);
    await confirm(fixture, ...confirmations);
}

/** Offers each recipient's ACK on the instance its socket is on, then settles the cluster. */
async function confirm(fixture: LiveRoomClusterFixture, ...confirmations: readonly Confirmation[]): Promise<void> {
    await confirmLiveRoomSends(fixture, confirmations.map(([instance, recipient, msgId]) => ({ instance, recipient, msgId })));
}

/** A notice as `delivery:recipients`, the recipients its inline audience names; a key notice names none. */
function toNoticeAudience(notice: LiveWsNotice): string {
    return notice.delivery === 'inline' && 'recipientSessionIds' in notice.audience
        ? `inline:${notice.audience.recipientSessionIds.join(',')}`
        : notice.delivery;
}
