import type { ALMessageHandlingPlan } from '../../../al-contracts/al-policy.ts';
import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import {
    computeALInboundDuplicateChanges,
    type ALInboundDuplicateChanges,
    type ComputeALInboundDuplicateChangesInput
} from '../admission/compute-al-inbound-duplicate-changes.ts';
import type { ALInboundMessageReadDto } from '../al-inbound-admission-store.ts';
import type { ALInboundEffectIntent } from '../al-inbound-effect-intent.ts';
import { isALInboundCopyFromFirstAdmissionPeer } from '../control/to-al-inbound-widened-hops-row.ts';
import { toALInboundRetriedForward } from './to-al-inbound-retried-forward.ts';

/**
 * A copy of a message this peer already admitted. A `hop` or `subtree` receipt waits for no hop a newer layout adds, so
 * such a hop is passed the message beside whatever answers the copy, and no row awaits it (D1439).
 */
export function computeALInboundCopyChanges(
    read: ALInboundMessageReadDto,
    input: ComputeALInboundDuplicateChangesInput
): ALInboundDuplicateChanges {
    const answer = computeALInboundDuplicateChanges(read, input);
    const { ack, dropReasonCode } = read.plan;
    const retainUntilMs = read.observations.storedMessage?.retainUntilMs;
    const addedPeerIds = read.retriedCopyNextHopPeerIds.filter((peerId) => peerId !== read.fromPeerId);
    const passesOn = dropReasonCode === 'duplicate' && ack.algo !== 'none' && !isALLogicalReceiptMode(ack.algo) &&
        addedPeerIds.length > 0 && isALInboundCopyFromFirstAdmissionPeer(read);
    if (!passesOn || retainUntilMs === undefined) {
        return answer;
    }
    // A bundle holds one retried forward of a copy, so the hops a waiting row still owes are named with the added ones.
    // The forward leaves out those the message already went to over the held layout: the parent's next repeat resends.
    const owedPeerIds = answer.effects.flatMap(toRetriedForwardPeerIds);
    return {
        mutations: answer.mutations,
        effects: [
            ...answer.effects.filter((effect) => toRetriedForwardPeerIds(effect).length === 0),
            toALInboundRetriedForward(read, [...new Set([...owedPeerIds, ...addedPeerIds])], retainUntilMs)
        ]
    };
}

function toRetriedForwardPeerIds({ payload }: ALInboundEffectIntent): readonly string[] {
    return payload.kind === 'forward-message' ? payload.retryPeerIds ?? [] : [];
}

/**
 * The next hops of `prePlan` that a parent's repeat of a message goes to. Under a `hop` or `subtree` receipt that is none
 * but those a newer layout added since the message went over the held one to `heldRouteServedPeerIds`: the parent repeats
 * such a message for this peer's own ACK alone.
 */
export function resolveALInboundRetriedCopyNextHopPeerIds(
    prePlan: Pick<ALMessageHandlingPlan, 'ack' | 'forwarding'>,
    heldRouteServedPeerIds: readonly string[] | undefined
): readonly string[] {
    const { ack, forwarding } = prePlan;
    if (ack.algo === 'none' || isALLogicalReceiptMode(ack.algo)) {
        return forwarding.nextHopPeerIds;
    }
    return heldRouteServedPeerIds === undefined
        ? []
        : forwarding.nextHopPeerIds.filter((peerId) => !heldRouteServedPeerIds.includes(peerId));
}
