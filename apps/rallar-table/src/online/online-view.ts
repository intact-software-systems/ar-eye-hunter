import type {
    Match,
    Seat,
    TurnState
} from '../table-match.ts';
import { seatOf, type TableSnapshot } from './table-protocol.ts';

export interface OnlineView<P extends TurnState> {
    readonly boardGeneration: number;
    readonly principals?: readonly string[];
    readonly match: Match<P> | undefined;
    /** The table is known to wait for its players. Without this and a match, the page does not know yet. */
    readonly waiting: boolean;
    readonly seat: Seat;
    readonly status: string;
    readonly pending: boolean;
    readonly connected: boolean;
    readonly canPlay: boolean;
    readonly canRematch: boolean;
    readonly ended: boolean;
}

interface OnlineViewState<P extends TurnState> {
    readonly boardGeneration: number;
    readonly snapshot: TableSnapshot<P> | undefined;
    readonly principal: string;
    readonly owner: string;
    readonly transportConnected: boolean;
    readonly directorAvailable: boolean;
    readonly connectedToDirector: boolean;
    readonly seatsReady: boolean;
    readonly syncing: boolean;
    readonly waitingForCommand: boolean;
    readonly ended: boolean;
    readonly message: string;
}

export function computeOnlineView<P extends TurnState>(state: OnlineViewState<P>): OnlineView<P> {
    const { snapshot, principal } = state;
    const seat = snapshot && seatOf(snapshot, principal);
    const connected = !state.ended && state.connectedToDirector && !state.syncing && state.seatsReady;
    const pending = !state.ended && (state.waitingForCommand || state.syncing);
    const active = connected && !pending && seat !== undefined;
    const canRematch = active && snapshot?.phase === 'finished' && !snapshot.votes.includes(principal);
    return {
        boardGeneration: state.boardGeneration,
        principals: active && snapshot?.phase === 'finished'
            ? snapshot.seats.flatMap((player) => player ? [player.principalId] : [])
            : undefined,
        match: snapshot?.phase === 'lobby' ? undefined : snapshot?.match,
        waiting: snapshot?.phase === 'lobby',
        seat: seat ?? (principal === state.owner ? 0 : 1),
        connected,
        pending,
        status: computeStatusMessage(state, connected, pending),
        canPlay: active && snapshot?.phase === 'active' && snapshot.match.position.side === seat,
        canRematch,
        ended: state.ended
    };
}

function computeStatusMessage(state: OnlineViewState<TurnState>, connected: boolean, pending: boolean): string {
    if (state.ended) {
        return state.message;
    }
    if (!state.transportConnected) {
        return 'Connection lost. Reconnecting…';
    }
    if (!state.directorAvailable) {
        return 'Waiting for the host…';
    }
    if (state.syncing) {
        return 'Synchronizing with the host…';
    }
    if (state.snapshot?.phase === 'lobby') {
        return 'Waiting for both players to confirm readiness…';
    }
    if (!connected) {
        return 'Waiting for the other player to reconnect…';
    }
    if (pending) {
        return 'Waiting for the host to confirm…';
    }
    if (state.snapshot?.votes.includes(state.principal)) {
        return 'Waiting for the other player to accept the rematch…';
    }
    return state.message || 'Connected';
}

// A sync can deliver a missed turn or merely refresh an unchanged board with a pending selection.
export function shouldResetBoard(
    previous: TableSnapshot<TurnState> | undefined,
    snapshot: TableSnapshot<TurnState>,
    recovering: boolean
): boolean {
    const resync = recovering || ('resync' in snapshot && snapshot.resync === true);
    return resync && !!previous && previous.match.revision !== snapshot.match.revision;
}
