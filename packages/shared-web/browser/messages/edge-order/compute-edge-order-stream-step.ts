import type {
    EdgeOrderHeldMessage,
    EdgeOrderReceivedStream
} from '@shared-web/browser/messages/edge-order/edge-order-received-stream.ts';
import type { EdgeOrderReceiverLimits } from '@shared-web/browser/messages/edge-order/edge-order-receiver-limits.ts';
import type { RallarMessageOrderGapReason } from '@shared-web/browser/messages/rallar-message-contracts.ts';

/**
 * What a stream does next. `hand-over` and `expire` both take the message at the stream's next position: `expire`
 * gives it up, because it is past its own deadline at `decidedAtMs`. `start` and `skip` both continue the stream at
 * `nextPosition`; `skip` also gives up the positions from `fromPosition` up to it. Each step a port is told of states
 * the instant it was decided for.
 */
export type EdgeOrderStreamStep<Message> =
    | { readonly kind: 'rest'; }
    | { readonly kind: 'wait'; readonly untilMs: number; }
    | { readonly kind: 'hand-over'; readonly held: EdgeOrderHeldMessage<Message>; readonly decidedAtMs: number; }
    | { readonly kind: 'expire'; readonly held: EdgeOrderHeldMessage<Message>; readonly decidedAtMs: number; }
    | { readonly kind: 'start'; readonly nextPosition: number; }
    | {
        readonly kind: 'skip';
        readonly fromPosition: number;
        readonly nextPosition: number;
        readonly reason: RallarMessageOrderGapReason;
        readonly decidedAtMs: number;
    };

/** When the stream must stop holding its lowest message whatever is still missing, and why. */
interface EdgeOrderHeldRelease {
    readonly atMs: number;
    readonly reason: RallarMessageOrderGapReason;
}

interface EdgeOrderHoldingStream<Message> {
    readonly stream: Readonly<EdgeOrderReceivedStream<Message>>;
    readonly lowest: EdgeOrderHeldMessage<Message>;
    readonly release: EdgeOrderHeldRelease;
    readonly atMs: number;
}

/**
 * A message is expired from its deadline on, so a wait its own deadline ends is planned to end this long before it:
 * the last instant at which the message can still be handed over.
 */
const HAND_OVER_LEAD_MS = 1;

/** A message is expired from its deadline on. */
export function isEdgeOrderExpiredAt(expiresAtMs: number, atMs: number): boolean {
    return expiresAtMs <= atMs;
}

/**
 * The step decided for the instant `atMs`: the instant a wake of the stream was planned for, or now. A wake that runs
 * late is decided for its planned instant, so it gives what an on-time wake would have given. A message is never
 * decided for an instant before it arrived.
 */
export function computeEdgeOrderStreamStep<Message>(
    stream: Readonly<EdgeOrderReceivedStream<Message>>,
    atMs: number,
    limits: EdgeOrderReceiverLimits
): EdgeOrderStreamStep<Message> {
    const next = stream.nextPosition === undefined ? undefined : stream.held.get(stream.nextPosition);
    if (next !== undefined) {
        const decidedAtMs = Math.max(atMs, next.heldSinceMs);
        return isEdgeOrderExpiredAt(next.expiresAtMs, decidedAtMs)
            ? { kind: 'expire', held: next, decidedAtMs }
            : { kind: 'hand-over', held: next, decidedAtMs };
    }
    const lowest = resolveLowestHeld(stream.held);
    const endedSkip = computeEndedSkip(stream, lowest, atMs);
    if (endedSkip !== undefined) {
        return endedSkip;
    }
    if (lowest === undefined) {
        return { kind: 'rest' };
    }
    const holding = { stream, lowest, release: computeHeldRelease(stream, limits), atMs };
    return stream.nextPosition === undefined
        ? computeEntryStep(holding)
        : computeGapStep(holding, stream.nextPosition);
}

/**
 * The skip past the positions from the stream's next one up that the sender has said are over; absent when it said
 * none, or while the stream is entering.
 */
function computeEndedSkip<Message>(
    stream: Readonly<EdgeOrderReceivedStream<Message>>,
    lowest: EdgeOrderHeldMessage<Message> | undefined,
    atMs: number
): EdgeOrderStreamStep<Message> | undefined {
    const { nextPosition } = stream;
    if (nextPosition === undefined) {
        return undefined;
    }
    const firstOpenPosition = computeFirstOpenPosition(stream, nextPosition);
    if (firstOpenPosition === nextPosition) {
        return undefined;
    }
    return {
        kind: 'skip',
        fromPosition: nextPosition,
        // A held message is never passed: a send cancelled after a copy of it arrived is still handed over.
        nextPosition: Math.min(firstOpenPosition, lowest?.stamp.position ?? firstOpenPosition),
        reason: 'ended-at-sender',
        decidedAtMs: atMs
    };
}

