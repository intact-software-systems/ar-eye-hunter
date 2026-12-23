import { describe, expect, it, vi } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { resolveALFrozenMulticastAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import type { ALAckAlgo } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALOutboundPendingAckSnapshot } from '@shared/alm/al-runtime-state-snapshots.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { toAcceptedLayout, toPromotedLayout, type RoomLayout, type SessionNextHops } from './rtc-layout-mesh-fixture.ts';
import {
    acknowledgeAtOrigin,
    createOriginOverlay,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    SERVED_REPLACED_LAYOUT_OVERLAP_MS,
    signRoomNackPayload,
    toOriginSnapshotAfterLeave,
    useFakeClock,
    type CapturedChannel,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';

import { toTestALNackPayload } from '../../al-control-test-payloads.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';

type ListedAudienceBySeq = Readonly<Record<number, readonly string[]>>;

/** Seq 2 is listed to `b` alone; seq 1 and seq 3 to `b` and `c`. */
const SEQ_2_WITHOUT_C: ListedAudienceBySeq = { 1: ['b', 'c'], 2: ['b'], 3: ['b', 'c'] };

/** Seq 2 is listed to `c` alone; seq 1 and seq 3 to `b` and `c`. */
const SEQ_2_TO_C_ALONE: ListedAudienceBySeq = { 1: ['b', 'c'], 2: ['c'], 3: ['b', 'c'] };

/** Seq 2 is listed to `b` and to `d`, which the layout does not place; seq 1 and seq 3 to `b` and `c`. */
const SEQ_2_WITHOUT_C_WITH_UNPLACED_D: ListedAudienceBySeq = { 1: ['b', 'c'], 2: ['b', 'd'], 3: ['b', 'c'] };

/** Every sequence is listed to `b` and `c`. */
const SEQ_TO_B_AND_C: ListedAudienceBySeq = { 1: ['b', 'c'], 2: ['b', 'c'], 3: ['b', 'c'] };

/** Seq 3 is listed to `b` alone; seq 1 and seq 2 to `b` and `c`. */
const SEQ_3_WITHOUT_C: ListedAudienceBySeq = { 1: ['b', 'c'], 2: ['b', 'c'], 3: ['b'] };

/** The origin reaches `b` directly and `c` only through the relay `r`, which no sequence lists. */
const C_BELOW_RELAY_R: SessionNextHops = { a: ['b', 'r'], b: ['a'], r: ['a', 'c'], c: ['r'] };

/** The layout the track was sent on: `b` and `c` below the origin, the relay `r` a leaf of it. */
const R_LEAF: SessionNextHops = { a: ['b', 'c', 'r'], b: ['a'], c: ['a'], r: ['a'] };

/** `b` and `c` below the relay `r`, which no sequence lists. */
const B_AND_C_BELOW_RELAY_R: SessionNextHops = { a: ['r'], r: ['a', 'b', 'c'], b: ['r'], c: ['r'] };

/** `b` below the relay `r`, and no row for `c`: the layout cannot place the frozen recipient. */
const B_BELOW_RELAY_R_C_UNPLACED: SessionNextHops = { a: ['r'], r: ['a', 'b'], b: ['r'] };

/** `b` below the relay `r`, and `c` still below the origin. */
const B_BELOW_RELAY_R: SessionNextHops = { a: ['c', 'r'], r: ['a', 'b'], b: ['r'], c: ['a'] };

/** Whether the layout the track was sent on is still in force when the relay asks. */
type ReplacedLayout = 'in force' | 'gone';

/** The origin's first receipt retry after the send, which re-routes the track over the layout accepted meanwhile. */
const FIRST_RECEIPT_RETRY_MS = 2_500;

/** An overlap that outlasts the first receipt retry, and one that ends before it. */
const OVERLAP_MS: Readonly<Record<ReplacedLayout, number>> = { 'in force': SERVED_REPLACED_LAYOUT_OVERLAP_MS, gone: 2_000 };

describe('the RTC origin\'s repair of an ungranted ordered room send to a direct neighbour', () => {
    useFakeClock();

    it.each(['receiver', 'none'] as const)(
        'sends no copy of a %s sequence to a neighbour its frozen audience leaves out when that neighbour asks for it',
        async (ack) => {
            const origin = await createListedTrackOrigin({ ack, audienceBySeq: SEQ_2_WITHOUT_C });
            const missing = origin.frames[1]!;
            const sentToCBefore = origin.fixture.channels.c!.sent.length;

            await acceptGapNack(origin.fixture, { fromPeerId: 'c', logicalRecipientPeerId: 'c', revealing: origin.frames[2]! });

            expect(readControlAdmissionOutcomes(origin.fixture, 'gap-from-c')).toEqual(['committed']);
            expect(origin.frames.map((frame) => resolveALFrozenMulticastAudience(frame.targets)?.recipientPeerIds)).toEqual([['b', 'c'], ['b'], ['b', 'c']]);
            expect(readCopiesOf(origin.fixture.channels.c!.sent.slice(0, sentToCBefore), missing)).toEqual([]);
            expect(readCopiesOf(origin.fixture.channels.c!.sent.slice(sentToCBefore), missing)).toEqual([]);
        }
    );

    it.each(['receiver', 'none'] as const)(
        'repairs a %s sequence to a neighbour its frozen audience holds when that neighbour asks for it',
        async (ack) => {
            const origin = await createListedTrackOrigin({ ack, audienceBySeq: SEQ_2_WITHOUT_C });
            const missing = origin.frames[1]!;
            const sentToBBefore = origin.fixture.channels.b!.sent.length;

            await acceptGapNack(origin.fixture, { fromPeerId: 'b', logicalRecipientPeerId: 'b', revealing: origin.frames[2]! });

            expect(readCopiesOf(origin.fixture.channels.b!.sent.slice(sentToBBefore), missing)).toHaveLength(1);
        }
    );

    // D1118: the repair authority read plans the named message's repair through the same audience check, so the control
    // is not handled before the control admission's validation could state a refusal.
    it.each(['receiver', 'none'] as const)(
        'leaves unhandled a gap NACK naming a %s sequence its frozen audience leaves the requester out of, and sends it no copy of the gap',
        async (ack) => {
            const origin = await createListedTrackOrigin({ ack, audienceBySeq: SEQ_3_WITHOUT_C });
            const missing = origin.frames[1]!;
            const sentToCBefore = origin.fixture.channels.c!.sent.length;

            await acceptGapNack(origin.fixture, { fromPeerId: 'c', logicalRecipientPeerId: 'c', revealing: origin.frames[2]! });

            expect(readControlAdmissionOutcomes(origin.fixture, 'gap-from-c')).toEqual(['not-handled']);
            expect(readCopiesOf(origin.fixture.channels.c!.sent.slice(sentToCBefore), missing)).toEqual([]);
        }
    );
});

describe('the RTC origin\'s repair of an ungranted ordered room send through a relay', () => {
    useFakeClock();

    it.each(['receiver', 'none'] as const)(
        'commits the relay\'s gap NACK for a recipient below it that a %s sequence\'s frozen audience leaves out, and sends the relay neither that sequence nor any control',
        async (ack) => {
            const origin = await createListedTrackOrigin({ ack, audienceBySeq: SEQ_2_WITHOUT_C, nextHops: C_BELOW_RELAY_R });
            const missing = origin.frames[1]!;
            const sentToRBefore = origin.fixture.channels.r!.sent.length;

            await acceptGapNack(origin.fixture, { fromPeerId: 'r', logicalRecipientPeerId: 'c', revealing: origin.frames[2]! });
            // Past the longest bounded hold a requester keeps its gap open (10.5 s): nothing answers it, as D530's granted case.
            await vi.advanceTimersByTimeAsync(11_000);

            expect(readControlAdmissionOutcomes(origin.fixture, 'gap-from-r')).toEqual(['committed']);
            expect(readCopiesOf(origin.fixture.channels.r!.sent.slice(0, sentToRBefore), missing)).toEqual([]);
            // Only the receipt retries of the sequences the relay's subtree is owed cross the link: no repair, no refusal control.
            expect(readSeqsSentSince(origin.fixture.channels.r!, sentToRBefore).filter((seq) => seq !== 1 && seq !== 3)).toEqual([]);
        }
    );

    it.each(['receiver', 'none'] as const)(
        'repairs a %s sequence through the relay for a recipient below it that the sequence\'s frozen audience holds',
        async (ack) => {
            const origin = await createListedTrackOrigin({ ack, audienceBySeq: SEQ_2_TO_C_ALONE, nextHops: C_BELOW_RELAY_R });
            const missing = origin.frames[1]!;
            const sentToRBefore = origin.fixture.channels.r!.sent.length;

            await acceptGapNack(origin.fixture, { fromPeerId: 'r', logicalRecipientPeerId: 'c', revealing: origin.frames[2]! });

            expect(readCopiesOf(origin.fixture.channels.r!.sent.slice(sentToRBefore), missing)).toHaveLength(1);
        }
    );

    it('repairs a hop-receipted sequence to the relay asking for its own subtree, which no sequence lists (R-S2c-ii-9)', async () => {
        const origin = await createListedTrackOrigin({ ack: 'hop', audienceBySeq: SEQ_2_TO_C_ALONE, nextHops: C_BELOW_RELAY_R });
        const missing = origin.frames[1]!;
        const sentToRBefore = origin.fixture.channels.r!.sent.length;

        await acceptGapNack(origin.fixture, { fromPeerId: 'r', logicalRecipientPeerId: 'r', revealing: origin.frames[2]! });

        expect(readCopiesOf(origin.fixture.channels.r!.sent.slice(sentToRBefore), missing)).toHaveLength(1);
    });
});

describe('the RTC origin\'s repair of an ungranted ordered room send under a hop receipt', () => {
    useFakeClock();

    it.each(['hop', 'subtree'] as const)(
        'sends no copy of a %s-receipted sequence to a direct leaf its frozen audience leaves out when that leaf asks for it',
        async (ack) => {
            const origin = await createListedTrackOrigin({ ack, audienceBySeq: SEQ_2_WITHOUT_C });
            const missing = origin.frames[1]!;
            const sentToCBefore = origin.fixture.channels.c!.sent.length;

            await acceptGapNack(origin.fixture, { fromPeerId: 'c', logicalRecipientPeerId: 'c', revealing: origin.frames[2]! });

            expect(readControlAdmissionOutcomes(origin.fixture, 'gap-from-c')).toEqual(['committed']);
            expect(readCopiesOf(origin.fixture.channels.c!.sent.slice(0, sentToCBefore), missing)).toEqual([]);
            expect(readCopiesOf(origin.fixture.channels.c!.sent.slice(sentToCBefore), missing)).toEqual([]);
        }
    );

    it.each(['hop', 'subtree'] as const)(
        'repairs a %s-receipted sequence to a direct leaf its frozen audience holds when that leaf asks for it',
        async (ack) => {
            const origin = await createListedTrackOrigin({ ack, audienceBySeq: SEQ_2_WITHOUT_C });
            const missing = origin.frames[1]!;
            const sentToBBefore = origin.fixture.channels.b!.sent.length;

            await acceptGapNack(origin.fixture, { fromPeerId: 'b', logicalRecipientPeerId: 'b', revealing: origin.frames[2]! });

            expect(readCopiesOf(origin.fixture.channels.b!.sent.slice(sentToBBefore), missing)).toHaveLength(1);
        }
    );

    it.each(['hop', 'subtree'] as const)(
        'sends no copy of a %s-receipted sequence to a relay asking for its own subtree when that subtree holds none of the sequence\'s frozen audience',
        async (ack) => {
            const origin = await createListedTrackOrigin({ ack, audienceBySeq: SEQ_2_WITHOUT_C, nextHops: C_BELOW_RELAY_R });
            const missing = origin.frames[1]!;
            const sentToRBefore = origin.fixture.channels.r!.sent.length;

            await acceptGapNack(origin.fixture, { fromPeerId: 'r', logicalRecipientPeerId: 'r', revealing: origin.frames[2]! });

            expect(readControlAdmissionOutcomes(origin.fixture, 'gap-from-r')).toEqual(['committed']);
            expect(readCopiesOf(origin.fixture.channels.r!.sent.slice(0, sentToRBefore), missing)).toEqual([]);
            expect(readCopiesOf(origin.fixture.channels.r!.sent.slice(sentToRBefore), missing)).toEqual([]);
        }
    );

    it('repairs a subtree-receipted sequence to the relay asking for its own subtree, which holds the sequence\'s frozen audience', async () => {
        const origin = await createListedTrackOrigin({ ack: 'subtree', audienceBySeq: SEQ_2_TO_C_ALONE, nextHops: C_BELOW_RELAY_R });
        const missing = origin.frames[1]!;
        const sentToRBefore = origin.fixture.channels.r!.sent.length;

        await acceptGapNack(origin.fixture, { fromPeerId: 'r', logicalRecipientPeerId: 'r', revealing: origin.frames[2]! });

        expect(readCopiesOf(origin.fixture.channels.r!.sent.slice(sentToRBefore), missing)).toHaveLength(1);
    });
});

describe('the RTC origin\'s repair of an ungranted ordered room send whose layout cannot place every frozen recipient', () => {
    useFakeClock();

    // F1, ruled 2026-12-19: a layout that cannot place a recipient serves only the in-audience direct neighbours; the copy
    // for the recipient it cannot place waits for a layout that does.
    it.each(['hop', 'subtree'] as const)(
        'sends no copy of a %s-receipted sequence to a direct leaf its frozen audience leaves out when that leaf asks for it',
        async (ack) => {
            const origin = await createListedTrackOrigin({ ack, audienceBySeq: SEQ_2_WITHOUT_C_WITH_UNPLACED_D, unplacedSessionIds: ['d'] });
            const missing = origin.frames[1]!;
            const sentToCBefore = origin.fixture.channels.c!.sent.length;

            await acceptGapNack(origin.fixture, { fromPeerId: 'c', logicalRecipientPeerId: 'c', revealing: origin.frames[2]! });

            expect(resolveALFrozenMulticastAudience(missing.targets)?.recipientPeerIds).toEqual(['b', 'd']);
            expect(readCopiesOf(origin.fixture.channels.c!.sent.slice(sentToCBefore), missing)).toEqual([]);
        }
    );
});

describe('the RTC origin\'s repair of an ungranted ordered room send after a layout change between the send and the NACK', () => {
    useFakeClock();

    const cases = (['hop', 'subtree'] as const).flatMap((ack) =>
        (['in force', 'gone'] as const satisfies readonly ReplacedLayout[]).map((replaced) => [ack, replaced] as const)
    );

    it.each(cases)(
        'repairs a %s-receipted sequence to the relay asking for its own subtree once the new layout puts the sequence\'s frozen recipient below it, the replaced layout %s',
        async (ack, replaced) => {
            const origin = await createListedTrackOrigin({
                ack,
                audienceBySeq: SEQ_2_TO_C_ALONE,
                nextHops: R_LEAF,
                replacedLayoutOverlapMs: OVERLAP_MS[replaced]
            });
            const missing = origin.frames[1]!;
            await acceptRelayedLayout(origin, B_AND_C_BELOW_RELAY_R);
            const sentToRBefore = origin.fixture.channels.r!.sent.length;

            await acceptGapNack(origin.fixture, { fromPeerId: 'r', logicalRecipientPeerId: 'r', revealing: origin.frames[2]! });

            expect(readCopiesOf(origin.fixture.channels.r!.sent.slice(sentToRBefore), missing)).toHaveLength(1);
        }
    );

    it.each(cases)(
        'repairs a %s-receipted sequence to the relay asking for its own subtree, the replaced layout %s, and the relay carries it on to the frozen recipient below it alone',
        async (ack, replaced) => {
            const origin = await createListedTrackOrigin({
                ack,
                audienceBySeq: SEQ_2_TO_C_ALONE,
                nextHops: R_LEAF,
                replacedLayoutOverlapMs: OVERLAP_MS[replaced]
            });
            const missing = origin.frames[1]!;
            await acceptRelayedLayout(origin, B_AND_C_BELOW_RELAY_R);
            const sentToRBefore = origin.fixture.channels.r!.sent.length;
            await acceptGapNack(origin.fixture, { fromPeerId: 'r', logicalRecipientPeerId: 'r', revealing: origin.frames[2]! });
            const relay = createRelayOn(origin, B_AND_C_BELOW_RELAY_R);

            await relay.receive(readCopiesOf(origin.fixture.channels.r!.sent.slice(sentToRBefore), missing)[0]!, 'a');

            expect(readCopiesOf(await relay.readSent('c'), missing)).toHaveLength(1);
            expect(readCopiesOf(await relay.readSent('b'), missing)).toEqual([]);
        }
    );

    it.each(cases)(
        'sends no copy of a %s-receipted sequence to the relay asking for its own subtree when the new layout cannot place the sequence\'s frozen recipient, the replaced layout %s',
        async (ack, replaced) => {
            const origin = await createListedTrackOrigin({
                ack,
                audienceBySeq: SEQ_2_TO_C_ALONE,
                nextHops: R_LEAF,
                replacedLayoutOverlapMs: OVERLAP_MS[replaced]
            });
            const missing = origin.frames[1]!;
            await acceptRelayedLayout(origin, B_BELOW_RELAY_R_C_UNPLACED);
            const sentToRBefore = origin.fixture.channels.r!.sent.length;

            await acceptGapNack(origin.fixture, { fromPeerId: 'r', logicalRecipientPeerId: 'r', revealing: origin.frames[2]! });

            expect(readCopiesOf(origin.fixture.channels.r!.sent.slice(sentToRBefore), missing)).toEqual([]);
        }
    );

    it.each(cases)(
        'retries a %s-receipted sequence through no relay whose subtree holds none of its frozen audience in any layout in force, the replaced layout %s',
        async (ack, replaced) => {
            const origin = await createListedTrackOrigin({
                ack,
                audienceBySeq: SEQ_2_TO_C_ALONE,
                nextHops: R_LEAF,
                replacedLayoutOverlapMs: OVERLAP_MS[replaced]
            });

            await acceptRelayedLayout(origin, B_BELOW_RELAY_R);

            expect(readCopiesOf(origin.fixture.channels.r!.sent, origin.frames[1]!)).toEqual([]);
        }
    );

    it.each(cases)(
        'commits the relay\'s gap NACK for its own subtree and sends it no copy of a %s-receipted sequence when no layout in force puts the sequence\'s frozen recipient below it, the replaced layout %s',
        async (ack, replaced) => {
            const origin = await createListedTrackOrigin({
                ack,
                audienceBySeq: SEQ_2_TO_C_ALONE,
                nextHops: R_LEAF,
                replacedLayoutOverlapMs: OVERLAP_MS[replaced]
            });
            const missing = origin.frames[1]!;
            await acceptRelayedLayout(origin, B_BELOW_RELAY_R);
            const sentToRBefore = origin.fixture.channels.r!.sent.length;

            await acceptGapNack(origin.fixture, { fromPeerId: 'r', logicalRecipientPeerId: 'r', revealing: origin.frames[2]! });

            expect(readControlAdmissionOutcomes(origin.fixture, 'gap-from-r')).toEqual(['committed']);
            expect(readCopiesOf(origin.fixture.channels.r!.sent.slice(sentToRBefore), missing)).toEqual([]);
        }
    );
});

describe('the RTC origin\'s repair to a relay that leads to the frozen recipient only in the layout before the last one replaced', () => {
    useFakeClock();

    /** Two promotions after `C_BELOW_RELAY_R`: neither leaves `r` a neighbour of the origin, nor `c` below it. */
    const PROMOTED_TWICE: readonly RoomLayout[] = [
        { version: 2, tree: { a: ['b', 'c'], b: ['a', 'r'], r: ['b'], c: ['a'] } },
        { version: 3, tree: { a: ['c'], c: ['a', 'b'], b: ['c', 'r'], r: ['b'] } }
    ];
    const FIRST_FORWARDING_HALF_MS = SERVED_REPLACED_LAYOUT_OVERLAP_MS / 2;

    it.each(
        (['hop', 'subtree'] as const).flatMap((ack) => [
            { ack, when: 'inside that layout\'s forwarding half', askedAfterMs: FIRST_FORWARDING_HALF_MS - 1, copies: 1 },
            { ack, when: 'as that half ends', askedAfterMs: FIRST_FORWARDING_HALF_MS, copies: 0 }
        ])
    )('answers its gap NACK for a $ack-receipted sequence with $copies copies $when', async ({ ack, askedAfterMs, copies }) => {
        const origin = await createListedTrackOrigin({ ack, audienceBySeq: SEQ_2_TO_C_ALONE, nextHops: C_BELOW_RELAY_R });
        const missing = origin.frames[1]!;
        for (const layout of PROMOTED_TWICE) {
            const accepted = toAcceptedLayout(origin.snapshot, layout, 'a');
            origin.fixture.groups.accept('room', accepted.snapshot);
            origin.fixture.acceptOverlay(accepted.overlay);
        }
        await vi.advanceTimersByTimeAsync(askedAfterMs);
        const sentToRBefore = origin.fixture.channels.r!.sent.length;

        await acceptGapNack(origin.fixture, { fromPeerId: 'r', logicalRecipientPeerId: 'r', revealing: origin.frames[2]! });

        expect(readControlAdmissionOutcomes(origin.fixture, 'gap-from-r')).toEqual(['committed']);
        expect(readCopiesOf(origin.fixture.channels.r!.sent.slice(sentToRBefore), missing)).toHaveLength(copies);
    });
});

describe('the RTC origin\'s repair through a relay after a frozen recipient refused the sequence, the replaced layout in force', () => {
    useFakeClock();

    it.each(['hop', 'subtree'] as const)(
        'keeps the recipient that refused a %s-receipted sequence visited in the relay\'s copy, so the relay carries it on to the other recipient below it alone',
        async (ack) => {
            const origin = await createListedTrackOrigin({
                ack,
                audienceBySeq: SEQ_TO_B_AND_C,
                nextHops: R_LEAF,
                replacedLayoutOverlapMs: OVERLAP_MS['in force']
            });
            const missing = origin.frames[1]!;
            await refuseAtOrigin(origin.fixture, { fromPeerId: 'b', refused: missing });
            await acceptRelayedLayout(origin, B_AND_C_BELOW_RELAY_R);
            const sentToRBefore = origin.fixture.channels.r!.sent.length;
            await acceptGapNack(origin.fixture, { fromPeerId: 'r', logicalRecipientPeerId: 'r', revealing: origin.frames[2]! });
            const relay = createRelayOn(origin, B_AND_C_BELOW_RELAY_R);

            await relay.receive(readCopiesOf(origin.fixture.channels.r!.sent.slice(sentToRBefore), missing)[0]!, 'a');

            expect(readControlAdmissionOutcomes(origin.fixture, 'refusal-from-b')).toEqual(['committed']);
            expect(readCopiesOf(await relay.readSent('c'), missing)).toHaveLength(1);
            expect(readCopiesOf(await relay.readSent('b'), missing)).toEqual([]);
        }
    );
});

describe('the RTC origin\'s receipt retry re-routed around a failed hop whose fallback copies serve a part of the frozen audience', () => {
    useFakeClock();

    it('completes a hop-receipted retry on the ACK of the one hop it sends a copy to, and expects no hop it sends none', async () => {
        const origin = await createMixedFallbackRetryOrigin('hop');

        await vi.advanceTimersByTimeAsync(FIRST_RECEIPT_RETRY_MS);

        expect(readCopiesOf(origin.fixture.channels.r!.sent, origin.frame)).toEqual([]);
        expect(await origin.readPendingAck()).toBeUndefined();
        expect(readAcknowledgements(origin.fixture).at(-1)).toMatchObject({ complete: true });
    });

    it('completes a subtree-receipted retry once the hop it routed around answers late, and expects no hop it sends no copy', async () => {
        const origin = await createMixedFallbackRetryOrigin('subtree');
        await vi.advanceTimersByTimeAsync(FIRST_RECEIPT_RETRY_MS);
        expect(readCopiesOf(origin.fixture.channels.r!.sent, origin.frame)).toEqual([]);

        await origin.acknowledge('c');

        expect(await origin.readPendingAck()).toBeUndefined();
        expect(readAcknowledgements(origin.fixture).at(-1)).toMatchObject({ complete: true });
    });
});

describe('the RTC origin\'s receiver retry toward a frozen recipient a newer layout places below a relay, the replaced layout in force', () => {
    useFakeClock();

    // The retry reaches the missing recipient's new parent only: that parent drops it as a duplicate (F1r, F2).
    it('leaves the confirmed recipient below the relay unvisited in the relay\'s copy, so the relay forwards the retry to it, the missing recipient\'s new parent', async () => {
        const origin = await createLatePlacedRecipientRetryOrigin();
        const relay = createRtcRelayOverlayFixture({
            selfPeerId: 'r',
            snapshot: origin.snapshot,
            neighbourPeerIds: C_BELOW_B_BELOW_RELAY_R.r!,
            initialOverlay: createOriginOverlay(C_BELOW_B_BELOW_RELAY_R.r!, C_BELOW_B_BELOW_RELAY_R)
        });
        const retried = readCopiesOf(origin.fixture.channels.r!.sent, origin.frame);
        expect(retried).toHaveLength(1);

        await relay.receive(retried[0]!, 'a');

        expect(readCopiesOf(await relay.readSent('b'), origin.frame)).toHaveLength(1);
    });
});

/** The layout the send went out on: `b` and the relay `r` leaves of the origin, the frozen recipient `c` unplaced. */
const B_AND_R_LEAVES: SessionNextHops = { a: ['b', 'r'], b: ['a'], r: ['a'] };

/** The newer layout: `c` below `b`, below the relay `r`. */
const C_BELOW_B_BELOW_RELAY_R: SessionNextHops = { a: ['r'], r: ['a', 'b'], b: ['r', 'c'], c: ['b'] };

interface LatePlacedRecipientRetryOrigin {
    readonly snapshot: GroupSnapshot;
    readonly fixture: RtcOriginOverlayFixture;
    readonly frame: ALMessage;
}

/**
 * The origin `a` sent seq 1, frozen to `b` and `c`, over `B_AND_R_LEAVES`; `b` confirmed and completed its hop, and the
 * origin accepted `C_BELOW_B_BELOW_RELAY_R` with the replaced layout in force, then ran its first receipt retry for `c`.
 */
async function createLatePlacedRecipientRetryOrigin(): Promise<LatePlacedRecipientRetryOrigin> {
    const snapshot = createOriginSnapshot(['a', 'b', 'c', 'r'], 4);
    const fixture = createRtcOriginOverlayFixture({ snapshot, nextHopPeerIds: B_AND_R_LEAVES.a!, nextHopsBySessionId: B_AND_R_LEAVES });
    const admitted = await fixture.manager.enqueueLegIfAbsent(createListedFrame(1, { ack: 'receiver', audienceBySeq: { 1: ['b', 'c'] } }), 'hold');
    await vi.advanceTimersByTimeAsync(0);
    const frame = readFirstCopy(fixture, admitted.message);
    for (const status of ['delivered', 'subtree-complete'] as const) {
        await acknowledgeAtOrigin(fixture.manager, {
            msgId: frame.id.msgId,
            fromPeerId: 'b',
            logicalRecipientPeerId: 'b',
            status,
            key: ROOM_PUBLICATION_CRYPTO
        });
    }
    const accepted = toAcceptedLayout(snapshot, toPromotedLayout(C_BELOW_B_BELOW_RELAY_R), 'a');
    fixture.groups.accept('room', accepted.snapshot);
    fixture.acceptOverlay(accepted.overlay);
    await vi.advanceTimersByTimeAsync(FIRST_RECEIPT_RETRY_MS);
    return { snapshot, fixture, frame };
}

/** `d` below `b`, `c` a direct leaf, and the relay `r` a leaf no sequence lists. */
const D_BELOW_B_C_AND_R_LEAVES: SessionNextHops = { a: ['b', 'c', 'r'], b: ['a', 'd'], c: ['a'], d: ['b'], r: ['a'] };

/** `c` and `d` apart from the origin, which reaches the leaves `b` and `r` alone. */
const C_AND_D_APART: SessionNextHops = { a: ['b', 'r'], b: ['a'], r: ['a'], c: ['d'], d: ['c'] };

interface MixedFallbackRetryOrigin {
    readonly fixture: RtcOriginOverlayFixture;
    readonly frame: ALMessage;
    readPendingAck(): Promise<ALOutboundPendingAckSnapshot | undefined>;
    acknowledge(fromPeerId: string): Promise<void>;
}

/**
 * The origin `a` sent seq 1, frozen to `c` and `d`, over `D_BELOW_B_C_AND_R_LEAVES`; `b` completed its subtree, `c` left
 * the room unanswered, and the origin accepted `C_AND_D_APART` with the replaced layout still in force. The first
 * receipt retry routes around `c`: no hop of the new layout leads to the audience, so its fallback addresses `b`, whose
 * copy serves `d` over the replaced layout, and `r`, whose copy serves none.
 */
async function createMixedFallbackRetryOrigin(ack: 'hop' | 'subtree'): Promise<MixedFallbackRetryOrigin> {
    const snapshot = createOriginSnapshot(['a', 'b', 'c', 'd', 'r'], 4);
    const fixture = createRtcOriginOverlayFixture({
        snapshot,
        nextHopPeerIds: D_BELOW_B_C_AND_R_LEAVES.a!,
        nextHopsBySessionId: D_BELOW_B_C_AND_R_LEAVES
    });
    const admitted = await fixture.manager.enqueueLegIfAbsent(createListedFrame(1, { ack, audienceBySeq: { 1: ['c', 'd'] } }), 'hold');
    await vi.advanceTimersByTimeAsync(0);
    const frame = readFirstCopy(fixture, admitted.message);
    const acknowledge = (fromPeerId: string) =>
        acknowledgeAtOrigin(fixture.manager, {
            msgId: frame.id.msgId,
            fromPeerId,
            logicalRecipientPeerId: fromPeerId,
            status: 'subtree-complete',
            key: ROOM_PUBLICATION_CRYPTO
        });
    await acknowledge('b');
    const accepted = toAcceptedLayout(toOriginSnapshotAfterLeave(snapshot, 'c'), toPromotedLayout(C_AND_D_APART), 'a');
    fixture.groups.accept('room', accepted.snapshot);
    fixture.acceptOverlay(accepted.overlay);
    return {
        fixture,
        frame,
        readPendingAck: () => fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: frame.id.msgId }),
        acknowledge
    };
}

