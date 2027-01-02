import {
    validateALPublicationPolicy,
    type ALPublicationPolicy
} from '@shared/al-contracts/publication/al-publication-policy.ts';
import { isSameGroupRef, isSameGroupScope } from '@shared/api/api-type-utils.ts';
import {
    RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES,
    validateRallarGroupRef,
    type RallarValidationIssue
} from '@shared/api/rallar-validation.ts';

import {
    RALLAR_BLACK_BOX_ALM_DIAGNOSTICS,
    type RallarBlackBoxAlmDiagnostics
} from '../../../browser/diagnostic-recording/rallar-black-box-alm-diagnostics.ts';
import type { RallarBlackBoxDistributedGroupRef } from '../../../distributed-run.ts';
import { RALLAR_BLACK_BOX_TEST_COMPOSITE_LIMITS } from '../../../rallar-black-box-test-contracts.ts';
import { decodePositiveInteger } from '../../../runtime/decode-runtime-result-values.ts';

import { ALM_CONFORMANCE_CARRIERS, type AlmConformanceCarrier } from '../alm-conformance-carriers.ts';
import {
    validatePublicationWorkloadArrival,
    type PublicationWorkloadArrival
} from './arrival/validate-publication-workload-arrival.ts';
import {
    validatePublicationWorkloadClock,
    type PublicationWorkloadClock
} from './clock/validate-publication-workload-clock.ts';
import {
    computePublicationWorkloadFrameCount,
    computePublicationWorkloadMinimumCount
} from './compute-publication-workload-plan.ts';
import {
    computePublicationWorkloadOffer,
    validatePublicationWorkloadLateness,
    type PublicationWorkloadLateness,
    type PublicationWorkloadOffer
} from './lateness/validate-publication-workload-lateness.ts';
import { toPublicationWorkloadIssue } from './to-publication-workload-issue.ts';
import { computePublicationWorkloadMinimumPayloadBytes } from './to-publication-workload-payload.ts';
import {
    validatePublicationWorkloadTopology,
    type PublicationWorkloadTopology
} from './topology/validate-publication-workload-topology.ts';
import {
    validatePublicationWorkloadChurn,
    type PublicationWorkloadChurn
} from './validate-publication-workload-churn.ts';
import { validatePublicationWorkloadLoss, type PublicationWorkloadLoss } from './validate-publication-workload-loss.ts';
import {
    resolvePublicationWorkloadExcludedCount,
    validatePublicationWorkloadTopic,
    type PublicationWorkloadTopic
} from './validate-publication-workload-topic.ts';

/** One point of the publication workload family. The family has no default for any field. */
export interface PublicationWorkloadParameters {
    /**
     * The rooms of the point: each group holds the same point, and all of them run at once. They share the first
     * group's application and workspace, because a run signs every one of its agents into one.
     */
    readonly groups: readonly RallarBlackBoxDistributedGroupRef[];
    /** The agents of each room: its publishers, its subscribers and, on a granted topic, the members it excludes. */
    readonly participantCount: number;
    /**
     * The agents of each room that publish. Every other agent only subscribes, but for the members a granted topic
     * excludes, and at least one does.
     */
    readonly publisherCount: number;
    readonly carrier: AlmConformanceCarrier;
    readonly publishIntervalMs: number;
    readonly windowMs: number;
    readonly publication: ALPublicationPolicy;
    /** The UTF-8 bytes of the serialised payload at the widest sequence number. */
    readonly payloadBytes: number;
    readonly ttlMs: number;
    readonly minReceiveRatio: number;
    /**
     * The share of the frames the publisher's publication stage must hand to a carrier. A frame the stage refused,
     * displaced or let expire is no success, though its send command returned.
     */
    readonly minSendSuccessRatio: number;
    readonly readyTimeoutMs: number;
    readonly arrival: PublicationWorkloadArrival;
    readonly loss: PublicationWorkloadLoss;
    readonly churn: PublicationWorkloadChurn;
    readonly topic: PublicationWorkloadTopic;
    /**
     * What each subscriber's page records of ALM. A missing frame is proven overtaken from the pages' admissions, so with
     * `false` every overtaken frame fails the run.
     */
    readonly subscriberAlmDiagnostics: RallarBlackBoxAlmDiagnostics;
    readonly lateness: PublicationWorkloadLateness;
    readonly topology: PublicationWorkloadTopology;
    readonly clock: PublicationWorkloadClock;
}

const PUBLICATION_WORKLOAD_LIMITS = {
    minParticipantCount: 2,
    maxParticipantCount: 100,
    /** Every room's agents together: a point of several rooms is no larger than a point of one may be. */
    maxAgentCount: 100,
    /** The publisher's loop holds one send per frame, and a loop expands at most this many commands. */
    maxFrameCount: RALLAR_BLACK_BOX_TEST_COMPOSITE_LIMITS.maxExpandedCommands,
    maxPayloadBytes: RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES
} as const;

