import { isApiAnswer } from '@shared-web/browser/api/read-api-view.ts';
import type { RallarMatchmaking } from '@shared-web/browser/matchmaking/rallar-matchmaking.ts';
import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import { isRoomLeftByLastOwner } from '@shared-web/browser/rooms/entry/is-room-left-by-last-owner.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { GRUMPY_TOWN_SCOPE } from './town-server.ts';

export async function leaveCurrentTown(browser: RallarFacade, signal: AbortSignal): Promise<void> {
    const current = browser.rooms.selected() ?? browser.rooms.state().currentRoomRef;
    if (current) {
        await leaveTown(browser, current, signal);
    }
}

/** Resolves also for a town that the server says its player is out of already. */
export async function leaveTown(browser: RallarFacade, current: GroupRef, signal: AbortSignal): Promise<void> {
    try {
        await leaveTownAsMember(browser, current, signal);
    }
    catch (error) {
        const failure = toError(error);
        if (!isApiAnswer(failure, [404]) && !isRoomLeftByLastOwner(browser.rooms, current.groupId, failure)) {
            throw failure;
        }
    }
}

async function leaveTownAsMember(browser: RallarFacade, current: GroupRef, signal: AbortSignal): Promise<void> {
    const options = { signal };
    const roomRef = { ...GRUMPY_TOWN_SCOPE, groupId: current.groupId };
    try {
        await browser.rooms.session(current).refresh(options);
    }
    catch (error) {
        if (!isApiAnswer(toError(error), [403])) {
            throw error;
        }
        // The server shows the town only to members, so the player is out: an earlier leave whose answer was lost, or a
        // removal. The platform forgets the town with a leave of its own, which the server may refuse.
        await forgetTown(browser, roomRef, signal);
        return;
    }
    const snapshot = browser.rooms.session(current).snapshot();
    const principalId = browser.session()?.clientId;
    if (!snapshot || !isSameGroupRef(snapshot.group, current)) {
        return;
    }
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

async function forgetTown(browser: RallarFacade, roomRef: GroupRef, signal: AbortSignal): Promise<void> {
    try {
        await browser.rooms.leave({ roomRef, signal });
    }
    catch (error) {
        if (!isApiAnswer(toError(error), [400, 403, 404])) {
            throw error;
        }
    }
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
