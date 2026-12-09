import type { ALMessage, ALOrdering } from '../../../../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../../../../al-contracts/al-frozen-multicast-audience.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../../../al-contracts/al-message-resource-limits.ts';
import { resolveALOrderingPriorSeq } from '../../../../al-contracts/al-runtime.ts';
import type { ALOutboundPendingAckSnapshot } from '../../../al-runtime-state-snapshots.ts';
import type { ALOutboundOrderingHead } from '../al-outbound-admission-store.ts';
import type { ALStoredOutboundMessage } from '../al-outbound-admission-validation.ts';

/**
 * The most lower WS sends the carrier-prior walk reads, one repair page. A server's `admitted` receipt does not say its
 * position passed the send: a copy it holds behind a gap is admitted too, so a confirmed send does not end the walk.
 */
export const AL_OUTBOUND_CARRIER_PRIOR_WALK_LIMIT = AL_MESSAGE_RESOURCE_LIMITS.repairPageMessages;

/** What this pair's rows say of one sequence it admitted below the copy's. */
export interface ALOutboundCarrierSendState {
    readonly seq: number;
    /** Its sent row is held, has not ended and no newer message superseded it: the pair can still write it again. */
    readonly servable: boolean;
    /** The server's receipt opened its receipt row: the server admitted it. */
    readonly confirmed: boolean;
}

export interface ToALOutboundOriginOrderingInput {
    /** The WS leg's copy at its first admission, its sequence fixed. */
    readonly msg: ALMessage;
    readonly seq: number;
    /** Each recipient's last sequence below `seq` the session sent it over either carrier. */
    readonly sentPriorSeqs: Readonly<Record<string, number>>;
    /** The sequences of the track the recording carrier holds an index row for. */
    readonly recordingSeqs: readonly number[];
    /** The sequences of the track this pair admitted, fresh or handed over. */
    readonly carrierSeqs: readonly number[];
    /** The origin record the copy of each carrier sequence a recipient was last sent stated, by that sequence. */
    readonly carrierOriginRecords: Readonly<Record<number, Readonly<Record<string, number>>>>;
    /** This pair's sequences below the copy's, read from the highest down. */
    readonly carrierPriorWalk: ALOutboundCarrierPriorWalk;
}

/**
 * This pair's lower sends as the walk read them, from the highest down to the first the server may still await, and at
 * most `AL_OUTBOUND_CARRIER_PRIOR_WALK_LIMIT` of them.
 */
export interface ALOutboundCarrierPriorWalk {
    readonly sends: readonly ALOutboundCarrierSendState[];
    /** The walk stopped at its limit with lower sends unread, none it read awaited. */
    readonly capped: boolean;
}

/** What the walk read of one lower send: its sent row, its supersedence and, for a send that tracks one, its receipt. */
export interface ToALOutboundCarrierSendStateInput {
    readonly seq: number;
    readonly stored: Pick<ALStoredOutboundMessage, 'ended'> | undefined;
    /** A newer message superseded it, so the send guards never hand it to the carrier again. */
    readonly superseded: boolean;
    readonly receipt: Pick<ALOutboundPendingAckSnapshot, 'firstAttempt'> | undefined;
}

/** A send's state from what the walk read of it. */
export function toALOutboundCarrierSendState(input: ToALOutboundCarrierSendStateInput): ALOutboundCarrierSendState {
    const { seq, stored, superseded, receipt } = input;
    return {
        seq,
        servable: stored !== undefined && !stored.ended && !superseded,
        confirmed: receipt !== undefined && receipt.firstAttempt === undefined
    };
}

/**
 * Whether the server may still be waiting for a send: it has not answered for it, and the pair can still write it
 * again. A send it confirmed it holds; one the pair can no longer write, ended or superseded, it could never get.
 */
export function isALOutboundCarrierSendAwaited(state: ALOutboundCarrierSendState): boolean {
    return state.servable && !state.confirmed;
}

/**
 * Each recipient's last sequence below the copy's the session sent it over either carrier: a fresh WS-leg send reads
 * the recording carrier's positions as they stand, all below the sequence just minted; a handed-over envelope carries
 * the record its RTC admission stamped, which already moved its frozen recipients to the envelope's sequence.
 */
export function resolveALOutboundSentPriorSeqs(
    msg: ALMessage,
    recordedPositions: Readonly<Record<string, number>>
): Readonly<Record<string, number>> {
    return msg.ordering?.priorSeqByRecipient === undefined ? recordedPositions : toALRecordedEnvelopePriorSeqs(msg);
}

