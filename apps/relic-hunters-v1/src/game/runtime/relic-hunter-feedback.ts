import {
    RELIC_PROTOCOL_VERSION,
    toRelicRoundTrackKey,
    type RelicHunterEvent,
    type RelicPublicSnapshot
} from '@relic-hunters/mod.ts';
import type { AuthSession } from '@shared/api/api-config.ts';

import type { RelicFailedCommandPhase } from '../to-relic-command-phase.ts';
import type { RelicCommandDraft } from './relic-command-draft.ts';

interface RelicHunterFeedback {
    readonly lastHunterEvent: RelicHunterEvent | undefined;
    readonly error: string | undefined;
}

interface RelicHunterFeedbackState extends RelicHunterFeedback {
    readonly snapshot: RelicPublicSnapshot | undefined;
}

/** A command refusal belongs to the exact completed game that accepted the user's intent. */
export function acceptRelicHunterFeedback(
    state: RelicHunterFeedbackState,
    event: RelicHunterEvent
): RelicHunterFeedback | undefined {
    if (event.kind === 'command-refused') {
        if (
            event.completedGameId !== null &&
            (!state.snapshot || event.completedGameId !== toRelicRoundTrackKey(state.snapshot))
        ) {
            return undefined;
        }
        if (
            state.snapshot?.phase === 'finished' && event.completedGameId === null &&
            event.command !== 'leave-expedition' && event.command !== 'take-keeper'
        ) {
            return undefined;
        }
    }
    const previous = state.lastHunterEvent;
    const priorRefusalDisplayed = previous?.kind === 'command-refused' && state.error === previous.text;
    return {
        lastHunterEvent: event,
        error: event.kind === 'command-refused' ? event.text : priorRefusalDisplayed ? undefined : state.error
    };
}

interface RelicFailedCommand {
    readonly attempt: { readonly roomId: string; readonly session: AuthSession; };
    readonly command: RelicCommandDraft;
    readonly failed: RelicFailedCommandPhase;
}

/**
 * What a command that ended in an error leaves on the page. A rule refusal in a REST answer is taken as the event the
 * server sends for it, which a guest's page never receives. A reset has no such event.
 */
export function toFailedRelicCommandFeedback(
    state: RelicHunterFeedbackState & { readonly playerId: string | undefined; },
    { attempt: { roomId, session }, command, failed }: RelicFailedCommand
): Partial<RelicHunterFeedback> | undefined {
    if (failed.result !== 'refused' || failed.error === undefined || command.kind === 'reset-expedition') {
        return { error: failed.error ?? state.error };
    }
    return acceptRelicHunterFeedback(state, {
        protocolVersion: RELIC_PROTOCOL_VERSION,
        gameId: roomId,
        principalId: session.clientId,
        playerId: state.playerId ?? session.sessionId,
        kind: 'command-refused',
        completedGameId: 'completedGameId' in command ? command.completedGameId : null,
        command: command.kind,
        text: failed.error
    });
}

/** Clear obsolete refusal text when authoritative progress leaves the refused game phase. */
export function expireRelicHunterFeedback(
    state: RelicHunterFeedbackState,
    snapshot: RelicPublicSnapshot
): RelicHunterFeedback {
    const previous = state.snapshot;
    const feedback = state.lastHunterEvent;
    const refusalExpired = feedback?.kind === 'command-refused' && previous !== undefined &&
        (isAnotherRound(previous, snapshot) || previous.phase !== snapshot.phase) &&
        !isPlanRefusedForAnEndedRound(feedback, previous, snapshot);
    return {
        lastHunterEvent: refusalExpired ? undefined : feedback,
        error: refusalExpired && state.error === feedback?.text ? undefined : state.error
    };
}

/**
 * A page still planning a round that the server had ended shows the refusal of its plan before it reads the round or
 * expedition that was the reason, so that snapshot keeps the text and the next progress clears it.
 */
function isPlanRefusedForAnEndedRound(
    refusal: Extract<RelicHunterEvent, { readonly kind: 'command-refused'; }>,
    previous: RelicPublicSnapshot,
    snapshot: RelicPublicSnapshot
): boolean {
    return refusal.command === 'submit-action' &&
        previous.phase === 'planning' && snapshot.phase !== 'finished' && isAnotherRound(previous, snapshot);
}

function isAnotherRound(previous: RelicPublicSnapshot, snapshot: RelicPublicSnapshot): boolean {
    return previous.createdAtEpochMs !== snapshot.createdAtEpochMs || previous.round !== snapshot.round;
}
