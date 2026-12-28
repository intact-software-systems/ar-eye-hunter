import {
    decodeALOutboundSendEffectId,
    resolveALOutboundAttemptDispatchKind
} from '@shared/alm/outbound/attempt-identity/al-outbound-attempt-identity.ts';
import { Either, EitherCollectors } from '@shared/resilience/Either.ts';

import {
    decodeFiniteNumber,
    decodeNonBlankText,
    decodeRecord
} from '../../../../runtime/decode-runtime-result-values.ts';
import type { AlmSeverePageEvent } from './decode-alm-severe-page-events.ts';

/** What a publisher's page states of its messages beside the results of its sends. */
export interface AlmSevereSenderFacts {
    /** By the handle of the send. */
    readonly completions: ReadonlyMap<string, AlmSevereSendCompletion>;
    /** When the outbound runtime took each message in, by message id. */
    readonly admissionTimes: ReadonlyMap<string, number>;
    /** By message id; a message without one has none. */
    readonly chargedRetries: ReadonlyMap<string, number>;
}

/** The end of the page's wait for the admission of one message, which can come after the send's command gave up. */
export interface AlmSevereSendCompletion {
    readonly messageId: string;
    /** The message's state at that time. */
    readonly status: string;
    readonly reason: string | undefined;
    readonly deadlineAtEpochMs: number;
    readonly atEpochMs: number;
}

const OUTBOUND_TOPIC = 'rallar.browser.alm.outbound_diagnostics';

/** The page's events in the order it logged them. The left names every statement and claim it cannot read. */
export function decodeAlmSevereSenderFacts(
    sender: string,
    events: readonly AlmSeverePageEvent[]
): Either<readonly string[], AlmSevereSenderFacts> {
    const completions = decodeCompletions(sender, events);
    const chargedRetries = decodeReceiptTimeoutResends(sender, events);
    if (completions.right === undefined || chargedRetries.right === undefined) {
        return Either.ofLeft([...(completions.left ?? []), ...(chargedRetries.left ?? [])]);
    }
    return Either.ofRight({
        completions: completions.right,
        admissionTimes: toAdmissionTimes(events),
        chargedRetries: chargedRetries.right
    });
}

function decodeCompletions(
    sender: string,
    events: readonly AlmSeverePageEvent[]
): Either<readonly string[], ReadonlyMap<string, AlmSevereSendCompletion>> {
    const completions = events
        .filter(({ topic }) => topic === 'rallar.browser.messages.send_completed')
        .map(({ data, atEpochMs }) => {
            const handleId = decodeNonBlankText(data.handleId);
            const messageId = decodeNonBlankText(data.msgId);
            const status = decodeNonBlankText(data.status);
            // Every message of the profile states a lifetime, so one without a deadline is one the page did not state.
            const deadlineAtEpochMs = decodeFiniteNumber(data.expiresAtMs);
            return handleId === undefined || messageId === undefined || status === undefined ||
                    deadlineAtEpochMs === undefined
                ? Either.ofLeft<string, readonly [string, AlmSevereSendCompletion]>(
                    `the send ${sender} completed at ${atEpochMs} does not state its handle, message id, state and deadline`
                )
                : Either.ofRight<string, readonly [string, AlmSevereSendCompletion]>([handleId, {
                    messageId,
                    status,
                    reason: decodeNonBlankText(data.reason),
                    deadlineAtEpochMs,
                    atEpochMs
                }]);
        });
    const issues = EitherCollectors.toListFoldLefts(completions);
    return issues.length > 0
        ? Either.ofLeft(issues)
        : Either.ofRight(new Map(EitherCollectors.toListFoldRights(completions)));
}

/** A live message is admitted as its lane stages it, and a command as its bundle commits; the first statement counts. */
function toAdmissionTimes(events: readonly AlmSeverePageEvent[]): ReadonlyMap<string, number> {
    const admissions = events.flatMap(({ topic, data, atEpochMs }) => {
        const messageId = decodeNonBlankText(data.msgId);
        const isStaged = data.kind === 'publication-staging' && data.outcome === 'staged';
        const isCommitted = data.kind === 'commit-phases' && data.commitOutcome === 'committed';
        return topic === OUTBOUND_TOPIC && (isStaged || isCommitted) && messageId !== undefined
            ? [[messageId, atEpochMs] as const]
            : [];
    });
    // A map keeps the last entry of a key.
    return new Map(admissions.toReversed());
}

/**
 * The retries of each message that an ended receipt wait charged. A work batch names every claim it ran, and a send's claim
 * names its message and its attempt: the copies of one attempt to several peers share the attempt, so each attempt
 * counts once. An attempt that found its message ended or expired completes too, without a copy, and counts here.
 */
function decodeReceiptTimeoutResends(
    sender: string,
    events: readonly AlmSeverePageEvent[]
): Either<readonly string[], ReadonlyMap<string, number>> {
    const batches = events.filter(({ topic, data }) => topic === OUTBOUND_TOPIC && data.kind === 'effect-drain');
    if (batches.length === 0) {
        return Either.ofLeft([`the page of ${sender} recorded no outbound work batch, so its retries are not known`]);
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