function readAcknowledgements(fixture: RtcOriginOverlayFixture): readonly ALDeliverySettlement[] {
    return fixture.settlements.filter((settlement) => settlement.kind === 'acknowledgement');
}

interface ListedTrackInput {
    /** `receiver`, `hop` and `subtree` ask that receipt; `none` asks none, and the track is repaired all the same (6c). */
    readonly ack: 'receiver' | 'hop' | 'subtree' | 'none';
    readonly audienceBySeq: ListedAudienceBySeq;
    /** The accepted layout's adjacency; absent, a layout of the origin's direct edges to `b` and `c` alone. */
    readonly nextHops?: SessionNextHops;
    /** How long a replaced layout stays in force; absent, the served default. */
    readonly replacedLayoutOverlapMs?: number;
    /** Room sessions the accepted layout does not place; absent, none. */
    readonly unplacedSessionIds?: readonly string[];
}

interface ListedTrackOrigin {
    readonly fixture: RtcOriginOverlayFixture;
    readonly snapshot: GroupSnapshot;
    /** The first copy the origin sent of each sequence. */
    readonly frames: readonly ALMessage[];
}

interface GapNackInput {
    readonly fromPeerId: string;
    readonly logicalRecipientPeerId: string;
    /** The sequence whose arrival revealed seq 2 missing: the NACK names it. */
    readonly revealing: ALMessage;
}