/**
 * The WS-leg copy's ordering with the origin's word to the server. The record speaks only for sequences that went over
 * RTC, since for a WS-carried one the server's own position is the truth: a recipient last sent an RTC sequence is
 * stated at it, so a frame still in flight is a gap it waits for; one last sent a WS sequence is stated at what that
 * sequence's copy stated for it, the last RTC sequence before it; one the carriers hold no row of is not stated. Past
 * the collection limit the latest priors stay: a recipient left out is one the origin says nothing about. The carrier
 * prior is the highest sequence this pair admitted below the copy's that the server may still be waiting for, `0` for
 * none, so a server that lost the track never asks for a send it holds or could never get
 * (`resolveALOutboundCarrierPriorSeq`). The copy also asks for the dequeue's ordering report, which tells the RTC pair
 * whom the server sent the sequence, so the room-wide floor stops waiting on it.
 */
export function toALOutboundOriginOrdering(input: ToALOutboundOriginOrderingInput): ALOrdering {
    const { msg, seq } = input;
    const originPriorSeqByRecipient = Object.fromEntries(
        Object.entries(input.sentPriorSeqs)
            .flatMap(([recipientPeerId, sentPriorSeq]) => {
                const priorSeq = toALOutboundRtcCarriedPriorSeq(input, recipientPeerId, sentPriorSeq);
                return priorSeq === undefined || priorSeq >= seq ? [] : [[recipientPeerId, priorSeq] as const];
            })
            .toSorted(([, left], [, right]) => right - left)
            .slice(0, AL_MESSAGE_RESOURCE_LIMITS.collectionEntries)
    );
    return {
        ...msg.ordering,
        originPriorSeqByRecipient,
        carrierPriorSeq: resolveALOutboundCarrierPriorSeq(input.carrierPriorWalk),
        reportAudience: true
    };
}

/**
 * The highest lower send the server may still be waiting for, `0` for none. A walk that stopped at its limit names the
 * highest servable send it read instead, since one it never read may still be awaited: a server that kept the track
 * holds or passed that send and waits behind it as it would behind the one below, and one that lost the track asks for
 * it, which the pair can still write. Not `0` even when every send it read is confirmed: one may sit buffered behind an
 * unread one, and a server that kept the track would deliver the new copy ahead of it at its own position.
 */
export function resolveALOutboundCarrierPriorSeq(walk: ALOutboundCarrierPriorWalk): number {
    const awaited = walk.sends.find(isALOutboundCarrierSendAwaited);
    if (awaited !== undefined) {
        return awaited.seq;
    }
    return walk.capped ? walk.sends.find((send) => send.servable)?.seq ?? 0 : 0;
}

/**
 * Whether a first admission's sequence skips sequences no carrier of the session admitted: it lies more than one above
 * the head it read, which both carriers' durable pairs share. Its copy then states no word, so the server keeps its own
 * gap rule as on a track no WS leg stated one for: the carrier prior would read the skipped sequences as sent over RTC
 * and let them pass as an omission. A hand-over mints nothing and keeps the word its sequence was admitted with.
 */
export function isALOutboundSequenceSkippingHead(head: ALOutboundOrderingHead | undefined): boolean {
    return head !== undefined && head.seq > (head.observedSeq ?? 0) + 1;
}

/** The last RTC sequence a recipient last sent `sentPriorSeq` was sent, or undefined where no row says one. */
function toALOutboundRtcCarriedPriorSeq(
    input: ToALOutboundOriginOrderingInput,
    recipientPeerId: string,
    sentPriorSeq: number
): number | undefined {
    if (input.carrierSeqs.includes(sentPriorSeq)) {
        return input.carrierOriginRecords[sentPriorSeq]?.[recipientPeerId];
    }
    return input.recordingSeqs.includes(sentPriorSeq) ? sentPriorSeq : undefined;
}

/** Each frozen recipient's prior as the envelope's record names it, `seq - 1` where the record lists it not. */
function toALRecordedEnvelopePriorSeqs(msg: ALMessage): Readonly<Record<string, number>> {
    const recipientPeerIds = resolveALFrozenMulticastAudience(msg.targets)?.recipientPeerIds ?? [];
    return Object.fromEntries(
        recipientPeerIds.flatMap((recipientPeerId) => {
            const priorSeq = resolveALOrderingPriorSeq(msg, recipientPeerId);
            return priorSeq === undefined ? [] : [[recipientPeerId, priorSeq]];
        })
    );
}
