import type { ALDeliveryState } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { Either, EitherCollectors } from '@shared/resilience/Either.ts';

import {
    decodeFiniteNumber,
    decodeNonBlankText,
    decodePositiveInteger,
    decodeRecord
} from '../../../../runtime/decode-runtime-result-values.ts';
import { toPublicationWorkloadCommandPrefix } from '../../publication-workload/create-publication-workload-recipes.ts';
import type {
    AlmSevereMessageKind,
    AlmSevereOfferedMessage,
    AlmSevereSendOutcome,
    AlmSevereStream
} from '../measures/alm-severe-run-record.ts';
import { ALM_SEVERE_STREAM_INTERVALS_MS } from '../run/create-alm-severe-stream-recipes.ts';
import { ALM_SEVERE_COMMAND_RESULT_TOPIC, type AlmSeverePageEvent } from './decode-alm-severe-page-events.ts';
import { decodeAlmSevereSenderFacts, type AlmSevereSenderFacts } from './decode-alm-severe-sender-facts.ts';

export interface DecodeAlmSevereStreamsInput {
    readonly sender: string;
    /** The publisher's page, in the order it logged them. */
    readonly events: readonly AlmSeverePageEvent[];
    /** How long each of the publisher's loops was to run. */
    readonly streamWindowMs: number;
}

const STREAM_KINDS: readonly AlmSevereMessageKind[] = ['live', 'command'];
const SEND_RESULT_ID_PARTS: Readonly<Record<AlmSevereMessageKind, string>> = { live: 'frames', command: 'commands' };
/** The states a send returns in whose message the page still owes its receivers. */
const ADMITTED_STATES: readonly ALDeliveryState[] = [
    'staged',
    'pending-authority',
    'accepted',
    'queued',
    'transport-accepted',
    'acknowledged'
];
/** The state of a message its page has not decided on yet. */
const UNDECIDED_STATE: ALDeliveryState = 'submitted';

/**
 * A publisher's two streams, from the results of its sends. A stream was due from its first send on, whenever the loop
 * was meant to start. The left names every send, deadline and claim it cannot read.
 */
export function decodeAlmSevereStreams(
    input: DecodeAlmSevereStreamsInput
): Either<readonly string[], readonly AlmSevereStream[]> {
    return decodeAlmSevereSenderFacts(input.sender, input.events).flatMap(
        (issues) => Either.ofLeft(issues),
        (facts) => {
            const streams = STREAM_KINDS.map((kind) => decodeStream(input, kind, facts));
            const issues = EitherCollectors.toListFoldLefts(streams).flat();
            return issues.length > 0
                ? Either.ofLeft(issues)
                : Either.ofRight(EitherCollectors.toListFoldRights(streams));
        }
    );
}

function decodeStream(
    { sender, events, streamWindowMs }: DecodeAlmSevereStreamsInput,
    kind: AlmSevereMessageKind,
    facts: AlmSevereSenderFacts
): Either<readonly string[], AlmSevereStream> {
    const idStart = `${toPublicationWorkloadCommandPrefix('publisher')}-${SEND_RESULT_ID_PARTS[kind]}:i`;
    const sends = events
        .filter(({ topic, commandId, payload }) =>
            topic === ALM_SEVERE_COMMAND_RESULT_TOPIC && payload.kind === 'messages.send' &&
            commandId?.includes(idStart) === true
        )
        .map((event) => decodeOffered(event, idStart, facts));
    const offered = EitherCollectors.toListFoldRights(sends)
        .toSorted((left, right) => left.sequence - right.sequence);
    const sequences = new Set(offered.map(({ sequence }) => sequence));
    const issues = [
        ...EitherCollectors.toListFoldLefts(sends).flat(),
        ...(offered.length === 0 ? ['has no send, so when it was due is not known'] : []),
        ...(sequences.size === offered.length ? [] : ['has two results of one send'])
    ].map((issue) => `the ${kind} stream of ${sender} ${issue}`);
    if (issues.length > 0) {
        return Either.ofLeft(issues);
    }
    const startsAtEpochMs = offered[0].sentAtEpochMs;
    return Either.ofRight({
        sender,
        kind,
        schedule: {
            startsAtEpochMs,
            endsAtEpochMs: startsAtEpochMs + streamWindowMs,
            intervalMs: ALM_SEVERE_STREAM_INTERVALS_MS[kind]
        },
        offered
    });
}

function decodeOffered(
    { commandId, payload }: AlmSeverePageEvent,
    idStart: string,
    facts: AlmSevereSenderFacts
): Either<readonly string[], AlmSevereOfferedMessage> {
    const iteration = commandId?.split(idStart)[1].split(':')[0];
    const sequence = decodePositiveInteger(Number(iteration));
    const sentAtEpochMs = decodeFiniteNumber(payload.startedAtEpochMs);
    const outcome = decodeOutcome(payload, commandId, facts);
    if (sequence === undefined || sentAtEpochMs === undefined || outcome.right === undefined) {
        return Either.ofLeft([
            ...(sequence === undefined ? [`has a send with no iteration in its id ${commandId}`] : []),
            ...(sentAtEpochMs === undefined ? [`does not say when its send ${iteration} began`] : []),
            ...(outcome.left === undefined ? [] : [`has a send ${iteration} that ${outcome.left}`])
        ]);
    }
    return Either.ofRight({ sequence, sentAtEpochMs, outcome: outcome.right });
}

/**
 * What became of the send. Its page goes on with a message whose command gave up, or whose wait for the admission ended
 * without one, so the page's own statements come before the command's result, joined by the handle, which is the
 * command's id.
 */
function decodeOutcome(
    payload: AlmSeverePageEvent['payload'],
    commandId: string | undefined,
    { completions, admissionTimes, chargedRetries }: AlmSevereSenderFacts
): Either<string, AlmSevereSendOutcome> {
    const completion = completions.get(commandId ?? '');
    if (completion === undefined) {
        return decodeUncompletedOutcome(payload);
    }
    const { messageId, status, reason, deadlineAtEpochMs, atEpochMs } = completion;
    const isAdmitted = ADMITTED_STATES.some((state) => state === status);
    const admittedAtEpochMs = admissionTimes.get(messageId) ?? (isAdmitted ? atEpochMs : undefined);
    if (admittedAtEpochMs === undefined || !(isAdmitted || status === UNDECIDED_STATE)) {
        return Either.ofRight({ kind: 'not-admitted', reason: reason === undefined ? status : `${status}: ${reason}` });
    }
    return Either.ofRight({
        kind: 'admitted',
        messageId,
        admittedAtEpochMs,
        deadlineAtEpochMs,
        retriesCharged: chargedRetries.get(messageId) ?? 0
    });
}

/** A send whose page never ended the wait for its admission; one that returned a message is short of a statement. */
function decodeUncompletedOutcome(payload: AlmSeverePageEvent['payload']): Either<string, AlmSevereSendOutcome> {
    if (payload.ok === true) {
        const messageId = decodeNonBlankText(decodeRecord(payload.value).msgId);
        return Either.ofLeft(
            messageId === undefined ? 'returned no message id' : `states no deadline for ${messageId}`
        );
    }
    const reason = decodeNonBlankText(decodeRecord(payload.error).message);
    return reason === undefined
        ? Either.ofLeft('failed without saying why')
        : Either.ofRight({ kind: 'not-admitted', reason });
}