/** The origin `a` has sent seq 1..3 of one ordered at-least-once room track, each listed to its own audience. */
async function createListedTrackOrigin(input: ListedTrackInput): Promise<ListedTrackOrigin> {
    const nextHops = input.nextHops ?? { a: ['b', 'c'], b: ['a'], c: ['a'] };
    const snapshot = createOriginSnapshot([...new Set(['a', 'b', 'c', ...Object.keys(nextHops), ...input.unplacedSessionIds ?? []])], 4);
    const fixture = createRtcOriginOverlayFixture({
        snapshot,
        nextHopPeerIds: nextHops.a!,
        nextHopsBySessionId: nextHops,
        replacedLayoutOverlapMs: input.replacedLayoutOverlapMs
    });
    const frames: ALMessage[] = [];
    for (const seq of [1, 2, 3]) {
        const admitted = await fixture.manager.enqueueLegIfAbsent(createListedFrame(seq, input), 'hold');
        await vi.advanceTimersByTimeAsync(0);
        expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
        frames.push(readFirstCopy(fixture, admitted.message));
    }
    return { fixture, snapshot, frames };
}

/** The relay `r` holding `tree` accepted, with no layout replaced. */
function createRelayOn(origin: ListedTrackOrigin, tree: SessionNextHops): RtcRelayOverlayFixture {
    return createRtcRelayOverlayFixture({
        selfPeerId: 'r',
        snapshot: origin.snapshot,
        neighbourPeerIds: tree.r!,
        initialOverlay: createOriginOverlay(tree.r!, tree)
    });
}

