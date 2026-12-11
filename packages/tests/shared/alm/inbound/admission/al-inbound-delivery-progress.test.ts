import { describe, expect, it } from 'vitest';

import { newALMulticastMessage } from '@shared/al-contracts/al-contract.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import type { ALOrderingObservation } from '@shared/al-contracts/al-runtime.ts';
import { computeALInboundDeliveryCompletionMutations } from '@shared/alm/inbound/admission/al-inbound-delivery-progress.ts';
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
        gapReport: null,
        ownerRetainUntilMs: 1_000
    };
}

function computeAgainstStored(slot: ALInboundResolvedDeliverySnapshot, storedSlot = slot) {
    return computeALInboundDeliveryCompletionMutations(
        { trackKey: TRACK_KEY, seq: 3, observedSlot: slot, observedProgress: PROGRESS, undeliveredOwner: null },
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
