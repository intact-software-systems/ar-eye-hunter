import type { ALOrderingTrackSnapshot } from '../../../al-contracts/al-runtime.ts';
import {
    computeALInboundReleasedOwnerExpiryMs,
    type ALInboundOwnerExpiryBasis
} from '../admission/al-inbound-delivery-mutations.ts';
import type {
    ALInboundAdmissionMutation,
    ALInboundDeliveryProgress,
    ALInboundMessageOwner
} from '../al-inbound-admission-store.ts';
import type { ALInboundResolvedDeliverySnapshot } from '../al-inbound-ordering-validation.ts';
import {
    toALInboundDeliveryOwnerMutation,
    toALInboundDeliveryProgressRetention
} from '../prepare-al-inbound-commit-bundle.ts';
import { isALSessionConversation } from './al-session-conversation.ts';
import { toALSessionDeliverableRestated } from './to-al-session-deliverable-restated.ts';

/** The claim of the row `effectId` on the session's copy at `trackKey` and `seq`, whose lease ends at `untilMs`. */
export interface ALSessionDeliveryLease {
    readonly trackKey: string;
    readonly seq: number;
    readonly effectId: string;
    readonly untilMs: number;
}

/** What the lease's write builds on, read in its own transaction. */
export interface ALSessionDeliveryLeaseStored {
    readonly slot: ALInboundResolvedDeliverySnapshot | undefined;
    readonly progress: ALInboundDeliveryProgress | undefined;
    readonly record: ALOrderingTrackSnapshot | undefined;
    /**
     * The copy's owner row on a durable store; `undefined` on a volatile one, whose owner row lasts its lifetime and
     * the receipt grace after it (`AL_RECEIPT_DEADLINE_GRACE_MS`, 30 s), past any lease of 10 s a claim made in it
     * holds.
     */
    readonly owner: ALInboundMessageOwner | undefined;
    readonly ownerExpiryBasis: ALInboundOwnerExpiryBasis;
    readonly orderingTrackTtlMs: number;
}

/**
 * What the lease's write does: nothing, where the claimed row no longer owns the copy's slot, which has ended or passed
 * to another row, so the copy must not be handed to the app; else the mutations that keep the copy.
 */
export type ALSessionDeliveryLeaseWrite =
    | Readonly<{ kind: 'gone'; }>
    | Readonly<{ kind: 'kept'; mutations: readonly ALInboundAdmissionMutation[]; }>;

/**
 * A claim that hands a session's copy to its app keeps the copy until the claim's lease ends, where the copy's slot
 * would end before it, and never later (ruled 2026-12-18: "Wait up to the claim (Recommended)"). The slot, owned by the
 * claimed row until then, the copy's envelope and owner row, the track's progress, and the record's statement of until
 * when the copy can be delivered all last as long; the claimed row is not written. Nothing, where the slot lasts as
 * long already; `gone`, where it has ended or another row owns it.
 */
export function computeALSessionDeliveryLeaseMutations(
    lease: ALSessionDeliveryLease,
    stored: ALSessionDeliveryLeaseStored
): ALSessionDeliveryLeaseWrite {
    const { slot, progress, record } = stored;
    if (slot?.delivery === undefined || slot.delivery.effectId !== lease.effectId) {
        return { kind: 'gone' };
    }
    if (slot.delivery.untilMs >= lease.untilMs || progress === undefined || !isALSessionConversation(record)) {
        return { kind: 'kept', mutations: [] };
    }
    const kept = toALInboundDeliveryOwnerMutation(slot, lease.effectId, lease.untilMs);
    const envelopeUntilMs = Math.max(slot.ownerRetainUntilMs, lease.untilMs);
    const { msgId, senderId } = slot.msg.id;
    const mutations = toALSessionDeliverableRestated([
        { kind: 'set-ordering', trackKey: lease.trackKey, snapshot: record },
        kept,
        {
            kind: 'set-inbound-message',
            value: { msgId, senderId, msg: slot.msg, retainUntilMs: envelopeUntilMs },
            expireAtTimestamp: envelopeUntilMs
        },
        ...(stored.owner === undefined ? [] : [{
            kind: 'set-msg-owner' as const,
            value: stored.owner,
            expireAtTimestamp: Math.max(
                lease.untilMs,
                computeALInboundReleasedOwnerExpiryMs(stored.ownerExpiryBasis, slot.msg, slot.plan.effective)
            )
        }]),
        toALInboundDeliveryProgressRetention({
            observed: { trackKey: lease.trackKey, value: progress },
            completedThrough: progress.completedThrough,
            nowMs: stored.ownerExpiryBasis.nowMs,
            orderingTrackTtlMs: stored.orderingTrackTtlMs,
            slots: [kept]
        })
    ]);
    return { kind: 'kept', mutations };
}
