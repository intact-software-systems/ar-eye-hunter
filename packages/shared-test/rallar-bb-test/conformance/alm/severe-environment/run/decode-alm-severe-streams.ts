import type { ALDeliveryState } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import {
    decodeALOutboundSendEffectId,
    resolveALOutboundAttemptDispatchKind
} from '@shared/alm/outbound/attempt-identity/al-outbound-attempt-identity.ts';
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
import { ALM_SEVERE_STREAM_INTERVALS_MS } from './create-alm-severe-stream-recipes.ts';
import type { AlmSeverePageEvent } from './decode-alm-severe-page-events.ts';

export interface DecodeAlmSevereStreamsInput {
    readonly sender: string;
    /** The publisher's page, in the order it logged them. */
    readonly events: readonly AlmSeverePageEvent[];
    /** How long each of the publisher's loops was to run. */
    readonly streamWindowMs: number;
}

/** What the page's other events say of its messages, by message id. */
interface MessageFacts {
    readonly deadlines: ReadonlyMap<string, number>;
    readonly resends: ReadonlyMap<string, number>;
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

/**
 * A publisher's two streams, from the results of its sends. A stream was due from its first send on, whenever the loop
 * was meant to start. The left names every send, deadline and claim it cannot read.
 */
export function decodeAlmSevereStreams(
    input: DecodeAlmSevereStreamsInput
): Either<readonly string[], readonly AlmSevereStream[]> {
    const deadlines = decodeDeadlines(input);
    const resends = decodeReceiptTimeoutResends(input);
    const facts: MessageFacts = { deadlines: deadlines.right ?? new Map(), resends: resends.right ?? new Map() };
    const streams = STREAM_KINDS.map((kind) => decodeStream(input, kind, facts));
    const issues = [
        ...(deadlines.left ?? []),
        ...(resends.left ?? []),
        ...EitherCollectors.toListFoldLefts(streams).flat()
    ];
    return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight(EitherCollectors.toListFoldRights(streams));
}

function decodeStream(
    { sender, events, streamWindowMs }: DecodeAlmSevereStreamsInput,
    kind: AlmSevereMessageKind,
    facts: MessageFacts
): Either<readonly string[], AlmSevereStream> {
    const idStart = `${toPublicationWorkloadCommandPrefix('publisher')}-${SEND_RESULT_ID_PARTS[kind]}:i`;
    const sends = events
        .filter(({ topic, commandId, payload }) =>
            topic === 'rallar.bb.command.result' && payload.kind === 'messages.send' &&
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
    facts: MessageFacts
): Either<readonly string[], AlmSevereOfferedMessage> {
    const iteration = commandId?.split(idStart)[1].split(':')[0];
    const sequence = decodePositiveInteger(Number(iteration));
    const sentAtEpochMs = decodeFiniteNumber(payload.startedAtEpochMs);
    const outcome = decodeOutcome(payload, facts);
    if (sequence === undefined || sentAtEpochMs === undefined || outcome.right === undefined) {
        return Either.ofLeft([
            ...(sequence === undefined ? [`has a send with no iteration in its id ${commandId}`] : []),
            ...(sentAtEpochMs === undefined ? [`does not say when its send ${iteration} began`] : []),
            ...(outcome.left === undefined ? [] : [`has a send ${iteration} that ${outcome.left}`])
        ]);
    }
    return Either.ofRight({ sequence, sentAtEpochMs, outcome: outcome.right });
}

function decodeOutcome(
    payload: AlmSeverePageEvent['payload'],
    { deadlines, resends }: MessageFacts
): Either<string, AlmSevereSendOutcome> {
    if (payload.ok !== true) {
        const reason = decodeNonBlankText(decodeRecord(payload.error).message);
        return reason === undefined
            ? Either.ofLeft('failed without saying why')
            : Either.ofRight({ kind: 'not-admitted', reason });
    }
    const value = decodeRecord(payload.value);
    const status = decodeNonBlankText(value.status);
    if (status === undefined) {
        return Either.ofLeft('returned without a state');
    }
    if (!ADMITTED_STATES.some((state) => state === status)) {
        const reason = decodeNonBlankText(value.reason);
        return Either.ofRight({ kind: 'not-admitted', reason: reason === undefined ? status : `${status}: ${reason}` });
    }
    const messageId = decodeNonBlankText(value.msgId);
    // Every message of the profile states a lifetime, so one without a deadline is one the page did not state.
    const deadlineAtEpochMs = messageId === undefined ? undefined : deadlines.get(messageId);
    return messageId === undefined || deadlineAtEpochMs === undefined
        ? Either.ofLeft(messageId === undefined ? 'returned no message id' : `states no deadline for ${messageId}`)
        : Either.ofRight({
            kind: 'admitted',
            messageId,
            deadlineAtEpochMs,
            resendsAfterReceiptTimeout: resends.get(messageId) ?? 0
        });
}

function decodeDeadlines(
    { sender, events }: DecodeAlmSevereStreamsInput
): Either<readonly string[], ReadonlyMap<string, number>> {
    const deadlines = events
        .filter(({ topic }) => topic === 'rallar.browser.messages.send_completed')
        .map(({ data, atEpochMs }) => {
            const messageId = decodeNonBlankText(data.msgId);
            const deadline = decodeFiniteNumber(data.expiresAtMs);
            return messageId === undefined || deadline === undefined
                ? Either.ofLeft<string, readonly [string, number]>(
                    `the send ${sender} completed at ${atEpochMs} states no message id with a deadline`
                )
                : Either.ofRight<string, readonly [string, number]>([messageId, deadline]);
        });
    const issues = EitherCollectors.toListFoldLefts(deadlines);
    return issues.length > 0
        ? Either.ofLeft(issues)
        : Either.ofRight(new Map(EitherCollectors.toListFoldRights(deadlines)));
}

/**
 * The resends of each message that an ended receipt wait made. A work batch names every claim it ran, and a send's claim
 * names its message and its attempt: the copies of one attempt to several peers share the attempt, so each attempt
 * counts once. An attempt that found its message ended or expired completes too, without a copy, and counts here.
 */
function decodeReceiptTimeoutResends(
    { sender, events }: DecodeAlmSevereStreamsInput
): Either<readonly string[], ReadonlyMap<string, number>> {
    const batches = events.filter(({ topic, data }) =>
        topic === 'rallar.browser.alm.outbound_diagnostics' && data.kind === 'effect-drain'
    );
    if (batches.length === 0) {
        return Either.ofLeft([`the page of ${sender} recorded no outbound work batch, so its resends are not known`]);
    }
    const claims = batches.flatMap(({ data, atEpochMs }) =>
        Array.isArray(data.claims) ? data.claims.map(decodeRecord) : [{ unreadableBatchAtEpochMs: atEpochMs }]
    );
    const unread = claims.filter(({ effectId }) => typeof effectId !== 'string');
    if (unread.length > 0) {
        return Either.ofLeft([`${unread.length} claims of the outbound work batches of ${sender} name no effect`]);
    }
    const attempts = claims
        .filter(({ payloadKind, outcome }) => payloadKind === 'send-prepared' && outcome === 'completed')
        .flatMap(({ effectId }) => decodeALOutboundSendEffectId(String(effectId)).right ?? [])
        .filter(({ attemptIdentity }) =>
            resolveALOutboundAttemptDispatchKind(attemptIdentity) === 'receipt-timeout-resend'
        );
    return Either.ofRight(
        new Map(
            [...Map.groupBy(attempts, ({ msgId }) => msgId)].map(([msgId, resent]) => [
                msgId,
                new Set(resent.map(({ attemptIdentity }) => attemptIdentity)).size
            ])
        )
    );
}
