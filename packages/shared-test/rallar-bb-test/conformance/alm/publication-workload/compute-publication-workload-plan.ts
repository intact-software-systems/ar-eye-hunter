import { computePublicationWorkloadLostFrameCount } from './compute-publication-workload-lost-frame-count.ts';
import {
    computePublicationWorkloadOffer,
    type PublicationWorkloadOffer
} from './lateness/validate-publication-workload-lateness.ts';
import type { PublicationWorkloadParameters } from './validate-publication-workload-parameters.ts';
import { computePublicationWorkloadExcludedCount } from './validate-publication-workload-topic.ts';

/** What one point of the family sends and expects, in whole messages. */
export interface PublicationWorkloadPlan {
    /**
     * Below the cadence every frame finds an opportunity of its own; at or above it the stage hands on the newest value
     * at each opportunity, so it admits fewer frames than it is offered and the plan gates nothing that depends on how
     * many.
     */
    readonly offer: PublicationWorkloadOffer;
    /** The frames one publisher sends. */
    readonly frameCount: number;
    /** One publisher's rate. Derived from the integer interval, so it is not rounded. */
    readonly configuredRateHz: number;
    readonly roomCount: number;
    /** The agents of every room together. */
    readonly agentCount: number;
    /**
     * The agents of one room that only subscribe, the stable and the churning together. On a granted topic they hold
     * `subscribe` and subscribe; the members the topic excludes are not among them.
     */
    readonly subscriberCount: number;
    /** One room's subscribers that stay through the window. */
    readonly stableSubscriberCount: number;
    /** One room's subscribers that leave and rejoin in it; 0 for a point with no churn. */
    readonly churningSubscriberCount: number;
    /** One room's members that hold `subscribe` on a granted topic and never subscribe; 0 on the room topic. */
    readonly unsubscribedHolderCount: number;
    /** One room's members that hold no grant on a granted topic; 0 on the room topic. */
    readonly nonHolderCount: number;
    /**
     * The frames one publisher's publication stage is expected to hand to a carrier. A loss acts later, on the written
     * frame, so it takes none of them away. Below the cadence it is `frameCount`. At or above it, it is the grid's count,
     * `ceil((frameCount - 1) x publishIntervalMs / cadenceMs) + 1`: the opportunities a stage whose boundaries sat on
     * the cadence's grid from the first send would run for sends exactly one interval apart. A run's count is neither
     * bounded by it nor under it: the lateness of its boundaries lowers what it admits, and its sends' own durations,
     * which lengthen the loop, raise it. Nothing is gated on it.
     */
    readonly expectedAdmissions: number;
    /**
     * One publisher's admissions the plan expects no subscriber to get: over `ws` the frames the point's seeded loss
     * drops, derived from its seed and never read from a run; 0 with no loss and on the RTC carriers, where the
     * publisher's page submits a refused frame to that next hop again.
     */
    readonly expectedLostFrames: number;
    /**
     * What one subscriber is to receive, in the words of the artifact analysis's `ReceiverDeliverySpec`: the expected
     * admissions of every publisher of its room together, less the frames each one loses.
     */
    readonly expectedInboundMessages: number;
    /**
     * The fewest of them that reach `minReceiveRatio`, again for one subscriber. At or above the cadence it is 1: what
     * a subscriber is owed is what the stages admitted, which only the run measures.
     */
    readonly minExpectedInboundMessages: number;
    /**
     * The most one subscriber may receive: below the cadence `expectedInboundMessages`, at or above it every frame the
     * room's publishers offered, `frameCount x publisherCount`.
     */
    readonly maxInboundMessages: number;
    /**
     * The fewest of one publisher's expected admissions that reach `minSendSuccessRatio`. A send is accepted when the
     * publisher's publication stage handed its value to a carrier, the stage's `admitted` counter; a send the harness
     * submitted is not yet one. At or above the cadence it is 1, since the admissions there depend on lateness.
     */
    readonly minAcceptedSends: number;
    /**
     * The fewest of one publisher's frames its stage must have staged to reach `minSendSuccessRatio`: the stage's
     * `staged` counter. A frame the stage refused is not staged.
     */
    readonly minStagedSends: number;
    /**
     * Every publisher's expected admissions less its expected lost frames, over all rooms: on the room topic to every
     * other member of its room, publishers included; on a granted topic to the room's subscribers alone.
     */
    readonly logicalFanoutMessages: number;
}

