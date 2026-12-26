import { TOWN_MATCH_RATE, type TownMatchState } from '../town-match.ts';
import type { TownCheckpoint } from './match-checkpoints.ts';

// A peer may render this much host progress while a checkpoint completes its WAN round trips.
export const TOWN_MATCH_CHECKPOINT_LEAD_MS = 4500;
export const TOWN_MATCH_CHECKPOINT_LEAD_TICKS = TOWN_MATCH_RATE * TOWN_MATCH_CHECKPOINT_LEAD_MS / 1000;
/** Lets a round outlive a server restart: play resumed 22.5 to 29.7 s after a 20 s outage began (D1360). */
export const TOWN_MATCH_MAX_COMMIT_SILENCE_MS = 30_000;
/** How long an agreement message stays valid on its way to a peer. */
export const TOWN_AGREEMENT_TTL_MS = 2_000;
/** The match loop waits for a recovery refresh, so one can delay its own deadlines by this long. */
export const TOWN_ROOM_REFRESH_TIMEOUT_MS = 1_000;
// A page that notices the loss at once waits this long, a little less than the longest silence (D1360).
const INTERRUPT_AFTER_MS = 28_500;

export namespace TownMatchRecoveryWindow {
    export interface Observation {
        readonly match: TownMatchState | undefined;
        readonly available: boolean;
        readonly authorityAligned: boolean;
        readonly recoveryRequired: boolean;
        readonly now: number;
    }
}

/** Tracks the interval since agreement stalled and the epoch in which an active round timed out. */
export class TownMatchRecoveryWindow {
    private lastActiveCommit: { readonly at: number; readonly epoch: number; readonly matchId: string; } | undefined;
    private interruptAt: number | undefined;
    private interruptedMatch: { readonly matchId: string; readonly epoch: number; } | undefined;

    status(observation: TownMatchRecoveryWindow.Observation) {
        const { match, available, authorityAligned, recoveryRequired, now } = observation;
        const interruption = match && this.interruptedMatch?.matchId === match.matchId
            ? 'Round interrupted: recovery could not be confirmed. Points count up to the last moment every player confirmed.'
            : undefined;
        const stalled = this.lastActiveCommit !== undefined && this.lastActiveCommit.matchId === match?.matchId &&
            now - this.lastActiveCommit.at >= TOWN_MATCH_CHECKPOINT_LEAD_MS;
        const active = match?.phase === 'playing' || match?.phase === 'countdown';
        return {
            interruption,
            recovering: active && (!available || !authorityAligned || !!interruption || recoveryRequired || stalled)
        };
    }

    resetWait(): void {
        this.interruptAt = undefined;
    }

    expire(matchId: string | undefined, now: number): void {
        if (!this.lastActiveCommit || this.lastActiveCommit.matchId !== matchId) {
            return;
        }
        this.interruptAt ??= Math.min(
            now + INTERRUPT_AFTER_MS,
            this.lastActiveCommit.at + TOWN_MATCH_MAX_COMMIT_SILENCE_MS
        );
        if (now >= this.interruptAt && this.interruptedMatch?.matchId !== matchId) {
            this.interruptedMatch = { matchId: matchId, epoch: this.lastActiveCommit.epoch };
        }
    }

    /** The host goes on with a state that the others showed it, so its own wait for them is over. */
    restart(checkpoint: TownCheckpoint, now: number): void {
        this.interruptedMatch = undefined;
        this.interruptAt = undefined;
        this.lastActiveCommit = { at: now, epoch: checkpoint.epoch, matchId: checkpoint.state.matchId };
    }

    confirm(checkpoint: TownCheckpoint, now: number, localId: string | undefined, isDirector: boolean): void {
        const { state } = checkpoint;
        // Agreement ends the previous wait even if the next host pump is itself delayed.
        this.interruptAt = undefined;
        this.lastActiveCommit = state.phase === 'playing' || state.phase === 'countdown'
            ? { at: now, epoch: checkpoint.epoch, matchId: state.matchId }
            : undefined;
        const observing = checkpoint.state.seats.some((seat) => seat.id === localId && seat.status === 'observer');
        if (
            state.phase === 'finished' || observing ||
            (this.interruptedMatch && checkpoint.epoch > this.interruptedMatch.epoch && !isDirector)
        ) {
            this.interruptedMatch = undefined;
        }
    }
}
