import type { RallarMatchmaking } from '@shared-web/browser/matchmaking/rallar-matchmaking.ts';

/** Ends the player's search, or rejects when the server has not confirmed that none is left. */
export async function finishTownSearch(matchmaking: RallarMatchmaking, isSignedIn: () => boolean): Promise<void> {
    if (matchmaking.getState().retryPending) {
        await matchmaking.retry();
    }
    if (isSignedIn() && !matchmaking.getState().view) {
        await matchmaking.refresh();
    }
    if (!matchmaking.getState().retryPending) {
        await matchmaking.cancel();
    }
    const state = matchmaking.getState();
    if (
        (isSignedIn() && !state.view) || state.retryPending ||
        state.view?.state.status === 'searching' || state.view?.state.status === 'confirming'
    ) {
        throw new Error('Search cancellation could not be confirmed. Reopen online play to retry.');
    }
}