/**
 * A point with no whole frame count within the limit is sized against the one-frame template, the smallest any point
 * has, so its payload is reported only when no frame count could hold it.
 */
const SMALLEST_FRAME_COUNT = 1;

/**
 * A field contributes the first bound it breaks; each group, `publication`, `arrival`, `loss`, `churn`, `topic`, `lateness`,
 * `topology` and `clock` contribute every issue of their own validators. A bound stated against another field is checked
 * only when that other field holds its own bound.
 */
export function validatePublicationWorkloadParameters(
    parameters: PublicationWorkloadParameters
): readonly RallarValidationIssue[] {
    const publicationIssues = validateALPublicationPolicy(parameters.publication);
    const wholeFrameCount = resolveWholeFrameCount(parameters);
    const windowIssue = validateWindowMs(parameters, wholeFrameCount);
    const sendSuccessIssue = validateShare(parameters, 'minSendSuccessRatio', 'invalid-min-send-success-ratio');
    const frameCount = windowIssue === undefined ? wholeFrameCount : undefined;
    const participantIssue = validateParticipantCount(parameters.participantCount);
    const publisherIssue = validatePublisherCount(parameters);
    const nonPublisherCount = participantIssue === undefined && publisherIssue === undefined
        ? parameters.participantCount - parameters.publisherCount
        : undefined;
    return [
        ...validateGroups(parameters),
        participantIssue,
        publisherIssue,
        validateCarrier(parameters.carrier),
        validatePositiveMilliseconds(parameters, 'publishIntervalMs', 'invalid-publish-interval-ms'),
        windowIssue,
        ...publicationIssues,
        validatePayloadBytes(parameters, wholeFrameCount, publicationIssues),
        validatePositiveMilliseconds(parameters, 'ttlMs', 'invalid-ttl-ms'),
        validateShare(parameters, 'minReceiveRatio', 'invalid-min-receive-ratio'),
        sendSuccessIssue,
        validatePositiveMilliseconds(parameters, 'readyTimeoutMs', 'invalid-ready-timeout-ms'),
        ...validatePublicationWorkloadArrival(parameters.arrival),
        ...validatePublicationWorkloadLoss(parameters, {
            frameCount,
            minAcceptedSends: frameCount === undefined || sendSuccessIssue !== undefined
                ? undefined
                : computePublicationWorkloadMinimumCount(frameCount, parameters.minSendSuccessRatio)
        }),
        ...validatePublicationWorkloadChurn(parameters.churn, {
            subscriberCount: computeSubscriberCount(nonPublisherCount, parameters.topic),
            windowMs: decodePositiveInteger(parameters.windowMs),
            grantedTopic: parameters.topic.kind === 'granted'
        }),
        ...validatePublicationWorkloadTopic(parameters.topic, {
            nonPublisherCount,
            churnOf: parameters.churn.kind === 'cycles' ? parameters.churn.of : undefined
        }),
        validateSubscriberAlmDiagnostics(parameters),
        ...validatePublicationWorkloadLateness(parameters, {
            offer: resolveOffer(parameters, publicationIssues),
            retainNewest: hasNoIssueAt(publicationIssues, '$.publication.retainNewest')
                ? parameters.publication.retainNewest
                : undefined
        }),
        ...validatePublicationWorkloadTopology(parameters.topology, { churns: parameters.churn.kind === 'cycles' }),
        ...validatePublicationWorkloadClock(parameters.clock, { churns: parameters.churn.kind === 'cycles' })
    ].filter((issue) => issue !== undefined);
}

/**
 * One room's subscribers, where the room's counts and the topic's hold their own bounds and leave a subscriber: a room
 * with none breaks the topic's own bound, so no bound stated against its subscribers is checked.
 */
function computeSubscriberCount(
    nonPublisherCount: number | undefined,
    topic: PublicationWorkloadTopic
): number | undefined {
    const excludedCount = resolvePublicationWorkloadExcludedCount(topic);
    const subscriberCount = nonPublisherCount === undefined || excludedCount === undefined
        ? undefined
        : nonPublisherCount - excludedCount;
    return subscriberCount !== undefined && subscriberCount > 0 ? subscriberCount : undefined;
}

