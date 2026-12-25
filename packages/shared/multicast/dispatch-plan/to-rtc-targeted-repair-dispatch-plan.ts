import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALQosEffectivePolicy } from '../../al-contracts/al-policy.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundRepairTrackingPlan
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '../../alm/outbound/al-outbound-transport-message.ts';
import { toALOutboundAckTrackingPlan } from '../../alm/outbound/tracking/to-al-outbound-tracking-plans.ts';
import {
    toRtcRetryExpectedPeerIdsUpdate,
    toRtcTargetedRepairCopy
} from '../web-rtc-overlay-missing-recipient-repair.ts';
import { toRtcServedRecipientPeerIds, type RtcLayoutsInForce } from './to-rtc-served-recipient-peer-ids.ts';

export interface ToRtcTargetedRepairDispatchPlanInput {
    readonly msg: ALMessage;
    readonly peerId: string;
    readonly selfPeerId: string;
    readonly repair: ALOutboundRepairTrackingPlan;
    readonly effective: ALQosEffectivePolicy;
    /** The repaired message's own dispatch: the copy it addresses to the peer is the one resent. */
    readonly dispatch: ALOutboundDispatchPlan<ALOutboundTransportMessage>;
    /** The layouts the room authority routes the repaired copy over. */
    readonly layouts: RtcLayoutsInForce;
    /** The peers whose terminal NACK refused the message for good: the copy routes nothing through them. */
    readonly refusedPeerIds: readonly string[];
}

/**
 * A targeted repair's one copy to the peer that asked. The peer relays it onward as any first hop does, so the copy
 * serves the recipients of the peer's subtree, rooted away from this peer, over the same layouts that decide which of the
 * dispatch's other hops, none that refused the message, the copy leaves unvisited for the peer to carry it on to (D1118,
 * D1126).
 */
export function toRtcTargetedRepairDispatchPlan(
    input: ToRtcTargetedRepairDispatchPlanInput
): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
    const { msg, peerId, selfPeerId, effective, layouts, refusedPeerIds } = input;
    return {
        dropReasonCode: undefined,
        lane: 'volatile',
        msg,
        preparedMessages: [
            toRtcTargetedRepairCopy({ dispatch: input.dispatch, msg, peerId, selfPeerId, layouts, refusedPeerIds })
        ],
        servedRecipientPeerIds: toRtcServedRecipientPeerIds({ msg, selfPeerId, nextHopPeerIds: [peerId], layouts }),
        ackTracking: toALOutboundAckTrackingPlan(
            effective,
            [peerId],
            toRtcRetryExpectedPeerIdsUpdate(effective.ack.algo)
        ),
        repairTracking: input.repair
    };
}

/** A targeted repair the room authority refuses: it prepares no copy. */
export function toRtcTargetedRepairRefusalPlan(
    msg: ALMessage,
    kind: 'unauthorized' | 'pending'
): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
    const reason = kind === 'pending' ? 'not-yet-in-sync' : 'unauthorized';
    return { dropReason: reason, dropReasonCode: reason, lane: 'volatile', msg, preparedMessages: [] };
}
