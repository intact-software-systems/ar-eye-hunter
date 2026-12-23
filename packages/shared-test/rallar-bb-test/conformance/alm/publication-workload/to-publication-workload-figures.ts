import { AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS } from '@shared/alm/outbound/publication/al-outbound-publication-figures.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { assertBoundedHistogram } from '@shared/measurement/assert-bounded-histogram.ts';
import type { BoundedHistogram } from '@shared/measurement/bounded-histogram.ts';
import { computeBoundedHistogramMerged } from '@shared/measurement/compute-bounded-histogram-merged.ts';
import { Either, EitherCollectors } from '@shared/resilience/Either.ts';

import type { RallarBlackBoxDistributedGroupRef } from '../../../distributed-run.ts';

import {
    computePublicationWorkloadExcludedFigures,
    PUBLICATION_WORKLOAD_EXCLUDED_ROLES,
    type PublicationWorkloadExcludedFigures,
    type PublicationWorkloadExcludedResults,
    type PublicationWorkloadExcludedRole
} from './compute-publication-workload-excluded-figures.ts';
import { computePublicationWorkloadLostSequenceNumbers } from './compute-publication-workload-lost-frame-count.ts';
import { computePublicationWorkloadPlan, type PublicationWorkloadPlan } from './compute-publication-workload-plan.ts';
import {
    decodePublicationWorkloadChurner,
    type DecodedPublicationWorkloadChurner,
    type PublicationWorkloadChurnerFigures,
    type PublicationWorkloadChurnerResults
} from './decode-publication-workload-churner-figures.ts';
import {
    decodePublicationWorkloadPublisherFigures,
    decodePublicationWorkloadSends,
    type PublicationWorkloadPublisherFigures,
    type PublicationWorkloadPublisherResults
} from './decode-publication-workload-publisher-figures.ts';
import {
    decodePublicationWorkloadSubscriber,
    toPublicationWorkloadSampleAge,
    type DecodedPublicationWorkloadSubscriber,
    type PublicationWorkloadSampleAge,
    type PublicationWorkloadSubscriberFigures,
    type PublicationWorkloadSubscriberResults
} from './decode-publication-workload-subscriber-figures.ts';
import {
    validatePublicationWorkloadParameters,
    type PublicationWorkloadParameters
} from './validate-publication-workload-parameters.ts';

/**
 * One run of a point, as the result values of its agents state it. A value is the JSON a control connection or an
 * artifact carried, and `undefined` where the command's result holds none.
 */
export interface PublicationWorkloadRun {
    readonly parameters: PublicationWorkloadParameters;
    /** One entry per group of the point, in the point's order. */
    readonly rooms: readonly PublicationWorkloadRoomResults[];
}

/**
 * The results of one room's agents, by role: one result per publisher, per stable subscriber, per churning subscriber
 * and per member a granted topic excludes. The point's `publisherCount` and its plan's `stableSubscriberCount`,
 * `churningSubscriberCount`, `unsubscribedHolderCount` and `nonHolderCount` state how many those are, and no two results
 * of a run are one agent's.
 */
export interface PublicationWorkloadRoomResults {
    /** The group whose agents left the results, as the caller that gathered them states it. */
    readonly group: RallarBlackBoxDistributedGroupRef;
    readonly publishers: readonly PublicationWorkloadPublisherResults[];
    /** The subscribers that stayed through the window. */
    readonly subscribers: readonly PublicationWorkloadSubscriberResults[];
    /** The subscribers that churned; none for a point with no churn. */
    readonly churners: readonly PublicationWorkloadChurnerResults[];
    /** The members a granted topic excludes; none on the room topic. */
    readonly excluded: readonly PublicationWorkloadExcludedResults[];
}

/**
 * What a point asked for beside what its run observed. No field holds a value of both kinds, and the record judges
 * nothing: the asserts of the recipes are the gates.
 */
export interface PublicationWorkloadFigures {
    readonly configured: PublicationWorkloadConfiguredFigures;
    readonly measured: PublicationWorkloadMeasuredFigures;
}

export interface PublicationWorkloadConfiguredFigures {
    readonly parameters: PublicationWorkloadParameters;
    readonly plan: PublicationWorkloadPlan;
}

export interface PublicationWorkloadMeasuredFigures {
    /** One entry per group of the point, in the point's order. */
    readonly rooms: readonly PublicationWorkloadRoomFigures[];
    /** Every publisher result of every room together. */
    readonly published: PublicationWorkloadPublishedFigures;
    /** Every stable subscriber result of every room together. */
    readonly delivered: PublicationWorkloadDeliveredFigures;
}

