import { Either, EitherCollectors } from '@shared/resilience/Either.ts';

import {
    decodeNonBlankText,
    decodePositiveInteger,
    decodeRecord
} from '../../../../runtime/decode-runtime-result-values.ts';
import {
    PUBLICATION_WORKLOAD_COMMAND_TYPE_ID,
    PUBLICATION_WORKLOAD_FRAME_TYPE_ID
} from '../../publication-workload/to-publication-workload-payload.ts';
import type {
    AlmSevereArrival,
    AlmSevereListedReading,
    AlmSevereMessageKind,
    AlmSeverePlayerRecord,
    AlmSevereRefusal,
    AlmSevereStream
} from '../measures/alm-severe-run-record.ts';
import type { AlmSevereRoomReading } from '../run/alm-severe-run-evidence.ts';
import type { AlmSeverePlayerRole } from '../run/create-alm-severe-stream-recipes.ts';
import type { AlmSevereConnection } from './decode-alm-severe-connection.ts';
import { ALM_SEVERE_INBOUND_TOPIC, type AlmSeverePageEvent } from './decode-alm-severe-page-events.ts';

/** A player's page: its events in the order it logged them, and the connection they tell of. */
export interface AlmSeverePlayerPage extends AlmSevereConnection {
    readonly playerId: AlmSeverePlayerRole;
    readonly events: readonly AlmSeverePageEvent[];
}

/** What a player's events are held to: the pages and the messages of the whole run. */
export interface AlmSevereRunContext {
    readonly pages: readonly AlmSeverePlayerPage[];
    readonly messages: ReadonlyMap<string, AlmSevereAdmittedMessage>;
    readonly roomReadings: readonly AlmSevereRoomReading[];
    readonly recordEndsAtEpochMs: number;
}

/** One message a sender's page admitted, by its message id. */
export interface AlmSevereAdmittedMessage {
    readonly sender: string;
    readonly kind: AlmSevereMessageKind;
    readonly sequence: number;
}

/** What a page's inbound admission decided of one copy of a message of the run. */
interface InboundDecision extends AlmSevereRefusal {
    readonly outcome: string | undefined;
}

const KINDS_BY_TYPE_ID: ReadonlyMap<string, AlmSevereMessageKind> = new Map([
    [PUBLICATION_WORKLOAD_FRAME_TYPE_ID, 'live'],
    [PUBLICATION_WORKLOAD_COMMAND_TYPE_ID, 'command']
]);
const ARRIVAL_TOPICS: readonly string[] = ['rallar.browser.ws.message', 'rallar.browser.messages.rtc.message'];
/** `pending` is a message the page keeps until it can decide. */
const TAKEN_IN_OUTCOMES: readonly string[] = ['committed', 'pending'];
const DUPLICATE_REASON = 'duplicate';

export function toAlmSevereAdmittedMessages(
    streams: readonly AlmSevereStream[]
): ReadonlyMap<string, AlmSevereAdmittedMessage> {
    return new Map(
        streams.flatMap(({ sender, kind, offered }) =>
            offered.flatMap(({ sequence, outcome }) =>
                outcome.kind === 'admitted' ? [[outcome.messageId, { sender, kind, sequence }] as const] : []
            )
        )
    );
}

/** The left names every arrival and decision on a copy that is of no admitted message of the run. */
export function decodeAlmSeverePlayer(
    page: AlmSeverePlayerPage,
    run: AlmSevereRunContext
): Either<readonly string[], AlmSeverePlayerRecord> {
    const events = page.events.filter(({ atEpochMs }) => atEpochMs < run.recordEndsAtEpochMs);
    const arrivals = events
        .filter(({ topic, data }) => ARRIVAL_TOPICS.includes(topic) && KINDS_BY_TYPE_ID.has(String(data.typeId)))
        .map((event) => decodeArrival(page, event, run));
    // A server echoes a WS sender's own message to it, which its page refuses as a duplicate: a copy it never needed.
    const decisions = events
        .filter(({ topic, data }) =>
            topic === ALM_SEVERE_INBOUND_TOPIC && data.kind === 'admission-outcome' &&
            KINDS_BY_TYPE_ID.has(String(data.typeId)) &&
            run.messages.get(String(data.msgId))?.sender !== page.playerId
        )
        .map((event) => decodeInboundDecision(page, event, run));
    const issues = [...EitherCollectors.toListFoldLefts(arrivals), ...EitherCollectors.toListFoldLefts(decisions)];
    if (issues.length > 0) {
        return Either.ofLeft(issues);
    }
    const arrived = EitherCollectors.toListFoldRights(arrivals);
    return Either.ofRight({
        playerId: page.playerId,
        connected: page.connected,
        listedReadings: run.roomReadings
            .filter(({ atEpochMs }) => atEpochMs < run.recordEndsAtEpochMs)
            .map((reading) => toListedReading(reading, page.sessionId)),
        arrivals: arrived,
        ...toUndeliveredCopies(EitherCollectors.toListFoldRights(decisions), arrived),
        disconnections: page.disconnections
    });
}

function toUndeliveredCopies(
    decisions: readonly InboundDecision[],
    arrivals: readonly AlmSevereArrival[]
): Pick<AlmSeverePlayerRecord, 'refusedDuplicates' | 'refusals' | 'keptBack'> {
    const arrivedIds = new Set(arrivals.map(({ messageId }) => messageId));
    const isTakenIn = ({ outcome }: InboundDecision): boolean => TAKEN_IN_OUTCOMES.includes(String(outcome));
    const refused = decisions.filter((decision) => !isTakenIn(decision));
    return {
        refusedDuplicates: refused
            .filter(({ reason }) => reason === DUPLICATE_REASON)
            .map(({ messageId, atEpochMs }) => ({ messageId, atEpochMs })),
        refusals: refused
            .filter(({ reason }) => reason !== DUPLICATE_REASON)
            .map(({ messageId, atEpochMs, reason }) => ({ messageId, atEpochMs, reason })),
        keptBack: decisions
            .filter((decision) => isTakenIn(decision) && !arrivedIds.has(decision.messageId))
            .map(({ messageId, atEpochMs }) => ({ messageId, atEpochMs }))
    };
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
    { playerId }: AlmSeverePlayerPage,
    { atEpochMs, data, payload }: AlmSeverePageEvent,
    { pages, messages }: AlmSevereRunContext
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

function decodeInboundDecision(
    { playerId }: AlmSeverePlayerPage,
    { atEpochMs, data }: AlmSeverePageEvent,
    { messages }: AlmSevereRunContext
): Either<string, InboundDecision> {
    const messageId = decodeNonBlankText(data.msgId);
    const reason = decodeNonBlankText(data.reason);
    return messageId === undefined || reason === undefined || !messages.has(messageId)
        ? Either.ofLeft(
            `the copy of ${messageId} that ${playerId} decided on at ${atEpochMs}, ${reason}, is of no admitted ` +
                'message of the run'
        )
        : Either.ofRight({ messageId, atEpochMs, reason, outcome: decodeNonBlankText(data.outcome) });
}
