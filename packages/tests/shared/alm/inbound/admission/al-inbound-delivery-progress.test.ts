import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import type { ALOrderingObservation } from '@shared/al-contracts/al-runtime.ts';
import {
    computeALInboundDeliveryCompletionMutations,
    isALInboundDeliveryOwedBelow,
    toALInboundBufferedPriorSeqs,
    type ALInboundBufferedCopy
} from '@shared/alm/inbound/admission/al-inbound-delivery-progress.ts';
import type { ALOrderingObserver } from '@shared/alm/inbound/admission/resolve-al-ordering-observer-role.ts';
import type { ALInboundDeliveryProgress } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundResolvedDeliverySnapshot } from '@shared/alm/inbound/al-inbound-ordering-validation.ts';

const TRACK_KEY = 'chat:sender:0';
const PROGRESS: ALInboundDeliveryProgress = { completedThrough: 0, expireAtTimestamp: 1_000 };

/** The slot of copy 3, recorded with `status` by its admission, whose completion reaches `completesThrough`. */
function toSlot(status: ALOrderingObservation['status'], completesThrough: number): ALInboundResolvedDeliverySnapshot {
    const msg = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'sender',
        route: { topicId: 'chat', contextId: 'room', resourceId: 'copy-3' },
        groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
        typeId: 'chat.v1',
        resource: {},
        options: { orderingKey: 'chat', seq: 3 }
    });
    const planned = planALMessageHandling(msg, { nowMs: msg.id.ts, selfPeerId: 'self', fromPeerId: 'sender' });
    return {
        trackKey: TRACK_KEY,
        seq: 3,
        msg,
        plan: { ...planned, orderingRuntime: { ...planned.orderingRuntime, status, trackKey: TRACK_KEY, seq: 3 } },
        carrier: 'rtc',
        copyCarriers: [{ carrier: 'rtc', ackToPeerId: 'sender' }],
        completesThrough,
        ownerRetainUntilMs: 1_000
    };
}

function computeAgainstStored(
    slot: ALInboundResolvedDeliverySnapshot,
    storedSlot = slot,
    readyThrough: number | undefined = undefined
) {
    return computeALInboundDeliveryCompletionMutations(
        {
            trackKey: TRACK_KEY,
            seq: 3,
            observedSlot: slot,
            observedProgress: PROGRESS,
            undeliveredOwner: null,
            readyThrough
        },
        storedSlot,
        PROGRESS
    );
}

const ENTERED = toSlot('entered', 3);

/** Every slot fact but its recorded copies, each changed the way another writer of the slot could change it. */
const OTHER_SLOT_CHANGES: readonly { readonly fact: string; readonly stored: ALInboundResolvedDeliverySnapshot; }[] = [
    { fact: 'trackKey', stored: { ...ENTERED, trackKey: 'chat:sender:1' } },
    { fact: 'seq', stored: { ...ENTERED, seq: 4 } },
    { fact: 'msg', stored: { ...ENTERED, msg: { ...ENTERED.msg, id: { ...ENTERED.msg.id, msgId: 'other-copy-3' } } } },
    { fact: 'plan', stored: { ...ENTERED, plan: { ...ENTERED.plan, localDelivery: { ...ENTERED.plan.localDelivery, deferred: true } } } },
    { fact: 'carrier', stored: { ...ENTERED, carrier: 'ws' } },
    { fact: 'completesThrough', stored: { ...ENTERED, completesThrough: 4 } },
    { fact: 'delivery', stored: { ...ENTERED, delivery: { effectId: 'release-effect' } } },
    { fact: 'ownerRetainUntilMs', stored: { ...ENTERED, ownerRetainUntilMs: 2_000 } }
];

