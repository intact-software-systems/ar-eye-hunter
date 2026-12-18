import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import { isSameALInboundMessage, type ALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import type { ALInboundResolvedDeliverySnapshot } from '../al-inbound-ordering-validation.ts';
import type { ALInboundOrderingSkipReason } from './al-inbound-ordering-skip.ts';
import { toALSessionNotice, type ALSessionConversation, type ALSessionNotice } from './al-session-conversation.ts';
import { toALSessionNoticesAdded } from './al-session-notices.ts';

/** How long a lane that claimed notices tells them alone: past it, another lane or tab tells them. */
export const AL_SESSION_TELLING_LEASE_MS = 5_000;

export interface ComputeALSessionTellingInput {
    readonly conversation: ALSessionConversation;
    readonly completedThrough: number;
    /** The track's live slots, held and released. */
    readonly buffered: readonly Pick<ALInboundResolvedDeliverySnapshot, 'seq' | 'delivery'>[];
    readonly workerId: string;
    readonly nowMs: number;
}

/**
 * What a lane may tell of a conversation now: nothing (`none`); nothing until a delivery below its first notice
 * completes, or its position reaches it (`waiting`); nothing until another lane's claim ends (`claimed`); or its
 * notices from the first, as many as follow one another with no delivery owed between them (`tell`).
 */
export type ALSessionTelling =
    | Readonly<{ kind: 'none'; }>
    | Readonly<{ kind: 'waiting'; }>
    | Readonly<{ kind: 'claimed'; untilMs: number; }>
    | Readonly<{ kind: 'tell'; notices: readonly ALSessionNotice[]; }>;

/**
 * A notice is told in its place in the delivery chain: once the position passed it, every copy below it was delivered
 * or told, and no other lane holds an unexpired claim on it. A stored copy the record still lists is owed a delivery
 * or a notice of its own, even once its slot is gone.
 */
export function computeALSessionTelling(input: ComputeALSessionTellingInput): ALSessionTelling {
    const { conversation, nowMs } = input;
    const owedSeqs = [
        ...input.buffered.flatMap((slot) => slot.delivery !== undefined ? [slot.seq] : []),
        ...conversation.arrived.map((each) => each.seq)
    ].filter((seq) => seq > input.completedThrough);
    const lowestOwedSeq = Math.min(Number.POSITIVE_INFINITY, ...owedSeqs);
    const tellable = (notice: ALSessionNotice) =>
        notice.throughSeq <= conversation.lastContiguousSeq && notice.fromSeq < lowestOwedSeq;
    const [first] = conversation.notices;
    if (first === undefined) {
        return { kind: 'none' };
    }
    if (!tellable(first)) {
        return { kind: 'waiting' };
    }
    if (first.telling !== null && first.telling.workerId !== input.workerId && first.telling.untilMs > nowMs) {
        return { kind: 'claimed', untilMs: first.telling.untilMs };
    }
    const notices = conversation.notices.filter((notice, index) =>
        conversation.notices.slice(0, index + 1).every((each) =>
            tellable(each) && (each.telling === null || each.telling.workerId === input.workerId ||
                each.telling.untilMs <= nowMs)
        )
    );
    return { kind: 'tell', notices };
}

/** The record with `notices` claimed by `workerId` until `untilMs`. */
export function toALSessionClaimedConversation(
    conversation: ALSessionConversation,
    notices: readonly ALSessionNotice[],
    telling: NonNullable<ALSessionNotice['telling']>
): ALSessionConversation {
    return {
        ...conversation,
        notices: conversation.notices.map((notice) =>
            notices.some((claimed) => claimed.fromSeq === notice.fromSeq) ? { ...notice, telling } : notice
        )
    };
}

/** The record without the notices told. */
export function toALSessionToldConversation(
    conversation: ALSessionConversation,
    told: readonly ALSessionNotice[],
    nowMs: number
): ALSessionConversation {
    return {
        ...conversation,
        updatedAtMs: nowMs,
        notices: conversation.notices.filter((notice) => !told.some((each) => each.fromSeq === notice.fromSeq))
    };
}

/**
 * Why a stored copy whose slot is gone was not delivered, by what ended the slot rather than by the clock the look
 * started at, which the store's own read may have passed: unfinished where this lane handed it to its app and its rows
 * ended before the delivery was recorded, lost where the page's retention was to end it before its lifetime, else it
 * expired. One whose slot ended with nobody left to tell it is told expired (a stated limit).
 */
export function resolveALSessionGoneReason(
    stored: Readonly<{ expiresAtMs: number; deliverableUntilMs: number; message: ALInboundMessageReference; }>,
    handedUnrecorded: readonly ALInboundMessageReference[]
): Extract<ALInboundOrderingSkipReason, 'delivery-unfinished' | 'held-message-expired' | 'held-message-lost'> {
    if (handedUnrecorded.some((message) => isSameALInboundMessage(message, stored.message))) {
        return 'delivery-unfinished';
    }
    return stored.deliverableUntilMs < stored.expiresAtMs ? 'held-message-lost' : 'held-message-expired';
}

/**
 * Stored copies the page will not deliver, and why: a newer copy of their key replaced them, it refused them, or it
 * could not finish their delivery.
 */
export interface ALSessionDropped {
    readonly dropped: readonly Readonly<{ seq: number; message: ALInboundMessageReference; }>[];
    readonly reason: Extract<ALInboundOrderingSkipReason, `held-message-${string}` | 'delivery-unfinished'>;
    readonly carrier: ALDeliveryCarrier;
}

/**
 * The record after the page dropped stored copies: an arriving copy replaced held ones, whose slots it deletes, or the
 * page refused one at its delivery or could not finish it, and the completion that says so deletes its slot. Each is
 * no longer owed, and is told in its place.
 */
export function toALSessionDropped(
    conversation: ALSessionConversation,
    input: ALSessionDropped
): ALSessionConversation {
    const seqs = new Set(input.dropped.map((each) => each.seq));
    return {
        ...conversation,
        arrived: conversation.arrived.filter((each) => !seqs.has(each.seq)),
        notices: toALSessionNoticesAdded(
            conversation.notices,
            input.dropped.map((each) =>
                toALSessionNotice({ from: each.seq, to: each.seq }, input.reason, {
                    carrier: input.carrier,
                    message: each.message
                })
            )
        )
    };
}
