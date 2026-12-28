import { Either, EitherCollectors } from '@shared/resilience/Either.ts';

import type { PublicationWorkloadRoomRecipes } from '../../publication-workload/create-publication-workload-recipes.ts';
import type { PublicationWorkloadAgentRun } from '../../publication-workload/verdict/decode-publication-workload-agent-runs.ts';
import {
    resolvePublicationWorkloadDistinctEventRows,
    toPublicationWorkloadPageOrder
} from '../../publication-workload/verdict/resolve-publication-workload-distinct-event-rows.ts';
import { validatePublicationWorkloadEventCapture } from '../../publication-workload/verdict/validate-publication-workload-event-capture.ts';
import type { AlmSevereRunRecord, AlmSevereStream } from '../measures/alm-severe-run-record.ts';
import type { AlmSevereRunEvidence } from '../run/alm-severe-run-evidence.ts';
import {
    ALM_SEVERE_PLAYER_ROLES,
    ALM_SEVERE_PUBLISHER_ROLES,
    type AlmSeverePlayerRole
} from '../run/create-alm-severe-stream-recipes.ts';
import { decodeAlmSevereAgentRuns } from './decode-alm-severe-agent-runs.ts';
import { decodeAlmSevereConnection } from './decode-alm-severe-connection.ts';
import { decodeAlmSeverePageEvents, type AlmSeverePageEvent } from './decode-alm-severe-page-events.ts';
import {
    decodeAlmSeverePlayer,
    toAlmSevereAdmittedMessages,
    type AlmSeverePlayerPage
} from './decode-alm-severe-player.ts';
import { decodeAlmSevereStreams } from './decode-alm-severe-streams.ts';

export interface DecodeAlmSevereRunRecordInput {
    readonly evidence: AlmSevereRunEvidence;
    /** The recipes the run gave its pages. */
    readonly room: PublicationWorkloadRoomRecipes;
    /** How long each publisher's loops were to run. */
    readonly streamWindowMs: number;
}

/** The pages' logs, shown whole from each page's start to the end of the record. */
interface CapturedLogs {
    /** Each page's in the order it logged them. */
    readonly events: readonly AlmSeverePageEvent[];
    readonly recordEndsAtEpochMs: number;
}

/** What the logs say of the players' connections and of the publishers' sends. */
interface RunParts {
    readonly pages: readonly AlmSeverePlayerPage[];
    readonly streams: readonly AlmSevereStream[];
}

/**
 * The run as the measures read it. The left names everything the evidence does not settle: a journal short of an event,
 * a row that cannot be read, or a guarantee of the record that does not hold.
 */
export function decodeAlmSevereRunRecord(
    { evidence, room, streamWindowMs }: DecodeAlmSevereRunRecordInput
): Either<readonly string[], AlmSevereRunRecord> {
    return decodeCapturedLogs(evidence, room).flatMap<readonly string[], AlmSevereRunRecord>(
        (issues) => Either.ofLeft(issues),
        (logs) =>
            decodeRunParts(evidence, logs, streamWindowMs).flatMap<readonly string[], AlmSevereRunRecord>(
                (issues) => Either.ofLeft(issues),
                (parts) => decodeRecordOfParts(evidence, logs, parts)
            )
    );
}

function decodeCapturedLogs(
    evidence: AlmSevereRunEvidence,
    room: PublicationWorkloadRoomRecipes
): Either<readonly string[], CapturedLogs> {
    const distinct = resolvePublicationWorkloadDistinctEventRows(evidence.eventRows);
    const events = decodeAlmSeverePageEvents(toPublicationWorkloadPageOrder(distinct.eventRows));
    const agentRuns = decodeAlmSevereAgentRuns(Object.values(evidence.agentIds), events);
    const recordEnd = agentRuns.flatMap<readonly string[], number>(
        (issues) => Either.ofLeft(issues),
        (runs) => decodeRecordEnd(runs, evidence.phases.recovery.endsAtEpochMs)
    );
    const issues = [
        ...distinct.issues,
        ...validatePhases(evidence),
        ...(recordEnd.left ?? []),
        ...validatePublicationWorkloadEventCapture([room], agentRuns.right ?? [], distinct.eventRows)
    ];
    return issues.length > 0 || recordEnd.right === undefined
        ? Either.ofLeft(issues)
        : Either.ofRight({ events, recordEndsAtEpochMs: recordEnd.right });
}

