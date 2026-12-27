import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either, EitherCollectors } from '@shared/resilience/Either.ts';

import type { RallarBlackBoxDistributedGroupRef } from '../../../../distributed-run.ts';
import {
    decodeNonBlankText,
    decodePositiveInteger,
    decodeRecord
} from '../../../../runtime/decode-runtime-result-values.ts';
import { decodePublicationWorkloadArrivals } from '../decode-publication-workload-arrivals.ts';
import type { PublicationWorkloadPublisherResults } from '../decode-publication-workload-publisher-figures.ts';
import type {
    PublicationWorkloadRoomFigures,
    PublicationWorkloadRoomResults
} from '../to-publication-workload-figures.ts';
import type { PublicationWorkloadParameters } from '../validate-publication-workload-parameters.ts';

import type { PublicationWorkloadDelivery } from './compute-publication-workload-deliveries.ts';
import {
    computePublicationWorkloadLayoutChanges,
    resolvePublicationWorkloadNearLayoutChanges,
    type PublicationWorkloadLayoutChange,
    type PublicationWorkloadNearLayoutChange
} from './compute-publication-workload-layout-changes.ts';
import {
    computePublicationWorkloadOvertakenDeliveries,
    type PublicationWorkloadFrameArrival
} from './compute-publication-workload-overtaken-deliveries.ts';
import {
    computePublicationWorkloadPublisherDeliveries,
    validatePublicationWorkloadRoomSenders
} from './compute-publication-workload-publisher-deliveries.ts';
import {
    decodePublicationWorkloadRoutingEvidence,
    validatePublicationWorkloadRoutingRows,
    type PublicationWorkloadRoutingEvidence
} from './decode-publication-workload-routing-evidence.ts';

export interface PublicationWorkloadRoomVerdict {
    readonly group: RallarBlackBoxDistributedGroupRef;
    /** One entry per publisher and stable subscriber of the room. */
    readonly deliveries: readonly PublicationWorkloadDeliveryVerdict[];
    /**
     * How many of the stable subscribers' pages logged their admissions: where none did, no missing frame can be shown
     * overtaken, whatever the publisher's page logged.
     */
    readonly admissionLoggingSubscriberCount: number;
    readonly layoutChanges: readonly PublicationWorkloadLayoutChange[];
}

/** The missing frames of a delivery are its overtaken ones and its lost ones; neither is among the arrived. */
export interface PublicationWorkloadDeliveryVerdict extends
    Pick<
        PublicationWorkloadDelivery,
        | 'publisherAgentId'
        | 'subscriberAgentId'
        | 'admittedFrames'
        | 'notAdmittedFrames'
        | 'droppedFrames'
        | 'arrivedFrames'
    > {
    readonly overtakenFrames: number;
    readonly overtaken: readonly PublicationWorkloadOvertakenFrame[];
    readonly lostFrames: number;
    /** The lost frames that can be named. */
    readonly lost: readonly PublicationWorkloadMissingFrame[];
    /** The lost frames that cannot, `unnamedMissingFrames` of the count: what has no name cannot be shown overtaken. */
    readonly unnamedLostFrames: number;
    readonly unnamedLostAmong: readonly number[];
}

/** The layouts beside a missing frame tell a reader where to look. They excuse nothing. */
export interface PublicationWorkloadMissingFrame {
    readonly seq: number;
    /** On the API's clock for a point on it, else on the publisher's own. */
    readonly sentAtEpochMs: number;
    readonly layoutChangeBefore: PublicationWorkloadNearLayoutChange | null;
    readonly layoutChangeAfter: PublicationWorkloadNearLayoutChange | null;
}

export interface PublicationWorkloadOvertakenFrame extends PublicationWorkloadMissingFrame {
    /** The agent whose page refused or dropped it for a newer one: the subscriber itself, or one above it on its path. */
    readonly refusedByAgentId: string;
}

export interface PublicationWorkloadJudgedPoint {
    readonly parameters: PublicationWorkloadParameters;
    readonly eventRows: readonly ApiJsonValue[];
}