/** One frame per send: a whole number only when the window is a multiple of the interval. */
export function computePublicationWorkloadFrameCount(
    parameters: Pick<PublicationWorkloadParameters, 'windowMs' | 'publishIntervalMs'>
): number {
    return parameters.windowMs / parameters.publishIntervalMs;
}

/** Defined for a point `validatePublicationWorkloadParameters` passes. */
export function computePublicationWorkloadPlan(parameters: PublicationWorkloadParameters): PublicationWorkloadPlan {
    const { participantCount, publisherCount, topic } = parameters;
    const roomCount = parameters.groups.length;
    const frameCount = computePublicationWorkloadFrameCount(parameters);
    const offer = computePublicationWorkloadOffer(parameters);
    const delivery = computeDelivery(parameters, frameCount, offer);
    const subscriberCount = participantCount - publisherCount - computePublicationWorkloadExcludedCount(topic);
    const churningSubscriberCount = parameters.churn.kind === 'cycles' ? parameters.churn.churnersPerRoom : 0;
    const recipientCount = topic.kind === 'granted' ? subscriberCount : participantCount - 1;
    return {
        offer,
        frameCount,
        configuredRateHz: 1_000 / parameters.publishIntervalMs,
        roomCount,
        agentCount: roomCount * participantCount,
        subscriberCount,
        stableSubscriberCount: subscriberCount - churningSubscriberCount,
        churningSubscriberCount,
        unsubscribedHolderCount: topic.kind === 'granted' ? topic.unsubscribedHolderCount : 0,
        nonHolderCount: topic.kind === 'granted' ? topic.nonHolderCount : 0,
        ...delivery,
        minStagedSends: computePublicationWorkloadMinimumCount(frameCount, parameters.minSendSuccessRatio),
        logicalFanoutMessages: delivery.expectedInboundMessages * recipientCount * roomCount
    };
}

type PublicationWorkloadDelivery = Pick<
    PublicationWorkloadPlan,
    | 'expectedAdmissions'
    | 'expectedLostFrames'
    | 'expectedInboundMessages'
    | 'minExpectedInboundMessages'
    | 'maxInboundMessages'
    | 'minAcceptedSends'
>;

/** What one publisher's stage hands on and one subscriber receives, by how the point's sends meet its cadence. */
function computeDelivery(
    parameters: PublicationWorkloadParameters,
    frameCount: number,
    offer: PublicationWorkloadOffer
): PublicationWorkloadDelivery {
    const { publisherCount, publishIntervalMs, publication } = parameters;
    const expectedAdmissions = offer === 'below-cadence'
        ? frameCount
        : Math.ceil((frameCount - 1) * publishIntervalMs / publication.cadenceMs) + 1;
    const expectedLostFrames = computePublicationWorkloadLostFrameCount(parameters, frameCount);
    const expectedInboundMessages = (expectedAdmissions - expectedLostFrames) * publisherCount;
    if (offer === 'at-or-above-cadence') {
        return {
            expectedAdmissions,
            expectedLostFrames,
            expectedInboundMessages,
            minExpectedInboundMessages: 1,
            maxInboundMessages: frameCount * publisherCount,
            minAcceptedSends: 1
        };
    }
    return {
        expectedAdmissions,
        expectedLostFrames,
        expectedInboundMessages,
        minExpectedInboundMessages: computePublicationWorkloadMinimumCount(
            expectedInboundMessages,
            parameters.minReceiveRatio
        ),
        maxInboundMessages: expectedInboundMessages,
        minAcceptedSends: computePublicationWorkloadMinimumCount(expectedAdmissions, parameters.minSendSuccessRatio)
    };
}

/**
 * The smallest whole count whose share of `expected` reaches the ratio, and none of none. The count is tested as a share
 * because the product alone can land under the whole number it stands for: 100 x 0.57 is 56.99999999999999.
 */
export function computePublicationWorkloadMinimumCount(expected: number, ratio: number): number {
    if (expected === 0) {
        return 0;
    }
    const floor = Math.floor(expected * ratio);
    return floor / expected >= ratio ? floor : floor + 1;
}
