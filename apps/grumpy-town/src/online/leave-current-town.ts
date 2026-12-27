import type { RallarMatchmaking } from '@shared-web/browser/matchmaking/rallar-matchmaking.ts';
import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { GRUMPY_TOWN_SCOPE } from './town-server.ts';

export async function leaveCurrentTown(browser: RallarFacade, signal: AbortSignal): Promise<void> {
    const current = browser.rooms.selected() ?? browser.rooms.state().currentRoomRef;
    if (current) {
        await leaveTown(browser, current, signal);
    }
}

export async function leaveTown(browser: RallarFacade, current: GroupRef, signal: AbortSignal): Promise<void> {
    const options = { signal };
    await browser.rooms.session(current).refresh(options);
    const snapshot = browser.rooms.session(current).snapshot();
    const principalId = browser.session()?.clientId;
    if (!snapshot || !isSameGroupRef(snapshot.group, current)) {
        return;
    }
    const roomRef = { ...GRUMPY_TOWN_SCOPE, groupId: current.groupId };
    if (snapshot.group.ownerPrincipalId === principalId) {
        const successor = snapshot.members.filter((member) =>
            member.status === 'active' && !member.guestLease && member.principalId !== principalId
        ).sort((left, right) =>
            left.principalId.localeCompare(right.principalId)
        )[0];
        if (!successor) {
            await browser.rooms.archive(roomRef, options);
            return;
        }
        await browser.rooms.transferOwnership(roomRef, successor.principalId, options);
    }
    await browser.rooms.leave({ roomRef, ...options });
}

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