interface JudgedRoom extends PublicationWorkloadJudgedPoint {
    readonly figures: PublicationWorkloadRoomFigures;
    readonly results: PublicationWorkloadRoomResults;
    readonly offsetsMs: ReadonlyMap<string, number>;
    readonly routing: PublicationWorkloadRoutingEvidence;
    readonly layoutChanges: readonly PublicationWorkloadLayoutChange[];
}

export function computePublicationWorkloadRoomVerdict(
    figures: PublicationWorkloadRoomFigures,
    results: PublicationWorkloadRoomResults,
    point: PublicationWorkloadJudgedPoint
): Either<readonly string[], PublicationWorkloadRoomVerdict> {
    const offsetsMs = new Map(
        [...figures.publishers, ...figures.subscribers, ...figures.churners]
            .map(({ agentId, clock }) => [agentId, clock?.before.offsetMs ?? 0])
    );
    const routing = decodePublicationWorkloadRoutingEvidence(point.eventRows, offsetsMs);
    const layoutChanges = computePublicationWorkloadLayoutChanges(point.eventRows, offsetsMs);
    const room = { ...point, figures, results, offsetsMs, routing, layoutChanges };
    const deliveries = figures.publishers.map((publisher, index) =>
        computePublicationWorkloadPublisherDeliveries({
            figures: publisher,
            results: results.publishers[index],
            subscribers: results.subscribers,
            parameters: point.parameters
        }).mapRight((missing) => toDeliveryVerdicts(missing, results.publishers[index], room))
    );
    const issues = [
        ...validatePublicationWorkloadRoutingRows(point.eventRows, offsetsMs),
        ...validatePublicationWorkloadRoomSenders(results),
        ...EitherCollectors.toListFoldLefts(deliveries).flat()
    ];
    return issues.length > 0
        ? Either.ofLeft(issues)
        : Either.ofRight({
            group: figures.group,
            deliveries: EitherCollectors.toListFoldRights(deliveries).flat(),
            admissionLoggingSubscriberCount: figures.subscribers.filter(({ agentId }) =>
                routing.admissionLoggingAgentIds.has(agentId)
            ).length,
            layoutChanges
        });
}

/** Splits what each subscriber missed of one publisher into the frames proven overtaken there and the lost ones. */
function toDeliveryVerdicts(
    deliveries: readonly PublicationWorkloadDelivery[],
    publisher: PublicationWorkloadPublisherResults,
    room: JudgedRoom
): readonly PublicationWorkloadDeliveryVerdict[] {
    const missingSeqs = [...new Set(deliveries.flatMap(({ missing }) => missing.map(({ seq }) => seq)))];
    const refusedBy = new Map(missingSeqs.map((seq) => [seq, computeRefusedBy(seq, { deliveries, publisher, room })]));
    return deliveries.map(({ missing, missingFrames, unnamedMissingFrames, unnamedMissingAmong, ...delivery }) => {
        const frames = missing.map(({ seq, sentAtEpochMs }) => {
            const sentAt = sentAtEpochMs + (room.offsetsMs.get(delivery.publisherAgentId) ?? 0);
            const near = resolvePublicationWorkloadNearLayoutChanges(room.layoutChanges, sentAt);
            return { seq, sentAtEpochMs: sentAt, layoutChangeBefore: near.before, layoutChangeAfter: near.after };
        });
        const overtaken = frames.flatMap((frame) => {
            const refusedByAgentId = refusedBy.get(frame.seq)?.get(delivery.subscriberAgentId);
            return refusedByAgentId === undefined ? [] : [{ ...frame, refusedByAgentId }];
        });
        return {
            ...delivery,
            overtakenFrames: overtaken.length,
            overtaken,
            lostFrames: missingFrames - overtaken.length,
            lost: frames.filter(({ seq }) => !overtaken.some((frame) => frame.seq === seq)),
            unnamedLostFrames: unnamedMissingFrames,
            unnamedLostAmong: unnamedMissingAmong
        };
    });
}

interface MissingFrameSource {
    readonly deliveries: readonly PublicationWorkloadDelivery[];
    readonly publisher: PublicationWorkloadPublisherResults;
    readonly room: JudgedRoom;
}