/**
 * The origin accepts `tree`, which puts `b` below the relay `r`, and waits until its first receipt retry re-routes seq 3
 * through `r` (2.5 s on), so the relay holds the obligation its gap NACK rests on.
 */
async function acceptRelayedLayout(origin: ListedTrackOrigin, tree: SessionNextHops): Promise<void> {
    const accepted = toAcceptedLayout(origin.snapshot, toPromotedLayout(tree), 'a');
    origin.fixture.groups.accept('room', accepted.snapshot);
    origin.fixture.acceptOverlay(accepted.overlay);
    await vi.advanceTimersByTimeAsync(FIRST_RECEIPT_RETRY_MS);
    expect(readCopiesOf(origin.fixture.channels.r!.sent, origin.frames[2]!)).toHaveLength(1);
}

function createListedFrame(seq: number, input: ListedTrackInput): ALMessage {
    const frame = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: `listed-${seq}`, contextId: ORIGIN_ROOM.groupId },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { text: `listed ${seq}` },
        options: {
            ack: input.ack === 'none' ? 'none' : 'all-logical-recipients',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            traceId: `trace-listed-${seq}`,
            groupRef: ORIGIN_ROOM,
            recipientPeerIds: input.audienceBySeq[seq],
            ordering: { orderingKey: 'listed-track', seq }
        }
    });
    return input.ack === 'hop' || input.ack === 'subtree'
        ? { ...frame, qos: { ...frame.qos, ack: { algo: input.ack satisfies ALAckAlgo } } }
        : frame;
}

