import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../../al-contracts/al-frozen-multicast-audience.ts';
import { isALSessionPlaced } from '../../al-contracts/owned-children/is-al-session-placed.ts';
import type { ALOutboundDispatchPlan } from '../../alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '../../alm/outbound/al-outbound-transport-message.ts';
import type { OverlayInfo } from '../../api/api-config.ts';
import type { OverlayMulticastDispatchPlan } from '../overlay-multicast-contracts.ts';
import { isRtcAdmissionStage, type RtcOutgoingPlanStage } from './rtc-outgoing-plan-stage.ts';
import { toRtcCarrierGapHeldDispatchPlan } from './to-rtc-planned-outbound-dispatch.ts';

export interface ResolveRtcUnplacedAudienceHoldInput {
    /** The origin's own frozen room send. */
    readonly msg: ALMessage;
    readonly plan: OverlayMulticastDispatchPlan;
    /** The hops of the plan whose channel is closed still. */
    readonly awaitedPeerIds: readonly string[];
    /** The accepted layout; its adjacency is absent when it carries none. */
    readonly overlay: Pick<OverlayInfo, 'nextHopsBySessionId'>;
    readonly stage: RtcOutgoingPlanStage;
}

/** An admission held in the carrier-gap hold, a dequeue that keeps waiting there, or a send the hold does not take. */
export type RtcUnplacedAudienceHold =
    | { readonly kind: 'held'; readonly plan: ALOutboundDispatchPlan<ALOutboundTransportMessage>; }
    | { readonly kind: 'waiting'; readonly reason: string; }
    | { readonly kind: 'not-held'; };

/**
 * The origin's persisted room send that the plan routes to no ready neighbour, over an accepted layout whose adjacency
 * leaves a frozen recipient unplaced (F1), waits in the carrier-gap hold: its admission is held, and each dequeue
 * re-plans it and keeps waiting until a plan routes it toward some recipient, through a layout that places one or a
 * lane toward a placed one turning ready. Not held: a layout without an adjacency sends to every neighbour, a volatile
 * send has no hold to wait in, and a re-plan or a hand-over ends as before.
 */
export function resolveRtcUnplacedAudienceHold(input: ResolveRtcUnplacedAudienceHoldInput): RtcUnplacedAudienceHold {
    if ((!isRtcAdmissionStage(input.stage) && input.stage !== 'dequeue') || !isRtcUnplacedAudienceHeld(input)) {
        return { kind: 'not-held' };
    }
    return input.stage === 'dequeue'
        ? { kind: 'waiting', reason: 'RTC accepted layout routes no ready neighbour toward a frozen recipient' }
        : { kind: 'held', plan: toRtcCarrierGapHeldDispatchPlan(input.msg, input.plan.handlingPlan.effective) };
}

function isRtcUnplacedAudienceHeld(input: ResolveRtcUnplacedAudienceHoldInput): boolean {
    const { dropReason, effective, forwarding } = input.plan.handlingPlan;
    // No dequeue plans a held `local-checkpoint` send again, so its copies wait for the hops it has.
    const isPlannedAgain = effective.durability.algo !== 'local-checkpoint';
    const { nextHopsBySessionId } = input.overlay;
    const recipientPeerIds = resolveALFrozenMulticastAudience(input.msg.targets)?.recipientPeerIds ?? [];
    return !dropReason && forwarding.persist &&
        forwarding.nextHopPeerIds.every((peerId) => isPlannedAgain && input.awaitedPeerIds.includes(peerId)) &&
        nextHopsBySessionId !== undefined &&
        recipientPeerIds.some((peerId) => !isALSessionPlaced(nextHopsBySessionId, peerId));
}
