import { Either } from '@shared/resilience/Either.ts';

import { decodeNonBlankText, decodeRecord } from '../../../../runtime/decode-runtime-result-values.ts';
import type { PublicationWorkloadArrival } from '../compute-publication-workload-churn-figures.ts';
import { computePublicationWorkloadLostSequenceNumbers } from '../compute-publication-workload-lost-frame-count.ts';
import { decodePublicationWorkloadArrivals } from '../decode-publication-workload-arrivals.ts';
import {
    decodePublicationWorkloadSends,
    type PublicationWorkloadPublisherFigures,
    type PublicationWorkloadPublisherResults
} from '../decode-publication-workload-publisher-figures.ts';
import type { PublicationWorkloadRoomResults } from '../to-publication-workload-figures.ts';
import type { PublicationWorkloadParameters } from '../validate-publication-workload-parameters.ts';

import {
    computePublicationWorkloadDeliveries,
    type PublicationWorkloadDelivery
} from './compute-publication-workload-deliveries.ts';

export interface PublicationWorkloadPublisherSource {
    readonly figures: PublicationWorkloadPublisherFigures;
    /** The results `figures` was read from. */
    readonly results: PublicationWorkloadPublisherResults;
    readonly subscribers: PublicationWorkloadRoomResults['subscribers'];
    readonly parameters: PublicationWorkloadParameters;
}

/** What one publisher's admitted frames came to at each stable subscriber of its room. */
export function computePublicationWorkloadPublisherDeliveries(
    { figures, results, subscribers, parameters }: PublicationWorkloadPublisherSource
): Either<readonly string[], readonly PublicationWorkloadDelivery[]> {
    const { agentId, completedIterations, droppedSends } = figures;
    const { counters } = figures.publicationStage;
    const sends = decodePublicationWorkloadSends(results, agentId);
    if (sends.right === undefined) {
        return Either.ofLeft(sends.left ?? []);
    }
    if (sends.right.length !== completedIterations) {
        return Either.ofLeft([
            `the loop of ${agentId} ran ${completedIterations} sends and its result keeps ${sends.right.length}`
        ]);
    }
    const stageIssues = validateStageCounters(figures);
    if (stageIssues.length > 0) {
        return Either.ofLeft(stageIssues);
    }
    const sessionId = decodePublisherSessionId(results);
    return computePublicationWorkloadDeliveries({
        publisherAgentId: agentId,
        sends: sends.right,
        admittedFrames: counters.admitted,
        droppedFrames: parameters.carrier === 'ws' ? droppedSends ?? 0 : 0,
        seededDropSequenceNumbers: computePublicationWorkloadLostSequenceNumbers(parameters, counters.admitted),
        subscribers: subscribers.map((subscriber) => ({
            agentId: subscriber.agentId,
            arrivals: toPublicationWorkloadReadableArrivals(subscriber).filter(({ senderId }) => senderId === sessionId)
        }))
    });
}

/**
 * A stage settles every frame it stages one way, and every submitted frame it stages or refuses, so counts that do not
 * add up hide what became of a frame. A stage that stopped before its `stats` reports itself idle, and so covers none.
 */
function validateStageCounters(
    { agentId, submittedSends, completedIterations, publicationStage: { counters } }:
        PublicationWorkloadPublisherFigures
): readonly string[] {
    const { staged, admitted, superseded, expired, cancelled, refused } = counters;
    const settled = admitted + superseded + expired + cancelled;
    const taken = staged + refused;
    return [
        ...(staged === settled
            ? []
            : [
                `the stage of ${agentId} staged ${staged} frames, not the ${settled} it admitted, superseded, expired ` +
                'or cancelled'
            ]),
        // An iteration whose send failed may have reached the stage first.
        ...(taken >= submittedSends && taken <= completedIterations
            ? []
            : [`the stage of ${agentId} staged or refused ${taken} frames, and its loop submitted ${submittedSends}`])
    ];
}

/** The issues of a frame on a subscriber's log whose sender is no publisher of its room: whose loss it hides is not known. */
export function validatePublicationWorkloadRoomSenders(
    { publishers, subscribers }: Pick<PublicationWorkloadRoomResults, 'publishers' | 'subscribers'>
): readonly string[] {
    const sessionIds = publishers.map(decodePublisherSessionId);
    return subscribers.flatMap((subscriber) => {
        const strangers = toPublicationWorkloadReadableArrivals(subscriber).filter(({ senderId }) =>
            !sessionIds.includes(senderId)
        );
        return [...Map.groupBy(strangers, ({ senderId }) => senderId)].map(([senderId, frames]) =>
            `${subscriber.agentId} logged ${frames.length} frames of ${senderId}, which is no publisher of its room`
        );
    });
}

function decodePublisherSessionId({ connect }: PublicationWorkloadPublisherResults): string | undefined {
    return decodeNonBlankText(decodeRecord(connect).sessionId);
}

/**
 * The issues of every subscriber's copy that cannot be read, by its place in the run. The figures record, which is read
 * from the same rows, words them alike.
 */
export function validatePublicationWorkloadArrivals(
    rooms: readonly Pick<PublicationWorkloadRoomResults, 'subscribers'>[]
): readonly string[] {
    return rooms.flatMap(({ subscribers }, room) =>
        subscribers.flatMap(({ arrivals }, index) =>
            decodePublicationWorkloadArrivals(arrivals, `$.rooms[${room}].subscribers[${index}].arrivals`)
                .foldLeft((issues) => issues) ?? []
        )
    );
}

/** The subscriber's copies that can be read: one that cannot takes no other with it. */
export function toPublicationWorkloadReadableArrivals(
    { agentId, arrivals }: PublicationWorkloadRoomResults['subscribers'][number]
): readonly PublicationWorkloadArrival[] {
    return arrivals.flatMap((row) =>
        decodePublicationWorkloadArrivals([row], agentId).foldRight((decoded) => decoded) ?? []
    );
}