function readFirstCopy(fixture: RtcOriginOverlayFixture, message: ALMessage): ALMessage {
    const copy = Object.values(fixture.channels).flatMap((channel) => readCopiesOf(channel.sent, message))[0];
    if (copy === undefined) {
        throw new Error(`The origin sent no copy of ${message.id.msgId}`);
    }
    return copy;
}

function readCopiesOf(sent: readonly ALMessage[], message: ALMessage): readonly ALMessage[] {
    return sent.filter((copy) => copy.id.msgId === message.id.msgId);
}

/** The sequence of every frame sent on `channel` since `index`; a control carries none. */
function readSeqsSentSince(channel: CapturedChannel, index: number): readonly (number | undefined)[] {
    return channel.sent.slice(index).map((sent) => sent.ordering?.seq);
}

function readControlAdmissionOutcomes(fixture: RtcOriginOverlayFixture, controlMsgId: string): readonly string[] {
    return fixture.diagnostics.flatMap((event) => event.kind === 'control-admission' && event.msgId === controlMsgId ? [event.outcome] : []);
}

interface RefusalNackInput {
    readonly fromPeerId: string;
    readonly refused: ALMessage;
}

/** The terminal NACK by which `fromPeerId`, in its own word, refuses `refused` for good: it fences the sender. */
async function refuseAtOrigin(fixture: RtcOriginOverlayFixture, input: RefusalNackInput): Promise<void> {
    const { fromPeerId, refused } = input;
    await fixture.manager.acceptControlMessage(newALNackControlMessage(
        { v: 4, msgId: `refusal-from-${fromPeerId}`, senderId: fromPeerId, ts: Date.now(), traceId: refused.id.traceId },
        await signRoomNackPayload(toTestALNackPayload({
            msgId: refused.id.msgId,
            fromPeerId,
            toPeerId: 'a',
            reason: 'membership-fenced',
            observedAtEpochMs: Date.now()
        }))
    ));
    await vi.advanceTimersByTimeAsync(0);
}

/** A gap NACK `fromPeerId` sends the origin, naming `revealing` and asking seq 2: the origin must not trust it. */
async function acceptGapNack(fixture: RtcOriginOverlayFixture, input: GapNackInput): Promise<void> {
    const { fromPeerId, revealing } = input;
    await fixture.manager.acceptControlMessage(newALNackControlMessage(
        { v: 4, msgId: `gap-from-${fromPeerId}`, senderId: fromPeerId, ts: Date.now(), traceId: revealing.id.traceId },
        await signRoomNackPayload(toTestALNackPayload({
            msgId: revealing.id.msgId,
            fromPeerId,
            toPeerId: 'a',
            logicalRecipientPeerId: input.logicalRecipientPeerId,
            reason: 'gap',
            observedAtEpochMs: Date.now(),
            orderingKey: toALOrderingTrackKey(revealing),
            expectedSeq: 2,
            missingRanges: [{ from: 2, to: 2 }]
        }))
    ));
    await vi.advanceTimersByTimeAsync(100);
}
