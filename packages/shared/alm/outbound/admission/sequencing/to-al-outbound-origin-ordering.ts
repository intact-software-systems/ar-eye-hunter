import type { ALMessage, ALOrdering } from '../../../../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../../../../al-contracts/al-frozen-multicast-audience.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../../../al-contracts/al-message-resource-limits.ts';
import { resolveALOrderingPriorSeq } from '../../../../al-contracts/al-runtime.ts';
import type { ALOutboundPendingAckSnapshot } from '../../../al-runtime-state-stores.ts';
import type { ALStoredOutboundMessage } from '../al-outbound-admission-validation.ts';

/** What this pair's rows say of one sequence it admitted below the copy's. */
export interface ALOutboundCarrierSendState {
    readonly seq: number;
    /** Its sent row is held and has not ended: the pair can still write it again. */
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
    /** This pair's sequences below the copy's, read from the highest down to the first the server may still await. */
    readonly carrierSends: readonly ALOutboundCarrierSendState[];
}

/** A send's state from its sent row and, for a send that tracks one, its receipt row. */
export function toALOutboundCarrierSendState(
    seq: number,
    stored: Pick<ALStoredOutboundMessage, 'ended'> | undefined,
    receipt: Pick<ALOutboundPendingAckSnapshot, 'firstAttempt'> | undefined
): ALOutboundCarrierSendState {
    return {
        seq,
        servable: stored !== undefined && !stored.ended,
        confirmed: receipt !== undefined && receipt.firstAttempt === undefined
    };
}

/**
 * Whether the server may still be waiting for a send: it has not answered for it, and the pair can still write it
 * again. A send it confirmed it holds; one the pair can no longer write, it could never get.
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
 * none, so a server that lost the track never asks for a send it holds or could never get.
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
    const carrierPriorSeq = Math.max(
        0,
        ...input.carrierSends.filter(isALOutboundCarrierSendAwaited).map((carrierSend) => carrierSend.seq)
    );
    return { ...msg.ordering, originPriorSeqByRecipient, carrierPriorSeq };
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
