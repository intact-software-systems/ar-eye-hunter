import { Either } from '@shared/resilience/Either.ts';

import type { TownMatchIdentity, TownMatchState } from '../town-match.ts';
import type { TownCheckpoint, TownCheckpointIdentity, TownMatchCheckpoints } from './match-checkpoints.ts';
import { TOWN_MATCH_CHECKPOINT_LEAD_TICKS } from './town-match-recovery-window.ts';

interface CheckpointProposal {
    readonly checkpoint: TownCheckpoint;
    readonly senderId: string;
    readonly state: TownMatchCheckpoints.State;
}

export function validateCheckpointProposal(proposal: CheckpointProposal): Either<string, boolean> {
    const { checkpoint, senderId, state } = proposal;
    const { catchingUp } = state;
    if (senderId !== state.authority.sessionId || checkpoint.epoch !== state.authority.epoch) {
        return Either.ofLeft('Only the current appointed director may propose a checkpoint.');
    }
    if (
        state.recoveryRequired && !state.recovered && !catchingUp &&
        checkpoint.state.phase !== 'lobby' && checkpoint.state.phase !== 'interrupted'
    ) {
        return Either.ofLeft('Current players must agree on committed recovery state before gameplay resumes.');
    }
    if (!sameRoster(checkpoint.state.members, state.authority.members)) {
        return Either.ofLeft('The checkpoint does not contain the current player sessions.');
    }
    if (sameCheckpoint(state.committed, checkpoint) || sameCheckpoint(state.pending?.checkpoint, checkpoint)) {
        return Either.ofRight(false);
    }
    if (state.pending && (!catchingUp || checkpoint.sequence <= state.pending.checkpoint.sequence)) {
        return Either.ofLeft('The outstanding checkpoint must settle before it can be replaced.');
    }
    if (
        checkpoint.sequence <= 0 || !Number.isSafeInteger(checkpoint.sequence) ||
        (state.committed?.epoch === checkpoint.epoch && checkpoint.sequence <= state.committed.sequence)
    ) {
        return Either.ofLeft('Checkpoint sequence must advance within the appointment.');
    }
    const confirmed = state.recoveryCheckpoint ?? state.committed;
    // Nobody stays stuck: this player gives up what it confirmed after the host's moment, however much that is (D1375).
    if (confirmed && state.waitedInVain && isLaterCheckpoint(checkpoint, confirmed)) {
        return Either.ofRight(true);
    }
    if (
        confirmed && catchingUp && checkpoint.epoch > confirmed.epoch &&
        isEndingOfConfirmedRound(confirmed.state, checkpoint.state)
    ) {
        return Either.ofRight(true);
    }
    const transition = validateCheckpointSuccession({
        previous: confirmed,
        next: checkpoint,
        wasAway: state.returning
    });
    if (transition.length > 0) {
        return Either.ofLeft(transition.join(' '));
    }
    return Either.ofRight(true);
}

export function sameCheckpoint(left: TownCheckpointIdentity | undefined, right: TownCheckpointIdentity): boolean {
    return left !== undefined && left.epoch === right.epoch && left.sequence === right.sequence &&
        left.digest === right.digest;
}

/**
 * Whether the first was sent later: a later appointment follows an earlier one, and one host numbers its messages upwards,
 * also when its page is loaded again.
 */
export function isLaterCheckpoint(
    later: Pick<TownCheckpointIdentity, 'epoch' | 'sequence'>,
    earlier: Pick<TownCheckpointIdentity, 'epoch' | 'sequence'>
): boolean {
    return later.epoch > earlier.epoch || (later.epoch === earlier.epoch && later.sequence > earlier.sequence);
}

export function sameRoster(left: readonly TownMatchIdentity[], right: readonly TownMatchIdentity[]): boolean {
    return left.length === right.length &&
        left.every((member) => right.some((other) => other.id === member.id && other.sessionId === member.sessionId));
}

/**
 * While a player was away the others can have opened another match, and may be playing it. A round whose start only this
 * player saw confirmed is a lobby again, but only under a new host.
 */
function hasMovedOnFrom(confirmed: TownCheckpoint, checkpoint: TownCheckpoint): boolean {
    return checkpoint.state.matchId === confirmed.state.matchId
        ? checkpoint.epoch > confirmed.epoch && checkpoint.state.phase === 'lobby'
        : isLaterCheckpoint(checkpoint, confirmed);
}

/**
 * A host can lose its connection before the others hear its last confirmation. The player who takes over then ends the
 * round at an earlier moment, and that ending counts for the returning host. Players who stayed keep what they confirmed.
 * A host never runs further ahead than the checkpoint lead.
 */
function isEndingOfConfirmedRound(confirmed: TownMatchState, ending: TownMatchState): boolean {
    return ending.phase === 'interrupted' && ending.matchId === confirmed.matchId &&
        toRoundTime(confirmed) - toRoundTime(ending) <= TOWN_MATCH_CHECKPOINT_LEAD_TICKS;
}

function toRoundTime(state: TownMatchState): number {
    return state.tick - state.countdownTicks;
}

interface CheckpointSuccession {
    readonly previous: TownCheckpoint | undefined;
    readonly next: TownCheckpoint;
    /** The player's own connection was interrupted, or it was replaced as host, since it confirmed the previous one. */
    readonly wasAway: boolean;
}

/** Whether one player may go on from the previous checkpoint to the next. */
export function validateCheckpointSuccession({ previous, next, wasAway }: CheckpointSuccession): readonly string[] {
    return previous && wasAway && hasMovedOnFrom(previous, next)
        ? []
        : validateCheckpointTransition(previous?.state, next.state);
}

function validateCheckpointTransition(
    previous: TownMatchState | undefined,
    next: TownMatchState
): readonly string[] {
    if (!previous) {
        return [];
    }
    if (previous.matchId !== next.matchId) {
        return (previous.phase === 'finished' || previous.phase === 'interrupted') && next.phase === 'lobby'
            ? []
            : ['Only a terminal round may be replaced by a fresh lobby.'];
    }
    if (
        next.tick < previous.tick ||
        (previous.phase === 'countdown' && next.phase === 'countdown' && next.countdownTicks > previous.countdownTicks)
    ) {
        return ['A checkpoint cannot rewind confirmed simulation time.'];
    }
    if (
        (previous.phase !== 'lobby' && next.phase === 'lobby') ||
        (previous.phase === 'playing' && next.phase === 'countdown') ||
        ((previous.phase === 'finished' || previous.phase === 'interrupted') && next.phase !== previous.phase)
    ) {
        return ['A checkpoint cannot restart a completed match phase.'];
    }
    return [];
}