function computeRefusedBy(
    seq: number,
    { deliveries, publisher, room }: MissingFrameSource
): ReadonlyMap<string, string> {
    const missedBy = deliveries.flatMap(({ subscriberAgentId, missing }) =>
        missing.filter((frame) => frame.seq === seq).map((frame) => ({ subscriberAgentId, frame }))
    );
    const sent = missedBy[0].frame;
    const sentAtEpochMs = sent.sentAtEpochMs + (room.offsetsMs.get(publisher.agentId) ?? 0);
    return computePublicationWorkloadOvertakenDeliveries({
        publisherAgentId: publisher.agentId,
        msgId: resolveMsgId(publisher, seq),
        sentAtEpochMs,
        newerMsgIds: resolveNewerMsgIds(publisher, seq),
        newerArrivedMsgIds: resolveNewerArrivedMsgIds(sent, publisher, room),
        handOnWithinMs: room.parameters.publishIntervalMs,
        expiresAtEpochMs: sentAtEpochMs + room.parameters.ttlMs,
        arrivals: new Map(
            [...room.results.subscribers, ...room.results.churners].flatMap(({ agentId, arrivals }) => {
                const first = toFrameArrival(arrivals, sent, room.offsetsMs.get(agentId) ?? 0);
                return first === undefined ? [] : [[agentId, first] as const];
            })
        ),
        missingAgentIds: missedBy.map(({ subscriberAgentId }) => subscriberAgentId)
    }, room.routing);
}

/** The page's first copy of the frame, by the topic of the carrier that brought it. */
function toFrameArrival(
    rows: readonly ApiJsonValue[],
    sent: PublicationWorkloadDelivery['missing'][number],
    offsetMs: number
): PublicationWorkloadFrameArrival | undefined {
    const arrivals = decodePublicationWorkloadArrivals(rows, '$').foldRight((decoded) => decoded) ?? [];
    const index = arrivals.findIndex(({ senderId, seq }) => senderId === sent.senderId && seq === sent.seq);
    return index === -1
        ? undefined
        : {
            atEpochMs: arrivals[index].atEpochMs + offsetMs,
            carrier: decodeRecord(decodeRecord(rows[index]).value).topic === 'rallar.browser.messages.rtc.message'
                ? 'rtc'
                : 'ws'
        };
}

/** The message id the send returned; a send that failed returned none. */
function resolveMsgId(publisher: PublicationWorkloadPublisherResults, frameSeq: number): string | undefined {
    return decodeSentMessages(publisher).find(({ seq }) => seq === frameSeq)?.msgId;
}

function resolveNewerMsgIds(publisher: PublicationWorkloadPublisherResults, frameSeq: number): ReadonlySet<string> {
    return new Set(
        decodeSentMessages(publisher).flatMap(({ seq, msgId }) =>
            seq !== undefined && msgId !== undefined && seq > frameSeq ? [msgId] : []
        )
    );
}

/** Which of the publisher's later frames each agent's page handed to its application. */
function resolveNewerArrivedMsgIds(
    sent: PublicationWorkloadDelivery['missing'][number],
    publisher: PublicationWorkloadPublisherResults,
    { results }: JudgedRoom
): ReadonlyMap<string, ReadonlySet<string>> {
    const newerMsgIds = new Map(
        decodeSentMessages(publisher).flatMap(({ seq, msgId }) =>
            seq !== undefined && msgId !== undefined && seq > sent.seq ? [[seq, msgId] as const] : []
        )
    );
    return new Map([...results.subscribers, ...results.churners].map(({ agentId, arrivals }) => [
        agentId,
        new Set(
            (decodePublicationWorkloadArrivals(arrivals, '$').foldRight((decoded) => decoded) ?? [])
                .flatMap(({ senderId, seq }) => {
                    const msgId = senderId === sent.senderId ? newerMsgIds.get(seq) : undefined;
                    return msgId === undefined ? [] : [msgId];
                })
        )
    ]));
}

interface SentMessage {
    readonly seq: number | undefined;
    readonly msgId: string | undefined;
}

function decodeSentMessages({ loop }: PublicationWorkloadPublisherResults): readonly SentMessage[] {
    const { results } = decodeRecord(loop);
    return (Array.isArray(results) ? results : []).map(decodeRecord).map(({ iteration, result }) => ({
        seq: decodePositiveInteger(iteration),
        msgId: decodeNonBlankText(decodeRecord(decodeRecord(result).value).msgId)
    }));
}