/**
 * The first position from `fromPosition` up that the sender has not said is over: every position below the highest
 * `lowestOpenPosition` it stated has ended, and so has every hole the stamp of a held message states.
 */
function computeFirstOpenPosition<Message>(
    stream: Readonly<EdgeOrderReceivedStream<Message>>,
    fromPosition: number
): number {
    const holes = [...stream.held.values()]
        .flatMap((held) => held.stamp.holes)
        .sort((left, right) => left[0] - right[0]);
    let firstOpenPosition = Math.max(fromPosition, stream.endedBelowPosition);
    for (const [fromHole, toHole] of holes) {
        if (fromHole > firstOpenPosition) {
            break;
        }
        firstOpenPosition = Math.max(firstOpenPosition, toHole + 1);
    }
    return firstOpenPosition;
}

function computeEntryStep<Message>(holding: EdgeOrderHoldingStream<Message>): EdgeOrderStreamStep<Message> {
    const { stream, lowest, atMs } = holding;
    const entryEndsAtMs = Math.min(
        stream.firstSeenAtMs + stream.waits.orderEntryWindowMs,
        lowest.stamp.earlierCanArriveUntilMs ?? atMs,
        holding.release.atMs
    );
    return entryEndsAtMs > atMs && lowest.stamp.position > stream.endedBelowPosition
        ? { kind: 'wait', untilMs: entryEndsAtMs }
        : { kind: 'start', nextPosition: lowest.stamp.position };
}

function computeGapStep<Message>(
    holding: EdgeOrderHoldingStream<Message>,
    fromPosition: number
): EdgeOrderStreamStep<Message> {
    const arrivalEnd: EdgeOrderHeldRelease = {
        atMs: holding.lowest.stamp.earlierCanArriveUntilMs ?? holding.atMs,
        reason: 'cannot-arrive'
    };
    const waitEnd = holding.release.atMs < arrivalEnd.atMs ? holding.release : arrivalEnd;
    return waitEnd.atMs > holding.atMs
        ? { kind: 'wait', untilMs: waitEnd.atMs }
        : {
            kind: 'skip',
            fromPosition,
            nextPosition: holding.lowest.stamp.position,
            reason: waitEnd.reason,
            decidedAtMs: holding.atMs
        };
}

function computeHeldRelease<Message>(
    stream: Readonly<EdgeOrderReceivedStream<Message>>,
    limits: EdgeOrderReceiverLimits
): EdgeOrderHeldRelease {
    const pastCapReason = resolvePastCapReason(stream, limits);
    if (pastCapReason !== undefined) {
        return { atMs: Number.NEGATIVE_INFINITY, reason: pastCapReason };
    }
    let earliest: EdgeOrderHeldRelease = { atMs: Number.POSITIVE_INFINITY, reason: 'held-message-deadline' };
    for (const held of stream.held.values()) {
        const release = computeHeldMessageRelease(held, stream.waits.orderGapWaitMs);
        if (release.atMs < earliest.atMs) {
            earliest = release;
        }
    }
    return earliest;
}

function computeHeldMessageRelease<Message>(
    held: EdgeOrderHeldMessage<Message>,
    orderGapWaitMs: number | undefined
): EdgeOrderHeldRelease {
    const deadlineAtMs = held.expiresAtMs - HAND_OVER_LEAD_MS;
    const capAtMs = orderGapWaitMs === undefined ? Number.POSITIVE_INFINITY : held.heldSinceMs + orderGapWaitMs;
    return capAtMs < deadlineAtMs
        ? { atMs: capAtMs, reason: 'channel-wait-cap' }
        : { atMs: deadlineAtMs, reason: 'held-message-deadline' };
}

function resolvePastCapReason<Message>(
    stream: Readonly<EdgeOrderReceivedStream<Message>>,
    limits: EdgeOrderReceiverLimits
): RallarMessageOrderGapReason | undefined {
    if (stream.forgotten) {
        return 'stream-cap';
    }
    if (stream.held.size > limits.maxHeldMessagesPerStream) {
        return 'held-message-cap';
    }
    return stream.heldBytes > limits.maxHeldBytesPerStream ? 'held-byte-cap' : undefined;
}

function resolveLowestHeld<Message>(
    held: ReadonlyMap<number, EdgeOrderHeldMessage<Message>>
): EdgeOrderHeldMessage<Message> | undefined {
    let lowest: EdgeOrderHeldMessage<Message> | undefined;
    for (const candidate of held.values()) {
        if (lowest === undefined || candidate.stamp.position < lowest.stamp.position) {
            lowest = candidate;
        }
    }
    return lowest;
}
