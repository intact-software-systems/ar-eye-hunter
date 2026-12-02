import { computePublicationWorkloadLostFrameCount } from './compute-publication-workload-lost-frame-count.ts';
import type { PublicationWorkloadParameters } from './validate-publication-workload-parameters.ts';
import { computePublicationWorkloadExcludedCount } from './validate-publication-workload-topic.ts';

/** What one point of the family sends and expects, in whole messages. */
export interface PublicationWorkloadPlan {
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
     * frame, so it takes none of them away.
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
    /** The fewest of them that reach `minReceiveRatio`, again for one subscriber. */
    readonly minExpectedInboundMessages: number;
    /**
     * The fewest of one publisher's expected admissions that reach `minSendSuccessRatio`. A send is accepted when the
     * publisher's publication stage handed its value to a carrier, the stage's `admitted` counter; a send the harness
     * submitted is not yet one.
     */
    readonly minAcceptedSends: number;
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
    const { participantCount, publisherCount } = parameters;
    const roomCount = parameters.groups.length;
    const frameCount = computePublicationWorkloadFrameCount(parameters);
    const expectedAdmissions = frameCount;
    const expectedLostFrames = computePublicationWorkloadLostFrameCount(parameters, frameCount);
    const expectedInboundMessages = (expectedAdmissions - expectedLostFrames) * publisherCount;
    const { topic } = parameters;
    const subscriberCount = participantCount - publisherCount - computePublicationWorkloadExcludedCount(topic);
    const churningSubscriberCount = parameters.churn.kind === 'cycles' ? parameters.churn.churnersPerRoom : 0;
    const recipientCount = topic.kind === 'granted' ? subscriberCount : participantCount - 1;
    return {
        frameCount,
        configuredRateHz: 1_000 / parameters.publishIntervalMs,
        roomCount,
        agentCount: roomCount * participantCount,
        subscriberCount,
        stableSubscriberCount: subscriberCount - churningSubscriberCount,
        churningSubscriberCount,
        unsubscribedHolderCount: topic.kind === 'granted' ? topic.unsubscribedHolderCount : 0,
        nonHolderCount: topic.kind === 'granted' ? topic.nonHolderCount : 0,
        expectedAdmissions,
        expectedLostFrames,
        expectedInboundMessages,
        minExpectedInboundMessages: computePublicationWorkloadMinimumCount(
            expectedInboundMessages,
            parameters.minReceiveRatio
        ),
        minAcceptedSends: computePublicationWorkloadMinimumCount(expectedAdmissions, parameters.minSendSuccessRatio),
        logicalFanoutMessages: expectedInboundMessages * recipientCount * roomCount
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
