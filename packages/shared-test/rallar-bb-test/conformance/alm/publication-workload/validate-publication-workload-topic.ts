import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';

import { toPublicationWorkloadIssue } from './to-publication-workload-issue.ts';
import type { PublicationWorkloadChurnOf } from './validate-publication-workload-churn.ts';

/**
 * The family's granted topic. A server grants a topic over WS only if it declared the topic when it started, so the
 * local full-stack API server and the API-v1 black-box runner declare this one.
 */
export const PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID = 'room.publication-workload.granted';

/** The room's members topic, which every member of the room hears. */
const PUBLICATION_WORKLOAD_ROOM_TOPIC_ID = 'room.publication-workload';

/**
 * The topic a point publishes on, stated outright: the room's members topic, which every member hears, or the
 * family's granted topic, which a member hears only while it holds `subscribe` and has subscribed.
 */
export type PublicationWorkloadTopic = PublicationWorkloadRoomTopic | PublicationWorkloadGrantedTopic;

export interface PublicationWorkloadRoomTopic {
    readonly kind: 'room';
}

/**
 * Each room's publishers hold `publish` and its subscribers hold `subscribe` and subscribe. Of the room's other
 * members, `unsubscribedHolderCount` hold `subscribe` and never subscribe, and `nonHolderCount` hold no grant: neither
 * kind is to deliver a frame to its application.
 */
export interface PublicationWorkloadGrantedTopic {
    readonly kind: 'granted';
    readonly unsubscribedHolderCount: number;
    readonly nonHolderCount: number;
}

/** The counts a topic is checked against, each only where the fields it comes from hold their own bounds. */
export interface PublicationWorkloadTopicBounds {
    /** One room's agents less its publishers. */
    readonly nonPublisherCount: number | undefined;
    /** What the point's churn churns; `undefined` for a point with no churn. */
    readonly churnOf: PublicationWorkloadChurnOf | undefined;
}

type PublicationWorkloadTopicCountField = Exclude<keyof PublicationWorkloadGrantedTopic, 'kind'>;

const TOPIC_COUNT_FIELDS: readonly PublicationWorkloadTopicCountField[] = ['unsubscribedHolderCount', 'nonHolderCount'];

const PUBLICATION_WORKLOAD_TOPIC_KINDS: readonly string[] = ['room', 'granted'];

const TOPIC_COUNT_ISSUES: Readonly<
    Record<PublicationWorkloadTopicCountField, Pick<RallarValidationIssue, 'code' | 'message'>>
> = {
    unsubscribedHolderCount: {
        code: 'invalid-unsubscribed-holder-count',
        message: 'Expected an integer of at least 0.'
    },
    nonHolderCount: { code: 'invalid-non-holder-count', message: 'Expected an integer of at least 0.' }
};

/**
 * Every issue of the topic: each count's own, then the rules against the room and the churn. A room keeps one member
 * that subscribes, so the family's delivery gates hold someone; and a granted topic refuses membership churn, since a
 * churner's election ends with the connection it leaves and its rejoin would need an election of its own. Churn of
 * the election itself is subscription churn.
 */
export function validatePublicationWorkloadTopic(
    topic: PublicationWorkloadTopic,
    bounds: PublicationWorkloadTopicBounds
): readonly RallarValidationIssue[] {
    if (!PUBLICATION_WORKLOAD_TOPIC_KINDS.includes(topic.kind)) {
        return [toPublicationWorkloadIssue(
            '$.topic',
            'invalid-topic',
            `Expected a topic of kind ${PUBLICATION_WORKLOAD_TOPIC_KINDS.join(' or ')}.`
        )];
    }
    if (topic.kind === 'room') {
        return [];
    }
    const countIssues = TOPIC_COUNT_FIELDS.map((field) => validateCount(topic, field))
        .filter((issue) => issue !== undefined);
    return [
        ...countIssues,
        ...(countIssues.length === 0 ? validateTopicLeavesSubscriber(topic, bounds.nonPublisherCount) : []),
        ...(bounds.churnOf !== 'membership' ? [] : [toPublicationWorkloadIssue(
            '$.topic',
            'granted-topic-with-membership-churn',
            'Expected no membership churn on a granted topic: a rejoining churner would need an election of its own.'
        )])
    ];
}

/** The topic id the publishers send on and every connect opens. */
export function toPublicationWorkloadTopicId(topic: PublicationWorkloadTopic): string {
    return topic.kind === 'granted' ? PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID : PUBLICATION_WORKLOAD_ROOM_TOPIC_ID;
}

/** The members a granted topic leaves out of the audience: they hold `subscribe` and never subscribe, or hold nothing. */
export function computePublicationWorkloadExcludedCount(topic: PublicationWorkloadTopic): number {
    return topic.kind === 'granted' ? topic.unsubscribedHolderCount + topic.nonHolderCount : 0;
}

/** The same count, or `undefined` where a count breaks its own bound or the topic is of neither kind. */
export function resolvePublicationWorkloadExcludedCount(topic: PublicationWorkloadTopic): number | undefined {
    if (topic.kind === 'room') {
        return 0;
    }
    return topic.kind === 'granted' && TOPIC_COUNT_FIELDS.every((field) => isWholeCount(topic[field]))
        ? computePublicationWorkloadExcludedCount(topic)
        : undefined;
}

function validateTopicLeavesSubscriber(
    topic: PublicationWorkloadGrantedTopic,
    nonPublisherCount: number | undefined
): readonly RallarValidationIssue[] {
    const excludedCount = computePublicationWorkloadExcludedCount(topic);
    return nonPublisherCount === undefined || excludedCount < nonPublisherCount ? [] : [toPublicationWorkloadIssue(
        '$.topic',
        'topic-leaves-no-subscriber',
        `Expected at most ${nonPublisherCount - 1} unsubscribed holders and non-holders together, so that one of the ` +
            `room's ${nonPublisherCount} members that do not publish subscribes; they are ${excludedCount}.`
    )];
}

/** A count of members: a whole number of at least 0. */
function isWholeCount(count: number): boolean {
    return Number.isInteger(count) && count >= 0;
}

function validateCount(
    topic: PublicationWorkloadGrantedTopic,
    field: PublicationWorkloadTopicCountField
): RallarValidationIssue | undefined {
    const { code, message } = TOPIC_COUNT_ISSUES[field];
    return isWholeCount(topic[field])
        ? undefined
        : toPublicationWorkloadIssue(`$.topic.${field}`, code, message);
}