describe('computeALInboundDeliveryCompletionMutations', () => {
    // The write places the completion from the facts it guards, so no caller's position is written unchecked.
    it('refuses a completion it cannot place', () => {
        expect(computeAgainstStored(toSlot('in-order', 3)).left).toBe('conflict');
    });

    // Readiness decides what the slot cannot record, such as the WS server stepping over a sequence with no stored slot.
    it('places a completion at the progress its readiness found it ready at, though its slot waits above it', () => {
        const waiting = toSlot('in-order', 3);

        expect(computeAgainstStored(waiting, waiting, PROGRESS.completedThrough).right).toContainEqual({
            kind: 'set-delivery-progress',
            trackKey: TRACK_KEY,
            value: { completedThrough: 3, expireAtTimestamp: PROGRESS.expireAtTimestamp }
        });
    });

    it('refuses a completion whose readiness found it ready at another progress', () => {
        const waiting = toSlot('in-order', 3);

        expect(computeAgainstStored(waiting, waiting, PROGRESS.completedThrough + 1).left).toBe('conflict');
    });

    // An entered copy whose slot reaches past the expired copies a bounded hold passed completes them too.
    it('writes the slot\'s reach past the copies a bounded hold passed', () => {
        expect(computeAgainstStored(toSlot('entered', 4)).right).toEqual([
            { kind: 'set-delivery-progress', trackKey: TRACK_KEY, value: { completedThrough: 4, expireAtTimestamp: 1_000 } },
            { kind: 'delete-buffered', trackKey: TRACK_KEY, seq: 3 }
        ]);
    });

    // A held copy that arrives after the release only records its carrier and peer on the slot, and is answered at its
    // next retry; the completion that deletes the slot is not undone by it ("Narrow the guard", ruled 2026-12-08).
    it('completes a slot whose recorded copy carriers grew since the read', () => {
        const recorded = { ...ENTERED, copyCarriers: [...ENTERED.copyCarriers, { carrier: 'ws' as const, ackToPeerId: 'sender' }] };

        expect(computeAgainstStored(ENTERED, recorded).right).toEqual(computeAgainstStored(ENTERED).right);
    });

    it.each(OTHER_SLOT_CHANGES)('refuses a completion whose stored slot changed its $fact since the read', ({ stored }) => {
        expect(computeAgainstStored(ENTERED, stored).left).toBe('conflict');
    });

    it('refuses a completion whose stored slot changed its recorded copies and another fact', () => {
        const stored = { ...ENTERED, completesThrough: 4, copyCarriers: [...ENTERED.copyCarriers, { carrier: 'ws' as const, ackToPeerId: 'sender' }] };

        expect(computeAgainstStored(ENTERED, stored).left).toBe('conflict');
    });
});

describe('toALInboundBufferedPriorSeqs', () => {
    it('offers a held copy rewritten past a deleted slot at its record\'s prior and at the prior the rewrite set', () => {
        const rewritten = toBufferedCopy(7, { priorSeq: 5 }, { status: 'omitted', priorSeq: 3 });

        expect(readPriorSeqs([rewritten])).toEqual({ 7: [5, 3] });
    });

    it('offers a copy held for a gap that ended at its record\'s prior at that prior once', () => {
        const held = toBufferedCopy(5, { priorSeq: 3 }, { status: 'gap', priorSeq: 3, lastContiguousSeq: 1 });

        expect(readPriorSeqs([held])).toEqual({ 5: [3] });
    });

    it('offers a copy whose gap ended at no prior above its position at its record\'s prior alone', () => {
        const held = toBufferedCopy(5, { priorSeq: 3 }, { status: 'gap', priorSeq: 1, lastContiguousSeq: 1 });

        expect(readPriorSeqs([held])).toEqual({ 5: [3] });
    });

    it('leaves out a copy with no record and an observation that names no prior', () => {
        expect(readPriorSeqs([toBufferedCopy(5, {}, { status: 'gap' })])).toEqual({});
    });

    it('offers a copy with no record at the prior its rewrite set', () => {
        expect(readPriorSeqs([toBufferedCopy(5, {}, { status: 'omitted', priorSeq: 2 })])).toEqual({ 5: [2] });
    });

    it('reads a WS-leg copy\'s carrier prior at the WS server, no lower than the track\'s position', () => {
        const rewritten = toBufferedCopy(7, { carrierPriorSeq: 5 }, { status: 'omitted', priorSeq: 3 });

        expect(readPriorSeqs([rewritten], { observer: 'every-track', lastContiguousSeq: 6 })).toEqual({ 7: [6, 3] });
    });

    it('offers a copy rewritten past a chain of deleted slots at each deleted sequence the rewrite walked past', () => {
        const rewritten = toBufferedCopy(6, { priorSeq: 5 }, { status: 'omitted', priorSeq: 2 });

        expect(readPriorSeqs([rewritten], { vanishedSeqs: [3, 5] })).toEqual({ 6: [5, 2, 3] });
    });

    it('offers a rewritten copy at no sequence a stored copy holds, and at none outside the span it waited past', () => {
        const stored = toBufferedCopy(4, { priorSeq: 3 }, { status: 'gap', priorSeq: 3, lastContiguousSeq: 1 });
        const rewritten = toBufferedCopy(8, { priorSeq: 6 }, { status: 'omitted', priorSeq: 3 });

        expect(readPriorSeqs([stored, rewritten], { vanishedSeqs: [2, 3, 6, 9] })).toEqual({ 4: [3], 8: [6, 3] });
    });

    it('offers a copy whose observation waits on no prior at no sequence whose slot is gone', () => {
        const held = toBufferedCopy(5, { priorSeq: 3 }, { status: 'gap', priorSeq: 1, lastContiguousSeq: 1 });

        expect(readPriorSeqs([held], { vanishedSeqs: [4] })).toEqual({ 5: [3] });
    });
});