export interface PublicationWorkloadRoomFigures {
    /** The group the run states for the room's results, which is the point's group at the room's place. */
    readonly group: RallarBlackBoxDistributedGroupRef;
    /** One entry per publisher of the room, in the order of the run's results. */
    readonly publishers: readonly PublicationWorkloadPublisherFigures[];
    /** One entry per stable subscriber of the room, in the order of the run's results. */
    readonly subscribers: readonly PublicationWorkloadSubscriberFigures[];
    /** One entry per churning subscriber of the room, in the order of the run's results. */
    readonly churners: readonly PublicationWorkloadChurnerFigures[];
    /** One entry per member a granted topic excludes, in the order of the run's results. */
    readonly excluded: readonly PublicationWorkloadExcludedFigures[];
    /** The room's publisher results together. */
    readonly published: PublicationWorkloadPublishedFigures;
    /** The room's stable subscriber results together: a churner's are not of the same window. */
    readonly delivered: PublicationWorkloadDeliveredFigures;
}

/**
 * Several publisher results as one, to read beside a delivered figure: what the stages handed to a carrier and what
 * their faults dropped, added. It divides by nothing, so it states no delivery ratio.
 */
export interface PublicationWorkloadPublishedFigures {
    /** The publisher results it covers. */
    readonly publisherCount: number;
    /** Their stages' `admitted` counters added. */
    readonly admittedFrames: number;
    /** Their `droppedSends` added; `null` for a point with no loss, as each of theirs is. */
    readonly droppedSends: number | null;
}

/**
 * Several subscriber results as one: their copies and their unrecorded samples added, and every recorded age in one
 * histogram. A percentile of it therefore ranks every delivered sample; it is no mean of the subscribers' percentiles.
 */
export interface PublicationWorkloadDeliveredFigures {
    /** The subscriber results it covers. */
    readonly subscriberCount: number;
    readonly observed: number;
    readonly unrecordedSamples: number;
    readonly sampleAgeMs: PublicationWorkloadSampleAge;
}

/** The room's publisher, subscriber and churner results decoded, and its two figures over them. */
interface DecodedRoom {
    readonly group: RallarBlackBoxDistributedGroupRef;
    readonly publishers: readonly PublicationWorkloadPublisherFigures[];
    readonly subscribers: readonly DecodedPublicationWorkloadSubscriber[];
    readonly churners: readonly DecodedPublicationWorkloadChurner[];
    readonly excluded: readonly PublicationWorkloadExcludedFigures[];
    readonly published: PublicationWorkloadPublishedFigures;
    readonly delivered: PublicationWorkloadDeliveredFigures;
}

/**
 * The left names every field that cannot be read, each issue starting with the field's path: under `$.parameters` a
 * bound of the family the point breaks, at `$.rooms` and under `$.rooms[r]` what `validateRunRooms` and then
 * `validateRunAgents` hold the run to, and under `$.rooms[r].publishers[p].loop`, `$.rooms[r].publishers[p].stats`,
 * `$.rooms[r].publishers[p].lossRelease`, `$.rooms[r].publishers[p].clock`, `$.rooms[r].subscribers[s].received`,
 * `.arrivals` and `.clock`, and for a point with churn `$.rooms[r].publishers[p].connect` and
 * `$.rooms[r].churners[c]...` a field of that result value.
 */
export function toPublicationWorkloadFigures(
    run: PublicationWorkloadRun
): Either<readonly string[], PublicationWorkloadFigures> {
    const parameterIssues = validatePublicationWorkloadParameters(run.parameters)
        .map((issue) => `$.parameters${issue.path.slice(1)} is not valid: ${issue.message}`);
    const plan = parameterIssues.length > 0 ? undefined : computePublicationWorkloadPlan(run.parameters);
    const rooms = run.rooms.map((room, index) =>
        decodeRoom(room, `$.rooms[${index}]`, { parameters: run.parameters, plan })
    );
    const decodedRooms = EitherCollectors.toListFoldRights(rooms);
    const delivered = computeDeliveredFigures(decodedRooms.flatMap((room) => room.subscribers));
    const issues = [
        ...parameterIssues,
        ...validateRunRooms(run, plan),
        ...validateRunAgents(run.rooms),
        ...EitherCollectors.toListFoldLefts(rooms).flat(),
        ...(delivered.left === undefined ? [] : [`$.rooms give no delivered sample age: ${delivered.left}`])
    ];
    if (issues.length > 0 || plan === undefined || delivered.right === undefined) {
        return Either.ofLeft(issues);
    }
    return Either.ofRight({
        configured: { parameters: run.parameters, plan },
        measured: {
            rooms: decodedRooms.map((room) => ({
                group: room.group,
                publishers: room.publishers,
                subscribers: room.subscribers.map((subscriber) => subscriber.figures),
                churners: room.churners.map((churner) => churner.figures),
                excluded: room.excluded,
                published: room.published,
                delivered: room.delivered
            })),
            published: computePublishedFigures(decodedRooms.flatMap((room) => room.publishers)),
            delivered: delivered.right
        }
    });
}

