import type { WorkshopRound } from './workshop-round.ts';

/**
 * A seat may reload once the round it shows finished (D1116 Q6). A workshop has no lobby: a drawing round holds the
 * seat's unconfirmed strokes and ready vote, and a running one its drop.
 */
export function isWorkshopReloadSafePoint(state: Pick<WorkshopRound.State, 'mode'>): boolean {
    return state.mode === 'finished';
}