describe('isALInboundDeliveryOwedBelow', () => {
    const RELEASED = { delivery: { effectId: 'release-effect' } };
    const POSITION = { seq: 8, completedThrough: 3 };

    it.each([
        { name: 'a released slot between the progress and the delivery', slot: { seq: 5, ...RELEASED }, owed: true },
        { name: 'a released slot just above the progress', slot: { seq: 4, ...RELEASED }, owed: true },
        { name: 'a held slot between them, which the position passed', slot: { seq: 5 }, owed: false },
        { name: 'a released slot the progress already reached', slot: { seq: 3, ...RELEASED }, owed: false },
        { name: 'the delivery\'s own slot', slot: { seq: 8, ...RELEASED }, owed: false },
        { name: 'a released slot above the delivery', slot: { seq: 9, ...RELEASED }, owed: false }
    ])('reads $name as owed: $owed', ({ slot, owed }) => {
        expect(isALInboundDeliveryOwedBelow(slot, POSITION)).toBe(owed);
    });
});

/** A buffered copy of `seq` whose record names `priorSeq` for this receiver, or states a WS-leg carrier prior. */
function toBufferedCopy(
    seq: number,
    record: Readonly<{ priorSeq?: number; carrierPriorSeq?: number; }>,
    observation: Pick<ALOrderingObservation, 'status' | 'priorSeq' | 'lastContiguousSeq'>
): ALInboundBufferedCopy {
    const ordering: NonNullable<ALMessage['ordering']> = {
        orderingKey: 'chat',
        seq,
        ...(record.priorSeq === undefined ? {} : { priorSeqByRecipient: { self: record.priorSeq } }),
        ...(record.carrierPriorSeq === undefined
            ? {}
            : { priorSeqByRecipient: {}, originPriorSeqByRecipient: {}, carrierPriorSeq: record.carrierPriorSeq })
    };
    return {
        seq,
        msg: { ...toSlot('gap', seq).msg, ordering },
        plan: { orderingRuntime: { ...observation, trackKey: TRACK_KEY, seq, missingRanges: [], releasableSeqs: [] } }
    };
}

/** The owner's answer for `buffered` on a track that also lists `vanishedSeqs`, buffered sequences whose slot is gone. */
function readPriorSeqs(
    buffered: readonly ALInboundBufferedCopy[],
    track: Readonly<{ observer?: ALOrderingObserver; lastContiguousSeq?: number; vanishedSeqs?: readonly number[]; }> = {}
) {
    return toALInboundBufferedPriorSeqs({
        buffered,
        bufferedSeqs: [...buffered.map((copy) => copy.seq), ...(track.vanishedSeqs ?? [])].sort((a, b) => a - b),
        selfPeerId: 'self',
        observer: track.observer ?? 'addressed',
        lastContiguousSeq: track.lastContiguousSeq ?? 1
    });
}