function validateGroups(parameters: PublicationWorkloadParameters): readonly RallarValidationIssue[] {
    const { groups, participantCount } = parameters;
    const { maxAgentCount } = PUBLICATION_WORKLOAD_LIMITS;
    if (groups.length === 0) {
        return [
            toPublicationWorkloadIssue(
                '$.groups',
                'invalid-groups',
                'Expected at least one group: a point has one room or more.'
            )
        ];
    }
    const agentCount = groups.length * participantCount;
    return [
        ...groups.flatMap((_group, index) => validateGroup(groups, index)),
        ...(validateParticipantCount(participantCount) === undefined && agentCount > maxAgentCount
            ? [toPublicationWorkloadIssue(
                '$.groups',
                'agent-count-above-limit',
                `Expected at most ${maxAgentCount} agents; ${groups.length} rooms of ${participantCount} are ${agentCount}.`
            )]
            : [])
    ];
}

/**
 * Every issue of the group's own reference, or else the first rule among the point's groups it breaks: it repeats no
 * earlier group, and it is in the first group's application and workspace. That scope depends on those two fields of
 * the first group alone, so it is checked where they are valid, whatever the first group's own group id is.
 */
function validateGroup(
    groups: readonly RallarBlackBoxDistributedGroupRef[],
    index: number
): readonly RallarValidationIssue[] {
    const path = `$.groups[${index}]`;
    const group = groups[index];
    const ownIssues = validateRallarGroupRef(group, path).issues;
    if (ownIssues.length > 0) {
        return ownIssues;
    }
    if (groups.slice(0, index).some((earlier) => isSameGroupRef(earlier, group))) {
        return [{
            path,
            code: 'duplicate-group',
            message: 'Expected a group that no earlier room of the point names.'
        }];
    }
    return !hasValidGroupScope(groups[0]) || isSameGroupScope(groups[0], group) ? [] : [{
        path,
        code: 'group-outside-first-scope',
        message: `Expected the first group's application ${groups[0].applicationId} and workspace ` +
            `${groups[0].workspaceId}: a run signs every agent into one.`
    }];
}

/** A reference whose application and workspace are valid: every issue it has, if any, is at its group id. */
function hasValidGroupScope(group: RallarBlackBoxDistributedGroupRef): boolean {
    return validateRallarGroupRef(group).issues.every((issue) => issue.path === '$.groupId');
}

function validateParticipantCount(participantCount: number): RallarValidationIssue | undefined {
    const { minParticipantCount, maxParticipantCount } = PUBLICATION_WORKLOAD_LIMITS;
    return Number.isInteger(participantCount) &&
            participantCount >= minParticipantCount &&
            participantCount <= maxParticipantCount
        ? undefined
        : toPublicationWorkloadIssue(
            '$.participantCount',
            'invalid-participant-count',
            `Expected an integer from ${minParticipantCount} to ${maxParticipantCount}: a room's publishers and subscribers.`
        );
}

/** The last agent of a room subscribes, so the publishers are one fewer than the agents at most. */
function validatePublisherCount(parameters: PublicationWorkloadParameters): RallarValidationIssue | undefined {
    const { participantCount, publisherCount } = parameters;
    if (decodePositiveInteger(publisherCount) === undefined) {
        return toPublicationWorkloadIssue(
            '$.publisherCount',
            'invalid-publisher-count',
            'Expected an integer of at least 1.'
        );
    }
    return validateParticipantCount(participantCount) === undefined && publisherCount >= participantCount
        ? toPublicationWorkloadIssue(
            '$.publisherCount',
            'publisher-count-leaves-no-subscriber',
            `Expected at most ${participantCount - 1}, so that one of the ${participantCount} agents subscribes.`
        )
        : undefined;
}

function validateCarrier(carrier: AlmConformanceCarrier): RallarValidationIssue | undefined {
    return ALM_CONFORMANCE_CARRIERS.includes(carrier)
        ? undefined
        : toPublicationWorkloadIssue(
            '$.carrier',
            'invalid-carrier',
            `Expected one of ${ALM_CONFORMANCE_CARRIERS.join(', ')}.`
        );
}

function validateSubscriberAlmDiagnostics(
    { subscriberAlmDiagnostics }: PublicationWorkloadParameters
): RallarValidationIssue | undefined {
    return RALLAR_BLACK_BOX_ALM_DIAGNOSTICS.includes(subscriberAlmDiagnostics)
        ? undefined
        : toPublicationWorkloadIssue(
            '$.subscriberAlmDiagnostics',
            'invalid-subscriber-alm-diagnostics',
            'Expected true, false or admissions.'
        );
}

/** The point's offer, where its interval and its cadence hold their own bounds. */
function resolveOffer(
    parameters: PublicationWorkloadParameters,
    publicationIssues: readonly RallarValidationIssue[]
): PublicationWorkloadOffer | undefined {
    return decodePositiveInteger(parameters.publishIntervalMs) !== undefined &&
            hasNoIssueAt(publicationIssues, '$.publication.cadenceMs')
        ? computePublicationWorkloadOffer(parameters)
        : undefined;
}

