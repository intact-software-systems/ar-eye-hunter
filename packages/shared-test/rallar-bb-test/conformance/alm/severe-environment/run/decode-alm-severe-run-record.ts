import { Either, EitherCollectors } from '@shared/resilience/Either.ts';

import {
    decodeNonBlankText,
    decodePositiveInteger,
    decodeRecord
} from '../../../../runtime/decode-runtime-result-values.ts';
import type { PublicationWorkloadRoomRecipes } from '../../publication-workload/create-publication-workload-recipes.ts';
import {
    PUBLICATION_WORKLOAD_COMMAND_TYPE_ID,
    PUBLICATION_WORKLOAD_FRAME_TYPE_ID
} from '../../publication-workload/to-publication-workload-payload.ts';
import type { PublicationWorkloadAgentRun } from '../../publication-workload/verdict/decode-publication-workload-agent-runs.ts';
import {
    resolvePublicationWorkloadDistinctEventRows,
    toPublicationWorkloadPageOrder
} from '../../publication-workload/verdict/resolve-publication-workload-distinct-event-rows.ts';
import { validatePublicationWorkloadEventCapture } from '../../publication-workload/verdict/validate-publication-workload-event-capture.ts';
import type {
    AlmSevereArrival,
    AlmSevereListedReading,
    AlmSevereMessageKind,
    AlmSeverePlayerRecord,
    AlmSevereRefusedDuplicate,
    AlmSevereRunRecord,
    AlmSevereStream
} from '../measures/alm-severe-run-record.ts';
import type { AlmSevereRoomReading, AlmSevereRunEvidence } from './alm-severe-run-evidence.ts';
import { ALM_SEVERE_PLAYER_ROLES, type AlmSeverePlayerRole } from './create-alm-severe-stream-recipes.ts';
import { decodeAlmSevereAgentRuns } from './decode-alm-severe-agent-runs.ts';
import { decodeAlmSevereConnection, type AlmSevereConnection } from './decode-alm-severe-connection.ts';
import { decodeAlmSeverePageEvents, type AlmSeverePageEvent } from './decode-alm-severe-page-events.ts';
import { decodeAlmSevereStreams } from './decode-alm-severe-streams.ts';

export interface DecodeAlmSevereRunRecordInput {
    readonly evidence: AlmSevereRunEvidence;
    /** The recipes the run gave its pages. */
    readonly room: PublicationWorkloadRoomRecipes;
    /** How long each publisher's loops were to run. */
    readonly streamWindowMs: number;
}

/** A player's page: its events in the order it logged them, and the connection they tell of. */
interface PlayerPage extends AlmSevereConnection {
    readonly playerId: AlmSeverePlayerRole;
    readonly events: readonly AlmSeverePageEvent[];
}

/** One admitted message of the run, which arrivals and refused copies are held to. */
interface AdmittedMessage {
    readonly sender: string;
    readonly kind: AlmSevereMessageKind;
    readonly sequence: number;
}

const PUBLISHERS: readonly AlmSeverePlayerRole[] = ['publisher', 'joining-publisher'];
const KINDS_BY_TYPE_ID: ReadonlyMap<string, AlmSevereMessageKind> = new Map([
    [PUBLICATION_WORKLOAD_FRAME_TYPE_ID, 'live'],
    [PUBLICATION_WORKLOAD_COMMAND_TYPE_ID, 'command']
]);
const ARRIVAL_TOPICS: readonly string[] = ['rallar.browser.ws.message', 'rallar.browser.messages.rtc.message'];

/**
 * The run as the measures read it. The left names everything the evidence does not settle: a journal short of an event,
 * a row that cannot be read, or a guarantee of the record that does not hold.
 */
