import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { isALFrozenMulticastRecipient } from '../../../al-contracts/al-frozen-multicast-audience.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALMessageHandlingPlan } from '../../../al-contracts/al-policy.ts';
import { resolveALOrderingPriorSeq } from '../../../al-contracts/al-runtime.ts';
import type { ALOrderingObserver } from './resolve-al-ordering-observer-role.ts';

/** A recorded copy at a fresh recipient, and what the copy's plan says about asking for what came before it. */
export interface ALOrderingTrackStartInput {
    readonly msg: ALMessage;
    readonly selfPeerId: string;
    /** Which tracks the runtime observes: the WS server is owed a start by a WS-leg copy's carrier prior. */
    readonly observer: ALOrderingObserver;
    /** Whether the store evicted the track's snapshot at its cap: a position it forgot, not one it never held. */
    readonly evictedTrack: boolean;
    /**
     * Whether the copy's plan supersedes by latest-wins: at a session a predecessor it replaced was never owed to anyone.
     * The WS server does not read it, since the carrier prior never names a superseded send.
     */
    readonly latestWins: boolean;
    /** Whether the copy's plan repairs gaps: one that repairs none plans no gap NACK, so it can never ask for a start. */
    readonly repairsGaps: boolean;
}

/** A copy as its plan admits it at a recipient, and whether the store evicted the copy's track. */
export interface ToALOrderingTrackStartInput {
    readonly msg: ALMessage;
    readonly plan: ALMessageHandlingPlan;
    readonly selfPeerId: string;
    readonly observer: ALOrderingObserver;
    readonly evictedTrack: boolean;
}

/** What the copy's plan says about asking for the sends before it: whether it repairs gaps and supersedes by latest-wins. */
export function toALOrderingTrackStartInput(input: ToALOrderingTrackStartInput): ALOrderingTrackStartInput {
    return {
        msg: input.msg,
        selfPeerId: input.selfPeerId,
        observer: input.observer,
        evictedTrack: input.evictedTrack,
        latestWins: input.plan.supersedence.algo === 'latest-wins',
        repairsGaps: input.plan.effective.repair.algo !== 'none'
    };
}

/**
 * Whether a copy owes a peer with no live position the track's start: the sends before it are owed and still
 * repairable, so the peer opens the track at position 0 instead of entering at the copy. At a session the copy's
 * record speaks, and only for its frozen audience: the sends below the record's prior, which the record fixed when the
 * copy was minted, so not for a latest-wins copy, whose predecessor may have been superseded before it was ever sent.
 * At the WS server, which the record never names, a WS-leg copy's carrier prior speaks: the one WS send before it, which
 * the origin names only while it may still write it, never once superseded, so a latest-wins copy owes it too (D1101).
 * Neither is owed where the copy's plan repairs no gap, since the peer could never ask for the start, nor where the
 * store evicted the track at its cap, since its delivered past is forgotten, not absent.
 */
export function isALOrderingTrackStartOwed(input: ALOrderingTrackStartInput): boolean {
    const seq = input.msg.ordering?.seq;
    if (seq === undefined || !input.repairsGaps || input.evictedTrack) {
        return false;
    }
    if (input.observer === 'every-track') {
        const carrierPriorSeq = input.msg.ordering?.carrierPriorSeq ?? 0;
        return carrierPriorSeq > 0 && carrierPriorSeq < seq;
    }
    if (input.latestWins) {
        return false;
    }
    const prior = { priorSeq: resolveALOrderingPriorSeq(input.msg, input.selfPeerId), lastContiguousSeq: 0, seq };
    return isALOrderingInformativePrior(prior) && prior.priorSeq <= AL_MESSAGE_RESOURCE_LIMITS.repairWindow &&
        isALFrozenMulticastRecipient(input.msg.targets, input.selfPeerId);
}

/** A recipient's position on a track, and a copy above it with the prior its record names, if any. */
export interface ALOrderingPriorInput {
    readonly priorSeq: number | undefined;
    readonly lastContiguousSeq: number;
    readonly seq: number;
}

/** A prior that names sends between the position and the copy: one at the position or above it, below the copy. */
export function isALOrderingInformativePrior(
    input: ALOrderingPriorInput
): input is ALOrderingPriorInput & { readonly priorSeq: number; } {
    const { priorSeq, lastContiguousSeq, seq } = input;
    return priorSeq !== undefined && priorSeq > 0 && priorSeq >= lastContiguousSeq && priorSeq < seq;
}