function validateWindowMs(
    parameters: PublicationWorkloadParameters,
    wholeFrameCount: number | undefined
): RallarValidationIssue | undefined {
    const { publishIntervalMs } = parameters;
    const { maxFrameCount } = PUBLICATION_WORKLOAD_LIMITS;
    const ownIssue = validatePositiveMilliseconds(parameters, 'windowMs', 'invalid-window-ms');
    if (ownIssue !== undefined) {
        return ownIssue;
    }
    if (decodePositiveInteger(publishIntervalMs) === undefined) {
        return undefined;
    }
    if (wholeFrameCount === undefined) {
        return toPublicationWorkloadIssue(
            '$.windowMs',
            'window-not-multiple-of-publish-interval',
            `Expected a multiple of the publish interval of ${publishIntervalMs} ms.`
        );
    }
    return wholeFrameCount > maxFrameCount
        ? toPublicationWorkloadIssue(
            '$.windowMs',
            'frame-count-above-limit',
            `Expected at most ${maxFrameCount} frames; the window holds ${wholeFrameCount}.`
        )
        : undefined;
}

function validatePayloadBytes(
    parameters: PublicationWorkloadParameters,
    wholeFrameCount: number | undefined,
    publicationIssues: readonly RallarValidationIssue[]
): RallarValidationIssue | undefined {
    const { payloadBytes } = parameters;
    if (!Number.isInteger(payloadBytes)) {
        return toPublicationWorkloadIssue('$.payloadBytes', 'invalid-payload-bytes', 'Expected an integer of bytes.');
    }
    const sizedFrameCount =
        wholeFrameCount !== undefined && wholeFrameCount <= PUBLICATION_WORKLOAD_LIMITS.maxFrameCount
            ? wholeFrameCount
            : SMALLEST_FRAME_COUNT;
    const minimumBytes = computePublicationWorkloadMinimumPayloadBytes(sizedFrameCount);
    return payloadBytes < minimumBytes
        ? toPublicationWorkloadIssue(
            '$.payloadBytes',
            'payload-bytes-below-template-minimum',
            `Expected at least ${minimumBytes} bytes, the payload with no filler at the widest sequence number.`
        )
        : validatePayloadBytesCeiling(parameters, publicationIssues);
}

function validatePayloadBytesCeiling(
    parameters: PublicationWorkloadParameters,
    publicationIssues: readonly RallarValidationIssue[]
): RallarValidationIssue | undefined {
    const { payloadBytes, publication } = parameters;
    if (payloadBytes > PUBLICATION_WORKLOAD_LIMITS.maxPayloadBytes) {
        return toPublicationWorkloadIssue(
            '$.payloadBytes',
            'payload-bytes-above-message-limit',
            `Expected at most the message payload limit of ${PUBLICATION_WORKLOAD_LIMITS.maxPayloadBytes} bytes.`
        );
    }
    return hasNoIssueAt(publicationIssues, '$.publication.drain.bytes') && payloadBytes > publication.drain.bytes
        ? toPublicationWorkloadIssue(
            '$.payloadBytes',
            'payload-bytes-above-drain-bytes',
            `Expected at most the publication drain budget of ${publication.drain.bytes} bytes.`
        )
        : undefined;
}

function validatePositiveMilliseconds(
    parameters: PublicationWorkloadParameters,
    field: 'publishIntervalMs' | 'windowMs' | 'ttlMs' | 'readyTimeoutMs',
    code: string
): RallarValidationIssue | undefined {
    return decodePositiveInteger(parameters[field]) === undefined
        ? toPublicationWorkloadIssue(`$.${field}`, code, 'Expected a positive integer of milliseconds.')
        : undefined;
}

function validateShare(
    parameters: PublicationWorkloadParameters,
    field: 'minReceiveRatio' | 'minSendSuccessRatio',
    code: string
): RallarValidationIssue | undefined {
    const share = parameters[field];
    return share > 0 && share <= 1
        ? undefined
        : toPublicationWorkloadIssue(`$.${field}`, code, 'Expected a share above 0 and at most 1.');
}

/** Whole frames of a positive whole interval: the window is then that many intervals, so it holds its own bound too. */
function resolveWholeFrameCount(parameters: PublicationWorkloadParameters): number | undefined {
    return decodePositiveInteger(parameters.publishIntervalMs) === undefined
        ? undefined
        : decodePositiveInteger(computePublicationWorkloadFrameCount(parameters));
}

function hasNoIssueAt(issues: readonly RallarValidationIssue[], path: string): boolean {
    return issues.every((issue) => issue.path !== path);
}