/**
 * What a run of the point holds: at `$.rooms` one room per group of the point; at `$.rooms[r].group` the point's group
 * at that place, so that no room's figures stand under another room's group; and at `$.rooms[r].publishers`,
 * `$.rooms[r].subscribers` and `$.rooms[r].churners` one result per agent of that role, which only a point with a plan
 * states. A result too few leaves an agent out of the record.
 */
function validateRunRooms(run: PublicationWorkloadRun, plan: PublicationWorkloadPlan | undefined): readonly string[] {
    const { groups, publisherCount } = run.parameters;
    return [
        ...(run.rooms.length === groups.length
            ? []
            : [`$.rooms must hold one entry per room of the point, which has ${groups.length}`]),
        ...run.rooms.flatMap((room, index) => {
            const path = `$.rooms[${index}]`;
            const expectedPublisherCount = plan === undefined ? undefined : publisherCount;
            return [
                ...(index >= groups.length || isSameGroupRef(groups[index], room.group)
                    ? []
                    : [`${path}.group must be the point's group at that place, ${JSON.stringify(groups[index])}`]),
                ...validateRoleResultCount(room.publishers.length, expectedPublisherCount, `${path}.publishers`),
                ...validateRoleResultCount(room.subscribers.length, plan?.stableSubscriberCount, `${path}.subscribers`),
                ...validateRoleResultCount(room.churners.length, plan?.churningSubscriberCount, `${path}.churners`),
                ...validateExcludedResultCounts(room, plan, `${path}.excluded`)
            ];
        })
    ];
}

function validateRoleResultCount(
    resultCount: number,
    expectedCount: number | undefined,
    path: string
): readonly string[] {
    return expectedCount === undefined || resultCount === expectedCount
        ? []
        : [`${path} must hold ${expectedCount} results, one per agent of the role; it holds ${resultCount}`];
}

/** Each kind of excluded member is checked apart, since one result list holds both. */
function validateExcludedResultCounts(
    room: PublicationWorkloadRoomResults,
    plan: PublicationWorkloadPlan | undefined,
    path: string
): readonly string[] {
    const expectedCounts: Readonly<Record<PublicationWorkloadExcludedRole, number | undefined>> = {
        'unsubscribed-holder': plan?.unsubscribedHolderCount,
        'non-holder': plan?.nonHolderCount
    };
    return PUBLICATION_WORKLOAD_EXCLUDED_ROLES.flatMap((role) => {
        const resultCount = room.excluded.filter((excluded) => excluded.role === role).length;
        const expectedCount = expectedCounts[role];
        return expectedCount === undefined || resultCount === expectedCount
            ? []
            : [`${path} must hold ${expectedCount} ${role} results, one per agent of the role; it holds ${resultCount}`];
    });
}

/**
 * A run names an agent once, whatever the room and the role: an agent runs one recipe in one room. A second result
 * under its id is the same result again, which would count its messages twice in a figure of the room or of the point,
 * or another agent's result under a wrong name. Each result after the first that names the agent is reported.
 */
function validateRunAgents(rooms: readonly PublicationWorkloadRoomResults[]): readonly string[] {
    const named = rooms.flatMap((room, index) =>
        (['publishers', 'subscribers', 'churners', 'excluded'] as const).flatMap((role) =>
            room[role].map(({ agentId }, place) => ({ agentId, path: `$.rooms[${index}].${role}[${place}]` }))
        )
    );
    return named.flatMap(({ agentId, path }, index) => {
        const first = named.findIndex((earlier) => earlier.agentId === agentId);
        return first === index
            ? []
            : [`${path}.agentId must name another agent than ${named[first].path}.agentId, ${agentId}`];
    });
}

/** The point beside its plan, which a point that breaks a bound of the family has none of. */
interface DecodedPoint {
    readonly parameters: PublicationWorkloadParameters;
    readonly plan: PublicationWorkloadPlan | undefined;
}