function decodeRunParts(
    { agentIds }: AlmSevereRunEvidence,
    { events: allEvents, recordEndsAtEpochMs }: CapturedLogs,
    streamWindowMs: number
): Either<readonly string[], RunParts> {
    const toPlayerEvents = (playerId: AlmSeverePlayerRole): readonly AlmSeverePageEvent[] =>
        allEvents.filter(({ agentId }) => agentId === agentIds[playerId]);
    const pages = ALM_SEVERE_PLAYER_ROLES.map((playerId) => {
        const events = toPlayerEvents(playerId);
        return decodeAlmSevereConnection({ playerId, events, recordEndsAtEpochMs })
            .mapRight((connection): AlmSeverePlayerPage => ({ ...connection, playerId, events }));
    });
    const streams = ALM_SEVERE_PUBLISHER_ROLES.map((sender) =>
        decodeAlmSevereStreams({ sender, events: toPlayerEvents(sender), streamWindowMs })
    );
    const issues = [
        ...EitherCollectors.toListFoldLefts(pages).flat(),
        ...EitherCollectors.toListFoldLefts(streams).flat()
    ];
    return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight({
        pages: EitherCollectors.toListFoldRights(pages),
        streams: EitherCollectors.toListFoldRights(streams).flat()
    });
}

function decodeRecordOfParts(
    evidence: AlmSevereRunEvidence,
    { recordEndsAtEpochMs }: CapturedLogs,
    { pages, streams }: RunParts
): Either<readonly string[], AlmSevereRunRecord> {
    const { phases, networkReturnedAtEpochMs, stalls, roomReadings } = evidence;
    const messages = toAlmSevereAdmittedMessages(streams);
    const players = pages.map((page) =>
        decodeAlmSeverePlayer(page, { pages, messages, roomReadings, recordEndsAtEpochMs })
    );
    const issues = [
        ...validateMessageIds(streams),
        ...validateRecoveryWithinStreams(evidence, streams),
        ...EitherCollectors.toListFoldLefts(players).flat()
    ];
    return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight({
        phases: {
            ...phases,
            tail: { startsAtEpochMs: phases.recovery.endsAtEpochMs, endsAtEpochMs: recordEndsAtEpochMs }
        },
        networkReturnedAtEpochMs,
        stalls,
        streams,
        players: EitherCollectors.toListFoldRights(players)
    });
}

/** The first page's last count of its events: past it, that page's log is not shown whole. */
function decodeRecordEnd(
    agentRuns: readonly PublicationWorkloadAgentRun[],
    recoveryEndsAtEpochMs: number
): Either<readonly string[], number> {
    const ends = agentRuns.flatMap(({ results }) => results.map(({ startedAtEpochMs }) => startedAtEpochMs));
    const endsAtEpochMs = Math.min(...ends);
    return ends.length > 0 && endsAtEpochMs > recoveryEndsAtEpochMs
        ? Either.ofRight(endsAtEpochMs)
        : Either.ofLeft(['the pages stopped recording before the recovery phase ended']);
}

function validatePhases({ phases, networkReturnedAtEpochMs }: AlmSevereRunEvidence): readonly string[] {
    const { settled, bad, recovery } = phases;
    return [
        ...[settled, bad, recovery].some(({ startsAtEpochMs, endsAtEpochMs }) => endsAtEpochMs <= startsAtEpochMs)
            ? ['a phase ends before it starts']
            : [],
        ...settled.endsAtEpochMs === bad.startsAtEpochMs && bad.endsAtEpochMs === recovery.startsAtEpochMs
            ? []
            : ['the phases do not follow each other without a gap'],
        ...networkReturnedAtEpochMs >= bad.startsAtEpochMs && networkReturnedAtEpochMs <= recovery.endsAtEpochMs
            ? []
            : ['the network returned outside the bad phase and the recovery']
    ];
}

function validateMessageIds(streams: readonly AlmSevereStream[]): readonly string[] {
    const messageIds = streams.flatMap(({ offered }) =>
        offered.flatMap(({ outcome }) => outcome.kind === 'admitted' ? [outcome.messageId] : [])
    );
    return new Set(messageIds).size === messageIds.length ? [] : ['two sends of the run returned one message id'];
}

/** A phase past a stream's end would hold no message that was due, and read as a room with nothing to deliver. */
function validateRecoveryWithinStreams(
    { phases }: AlmSevereRunEvidence,
    streams: readonly AlmSevereStream[]
): readonly string[] {
    return streams
        .filter(({ schedule }) => schedule.endsAtEpochMs < phases.recovery.endsAtEpochMs)
        .map(({ sender, kind }) => `the ${kind} stream of ${sender} ended before the recovery phase did`);
}
