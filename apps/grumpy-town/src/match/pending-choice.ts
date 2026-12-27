import type { TownCheckpoint } from './agreement/match-checkpoints.ts';
import type { TownMatchAction, TownMatchFrame } from './match-protocol.ts';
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

/** What a player chose and no confirmed state shows, and the last ready choice that one did show. */
export interface TownChoices {
    readonly intent: PendingTownChoice | undefined;
    readonly shownReady: PendingTownChoice | undefined;
}

/**
 * The choices after a confirmed state. A host that loses sight of a player for a moment takes them out of the lobby, and
 * back in as not ready; the page of a player who was ready then sends that choice again.
 */
export function settleTownChoices(
    { intent, shownReady }: TownChoices,
    committed: TownCheckpoint,
    localId: string | undefined
): TownChoices {
    if (intent) {
        const settled = isChoiceSettled(intent.frame.action, committed.state, localId);
        return {
            intent: settled ? undefined : intent,
            shownReady: settled && intent.frame.action.kind === 'ready' ? intent : shownReady
        };
    }
    return { intent: shownReady && isReadyForgotten(shownReady, committed) ? shownReady : undefined, shownReady };
}

function isReadyForgotten({ frame, sessionId }: PendingTownChoice, { epoch, state }: TownCheckpoint): boolean {
    return frame.action.kind === 'ready' && frame.action.ready && state.phase === 'lobby' &&
        state.matchId === frame.matchId && epoch === frame.epoch &&
        state.members.some((member) => member.sessionId === sessionId && !member.ready);
}

/** Whether the confirmed state already shows what the player chose, or no longer has room for it. */
function isChoiceSettled(action: TownMatchAction, state: TownMatchState, localId: string | undefined): boolean {
    switch (action.kind) {
        case 'ready':
            return state.members.find((member) => member.id === localId)?.ready === action.ready;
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