function decodeRoom(
    room: PublicationWorkloadRoomResults,
    path: string,
    point: DecodedPoint
): Either<readonly string[], DecodedRoom> {
    const { parameters } = point;
    const publishers = room.publishers
        .map((publisher, index) =>
            decodePublicationWorkloadPublisherFigures(publisher, `${path}.publishers[${index}]`, parameters)
        );
    const subscribers = room.subscribers
        .map((subscriber, index) =>
            decodePublicationWorkloadSubscriber(subscriber, `${path}.subscribers[${index}]`, parameters.clock)
        );
    const churners = decodeChurners(room, path, point);
    const decodedSubscribers = EitherCollectors.toListFoldRights(subscribers);
    const delivered = computeDeliveredFigures(decodedSubscribers);
    const issues = [
        ...EitherCollectors.toListFoldLefts(publishers).flat(),
        ...EitherCollectors.toListFoldLefts(subscribers).flat(),
        ...(churners.left ?? []),
        ...(delivered.left === undefined ? [] : [`${path}.subscribers give no delivered sample age: ${delivered.left}`])
    ];
    if (issues.length > 0 || churners.right === undefined || delivered.right === undefined) {
        return Either.ofLeft(issues);
    }
    const decodedPublishers = EitherCollectors.toListFoldRights(publishers);
    return Either.ofRight({
        group: room.group,
        publishers: decodedPublishers,
        subscribers: decodedSubscribers,
        churners: churners.right,
        excluded: room.excluded.map(computePublicationWorkloadExcludedFigures),
        published: computePublishedFigures(decodedPublishers),
        delivered: delivered.right
    });
}

/**
 * A churner is owed the frames of every publisher of its room, so a room with churners reads every publisher's sends;
 * a room without reads none, and neither does a point with no plan, whose frames are not counted. Over `ws` the frames
 * the point's loss drops are owed to no one.
 */
function decodeChurners(
    room: PublicationWorkloadRoomResults,
    path: string,
    point: DecodedPoint
): Either<readonly string[], readonly DecodedPublicationWorkloadChurner[]> {
    const { parameters, plan } = point;
    if (room.churners.length === 0 || plan === undefined) {
        return Either.ofRight([]);
    }
    const sends = room.publishers
        .map((publisher, index) => decodePublicationWorkloadSends(publisher, `${path}.publishers[${index}]`));
    const sendIssues = EitherCollectors.toListFoldLefts(sends).flat();
    if (sendIssues.length > 0) {
        return Either.ofLeft(sendIssues);
    }
    const churnerRoom = {
        sends: EitherCollectors.toListFoldRights(sends).flat(),
        lostSequenceNumbers: computePublicationWorkloadLostSequenceNumbers(parameters, plan.frameCount),
        cycleCount: parameters.churn.kind === 'cycles' ? parameters.churn.cycleCount : undefined,
        clock: parameters.clock
    };
    const churners = room.churners
        .map((churner, index) => decodePublicationWorkloadChurner(churner, `${path}.churners[${index}]`, churnerRoom));
    const churnerIssues = EitherCollectors.toListFoldLefts(churners).flat();
    return churnerIssues.length > 0
        ? Either.ofLeft(churnerIssues)
        : Either.ofRight(EitherCollectors.toListFoldRights(churners));
}

/**
 * The merge starts from the histogram with no sample, so one subscriber reads as itself. Every subscriber's histogram
 * was decoded on the family's bounds, so the merge has nothing to refuse; a refusal would still be the left, not a
 * throw.
 */
function computeDeliveredFigures(
    subscribers: readonly DecodedPublicationWorkloadSubscriber[]
): Either<string, PublicationWorkloadDeliveredFigures> {
    const noAgeMs = assertBoundedHistogram(AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS, 'AL_PUBLICATION_FIGURE_AGE_BOUNDS_MS');
    return subscribers
        .reduce<Either<string, BoundedHistogram>>(
            (merged, subscriber) =>
                merged.flatMap(
                    (refusal) => Either.ofLeft(refusal),
                    (ageMs) => computeBoundedHistogramMerged(ageMs, subscriber.ageMs)
                ),
            Either.ofRight(noAgeMs)
        )
        .mapRight((ageMs) => ({
            subscriberCount: subscribers.length,
            observed: subscribers.reduce((total, { figures }) => total + figures.observed, 0),
            unrecordedSamples: subscribers.reduce((total, { figures }) => total + figures.unrecordedSamples, 0),
            sampleAgeMs: toPublicationWorkloadSampleAge(ageMs)
        }));
}

/**
 * Every publisher of a point holds a count of dropped sends or none, as its point's loss says; a point's publishers
 * share one loss, so the counts add up or the figure is `null` too.
 */
function computePublishedFigures(
    publishers: readonly PublicationWorkloadPublisherFigures[]
): PublicationWorkloadPublishedFigures {
    return {
        publisherCount: publishers.length,
        admittedFrames: publishers.reduce(
            (total, { publicationStage }) => total + publicationStage.counters.admitted,
            0
        ),
        droppedSends: publishers.reduce<number | null>(
            (total, { droppedSends }) => total === null || droppedSends === null ? null : total + droppedSends,
            0
        )
    };
}
