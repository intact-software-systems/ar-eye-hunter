import type { TownMatchAction, TownMatchFrame } from './match-protocol.ts';
import type { TownMatchSession } from './town-match-session.ts';
import type { TownMatchState } from './town-match.ts';

/** Something a player chose that no confirmed checkpoint shows yet, and the session that chose it. */
export interface PendingTownChoice {
    readonly frame: TownMatchFrame;
    readonly sessionId: string;
}

/** The room as a changed host or roster leaves it, seen by one local session. */
export interface PendingTownChoiceSetting {
    readonly working: TownMatchState | undefined;
    readonly epoch: number;
    readonly sessionId: string;
}

/** A ready choice or a request for a new round outlives a lost connection; a start or an extension does not. */
export function canOutliveConnection(choice: PendingTownChoice): boolean {
    return choice.frame.action.kind === 'ready' || choice.frame.action.kind === 'rematch';
}

/** Whether a choice may still be in flight, to the same host in the same match, when another player joins or leaves. */
export function isChoiceStillPossible(choice: PendingTownChoice, setting: PendingTownChoiceSetting): boolean {
    const { frame, sessionId } = choice;
    const { working, epoch } = setting;
    if (working?.matchId !== frame.matchId || epoch !== frame.epoch || setting.sessionId !== sessionId) {
        return false;
    }
    switch (frame.action.kind) {
        case 'ready':
            return working.phase === 'lobby';
        case 'rematch':
            return working.phase === 'finished' || working.phase === 'interrupted';
        default:
            return false;
    }
}

/** Whether a player last pressed "Ready" or "Not ready" in the lobby of this match. */
export interface TownReadyChoice {
    readonly matchId: string;
    readonly ready: boolean;
}

/**
 * Whether a confirmed lobby shows something else than its player chose, with no choice on its way. A host that loses sight
 * of a player for a moment takes them out, and back in as not ready, and a change of host can drop a choice (D1411).
 */
export function isReadyChoiceForgotten(
    choice: TownReadyChoice | undefined,
    state: TownMatchState | undefined,
    localId: string | undefined
): boolean {
    const local = state?.members.find((member) => member.id === localId);
    return choice !== undefined && local !== undefined && state?.phase === 'lobby' &&
        state.matchId === choice.matchId && local.ready !== choice.ready;
}

/** The choice while no confirmed state shows it, and none has made it pointless. */
export function resolvePendingChoice(
    choice: PendingTownChoice | undefined,
    state: TownMatchState,
    localId: string | undefined
): PendingTownChoice | undefined {
    return choice && !isChoiceSettled(choice.frame.action, state, localId) ? choice : undefined;
}

/** The ready choice this action makes, also while the page is not connected, or else the one before it. */
export function resolveReadyChoice(
    action: TownMatchSession.Intent,
    state: TownMatchState | undefined,
    previous: TownReadyChoice | undefined
): TownReadyChoice | undefined {
    return action.kind === 'ready' && state ? { matchId: state.matchId, ready: action.ready } : previous;
}

/** A new lobby takes over the choice of a player who only watched the round, and starts the others as not ready. */
export function resolveReadyChoiceInLobby(
    choice: TownReadyChoice | undefined,
    { matchId, phase, members }: TownMatchState,
    localId: string | undefined
): TownReadyChoice | undefined {
    const local = members.find((member) => member.id === localId);
    return choice && local && phase === 'lobby' && matchId !== choice.matchId
        ? { matchId, ready: local.ready }
        : choice;
}

/** Whether the confirmed state already shows what the player chose, or no longer has room for it. */
function isChoiceSettled(action: TownMatchAction, state: TownMatchState, localId: string | undefined): boolean {
    switch (action.kind) {
        case 'ready':
            return state.members.find((member) => member.id === localId)?.ready === action.ready ||
                (state.phase !== 'lobby' && state.participants.some((player) => player.id === localId));
        case 'start':
            return state.phase !== 'lobby';
        case 'extend':
            return state.phase !== 'playing' || state.tick + state.remainingTicks > action.expectedDurationTicks;
        case 'rematch':
            return state.matchId === action.nextMatchId;
        default:
            return false;
    }
}
