import type { WorkshopRound } from './workshop-round.ts';

/**
 * A seat may reload once the round it shows finished (D1116 Q6). A workshop has no lobby: a drawing round holds the
 * seat's unconfirmed strokes and ready vote, a running one its drop, and a seat waiting for its round knows neither.
 */
export function isWorkshopReloadSafePoint(state: Pick<WorkshopRound.State, 'mode'> | undefined): boolean {
    return state?.mode === 'finished';
}