export function decodeAlmSevereRunRecord(
    { evidence, room, streamWindowMs }: DecodeAlmSevereRunRecordInput
): Either<readonly string[], AlmSevereRunRecord> {
    const distinct = resolvePublicationWorkloadDistinctEventRows(evidence.eventRows);
    const events = decodeAlmSeverePageEvents(toPublicationWorkloadPageOrder(distinct.eventRows));
    const agentRuns = decodeAlmSevereAgentRuns(Object.values(evidence.agentIds), events);
    const recordEnd = agentRuns.flatMap<readonly string[], number>(
        (issues) => Either.ofLeft(issues),
        (runs) => decodeRecordEnd(runs, evidence.phases.recovery.endsAtEpochMs)
    );
    const captureIssues = [
        ...distinct.issues,
        ...validatePhases(evidence),
        ...(recordEnd.left ?? []),
        ...validatePublicationWorkloadEventCapture([room], agentRuns.right ?? [], distinct.eventRows)
    ];
    if (captureIssues.length > 0 || recordEnd.right === undefined) {
        return Either.ofLeft(captureIssues);
    }
    const recordEndsAtEpochMs = recordEnd.right;
    const pages = ALM_SEVERE_PLAYER_ROLES.map((playerId) =>
        decodePage(evidence, events, { playerId, recordEndsAtEpochMs })
    );
    const decodedPages = EitherCollectors.toListFoldRights(pages);
    const streams = PUBLISHERS.map((sender) =>
        decodeAlmSevereStreams({ sender, events: toPlayerEvents(evidence, events, sender), streamWindowMs })
    );
    const decodedStreams = EitherCollectors.toListFoldRights(streams).flat();
    const messages = toAdmittedMessages(decodedStreams);
    const players = decodedPages.map((page) =>
        decodePlayer(page, { evidence, pages: decodedPages, messages, recordEndsAtEpochMs })
    );
    const pageIssues = [
        ...EitherCollectors.toListFoldLefts(pages).flat(),
        ...EitherCollectors.toListFoldLefts(streams).flat()
    ];
    const issues = pageIssues.length > 0 ? pageIssues : [
        ...validateMessageIds(decodedStreams),
        ...validateRecoveryWithinStreams(evidence, decodedStreams),
        ...EitherCollectors.toListFoldLefts(players).flat()
    ];
    if (issues.length > 0) {
        return Either.ofLeft(issues);
    }
    return Either.ofRight({
        phases: {
            ...evidence.phases,
            tail: { startsAtEpochMs: evidence.phases.recovery.endsAtEpochMs, endsAtEpochMs: recordEndsAtEpochMs }
        },
        networkReturnedAtEpochMs: evidence.networkReturnedAtEpochMs,
        streams: decodedStreams,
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

function toPlayerEvents(
    { agentIds }: AlmSevereRunEvidence,
    events: readonly AlmSeverePageEvent[],
    playerId: AlmSeverePlayerRole
): readonly AlmSeverePageEvent[] {
    return events.filter(({ agentId }) => agentId === agentIds[playerId]);
}

function decodePage(
    evidence: AlmSevereRunEvidence,
    allEvents: readonly AlmSeverePageEvent[],
    { playerId, recordEndsAtEpochMs }: Readonly<{ playerId: AlmSeverePlayerRole; recordEndsAtEpochMs: number; }>
): Either<readonly string[], PlayerPage> {
    const events = toPlayerEvents(evidence, allEvents, playerId);
    return decodeAlmSevereConnection({ playerId, events, recordEndsAtEpochMs })
        .mapRight((connection) => ({ ...connection, playerId, events }));
}

function toAdmittedMessages(streams: readonly AlmSevereStream[]): ReadonlyMap<string, AdmittedMessage> {
    return new Map(
        streams.flatMap(({ sender, kind, offered }) =>
            offered.flatMap(({ sequence, outcome }) =>
                outcome.kind === 'admitted' ? [[outcome.messageId, { sender, kind, sequence }] as const] : []
            )
        )
    );
}

interface PlayerContext {
    readonly evidence: AlmSevereRunEvidence;
    readonly pages: readonly PlayerPage[];
    readonly messages: ReadonlyMap<string, AdmittedMessage>;
    readonly recordEndsAtEpochMs: number;
}

function decodePlayer(page: PlayerPage, context: PlayerContext): Either<readonly string[], AlmSeverePlayerRecord> {
    const events = page.events.filter(({ atEpochMs }) => atEpochMs < context.recordEndsAtEpochMs);
    const arrivals = events
        .filter(({ topic, data }) => ARRIVAL_TOPICS.includes(topic) && KINDS_BY_TYPE_ID.has(String(data.typeId)))
        .map((event) => decodeArrival(page, event, context));
    // A server echoes a WS sender's own message to it, which its page refuses as a duplicate: a copy it never needed.
    const refusals = events
        .filter(({ topic, data }) =>
            topic === 'rallar.browser.alm.inbound_diagnostics' && data.kind === 'admission-outcome' &&
            data.reason === 'duplicate' && KINDS_BY_TYPE_ID.has(String(data.typeId)) &&
            context.messages.get(String(data.msgId))?.sender !== page.playerId
        )
        .map((event) => decodeRefusal(page, event, context));
    const issues = [...EitherCollectors.toListFoldLefts(arrivals), ...EitherCollectors.toListFoldLefts(refusals)];
    if (issues.length > 0) {
        return Either.ofLeft(issues);
    }
    return Either.ofRight({
        playerId: page.playerId,
        connected: page.connected,
        listedReadings: context.evidence.roomReadings
            .filter(({ atEpochMs }) => atEpochMs < context.recordEndsAtEpochMs)
            .map((reading) => toListedReading(reading, page.sessionId)),
        arrivals: EitherCollectors.toListFoldRights(arrivals),
        refusedDuplicates: EitherCollectors.toListFoldRights(refusals),
        disconnections: page.disconnections
    });
}

function toListedReading({ atEpochMs, answer }: AlmSevereRoomReading, sessionId: string): AlmSevereListedReading {
    return {
        atEpochMs,
        answer: answer.fold<AlmSevereListedReading['answer']>(
            () => 'failed',
            (sessionIds) => sessionIds.includes(sessionId) ? 'listed' : 'not-listed'
        )
    };
}

/** Held to the message its sender admitted: another player's, of the arrival's own kind and place in its stream. */
function decodeArrival(
    { playerId }: PlayerPage,
    { atEpochMs, data, payload }: AlmSeverePageEvent,
    { pages, messages }: PlayerContext
): Either<string, AlmSevereArrival> {
    const messageId = decodeNonBlankText(data.msgId);
    const sequence = decodePositiveInteger(decodeRecord(data.payload).seq);
    const sender = pages.find(({ sessionId }) => sessionId === payload.senderId)?.playerId;
    const kind = KINDS_BY_TYPE_ID.get(String(data.typeId));
    const message = messageId === undefined ? undefined : messages.get(messageId);
    if (
        messageId === undefined || message === undefined || sender === playerId || sender !== message.sender ||
        kind !== message.kind || sequence !== message.sequence
    ) {
        return Either.ofLeft(
            `the arrival of ${messageId} at ${playerId} at ${atEpochMs}, ${kind} ${sequence} of ${sender}, is no ` +
                'admitted message of another player'
        );
    }
    return Either.ofRight({ messageId, ...message, atEpochMs });
}

function decodeRefusal(
    { playerId }: PlayerPage,
    { atEpochMs, data }: AlmSeverePageEvent,
    { messages }: PlayerContext
): Either<string, AlmSevereRefusedDuplicate> {
    const messageId = decodeNonBlankText(data.msgId);
    return messageId === undefined || !messages.has(messageId)
        ? Either.ofLeft(
            `the copy of ${messageId} that ${playerId} refused at ${atEpochMs} is of no admitted message of the run`
        )
        : Either.ofRight({ messageId, atEpochMs });
}
