import { readALTargetGroupRef, type ALMessage } from '../../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../../al-contracts/al-frozen-multicast-audience.ts';
import type { ALOutboundDispatchPlan } from '../../alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '../../alm/outbound/al-outbound-transport-message.ts';
import type { OverlayInfo } from '../../api/api-config.ts';
import { Either } from '../../resilience/Either.ts';
import type { OverlayMulticastDispatchPlan } from '../overlay-multicast-contracts.ts';
import type { RtcOutgoingPlanStage } from './rtc-outgoing-plan-stage.ts';
import { toRtcCarrierGapHeldDispatchPlan } from './to-rtc-planned-outbound-dispatch.ts';

export interface ToRtcUnplacedAudienceHoldInput {
    readonly msg: ALMessage;
    readonly plan: OverlayMulticastDispatchPlan;
    /** The accepted layout; its adjacency is absent when it carries none. */
    readonly overlay: Pick<OverlayInfo, 'nextHopsBySessionId'>;
    readonly selfPeerId: string;
    readonly stage: RtcOutgoingPlanStage;
}

/**
 * The origin's persisted room send the accepted layout routes to no neighbour, since its adjacency places none of the
 * frozen recipients a copy could reach (F1), waits in the carrier-gap hold until a layout does: its admission is the
 * held plan, its dequeue the reason it still waits. Undefined when the send is not held: a layout without an adjacency
 * sends to every neighbour, a volatile send has no hold to wait in, and a re-plan or a hand-over ends as before.
 */
export function toRtcUnplacedAudienceHold(
    input: ToRtcUnplacedAudienceHoldInput
): Either<string, ALOutboundDispatchPlan<ALOutboundTransportMessage>> | undefined {
    if ((input.stage !== 'admission' && input.stage !== 'dequeue') || !isRtcUnplacedAudienceHeld(input)) {
        return undefined;
    }
    return input.stage === 'dequeue'
        ? Either.ofLeft('RTC accepted layout places none of the frozen recipients')
        : Either.ofRight(toRtcCarrierGapHeldDispatchPlan(input.msg, input.plan.handlingPlan.effective));
}

function isRtcUnplacedAudienceHeld(input: ToRtcUnplacedAudienceHoldInput): boolean {
    const { msg, plan: { handlingPlan }, selfPeerId } = input;
    const { nextHopsBySessionId } = input.overlay;
    const recipientPeerIds = resolveALFrozenMulticastAudience(msg.targets)?.recipientPeerIds ?? [];
    return msg.id.senderId === selfPeerId && readALTargetGroupRef(msg) !== undefined &&
        !handlingPlan.dropReason && handlingPlan.forwarding.persist &&
        handlingPlan.forwarding.nextHopPeerIds.length === 0 && nextHopsBySessionId !== undefined &&
        recipientPeerIds.some((peerId) => peerId !== selfPeerId && !Object.hasOwn(nextHopsBySessionId, peerId));
}
