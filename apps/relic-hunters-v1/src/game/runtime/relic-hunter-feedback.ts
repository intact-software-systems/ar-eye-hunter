import { toRelicRoundTrackKey, type RelicHunterEvent, type RelicPublicSnapshot } from '@relic-hunters/mod.ts';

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
