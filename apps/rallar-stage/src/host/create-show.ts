import type { BrowserRallarRooms } from '@shared-web/browser/rooms/browser-rallar-rooms.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { startShow } from '../show/show-state.ts';
import { STAGE_SCOPE } from '../show/show-topic.ts';
import { startHostedShow } from './hosted-show.ts';
import { writeSavedShow, type SavedShow } from './saved-show.ts';
import { issueStageInvitation } from './stage-invitation.ts';

/** The host, the big screen and 16 guests. */
const STAGE_CAPACITY = 18;
/** The longest the server takes. An empty room closes after it, so a show prepared in the morning is there at night. */
const EMPTY_ROOM_GRACE_MS = 24 * 60 * 60_000;

/**
 * A room of the host's account: only its owner may give others rights on a topic. Guests enter by invitation alone.
 * The browser keeps a copy, from which a reload goes on.
 */
export async function createShow(
    rooms: BrowserRallarRooms,
    hostPrincipalId: string,
    showName: string
): Promise<SavedShow> {
    const { group } = await rooms.create({
        scope: STAGE_SCOPE,
        displayName: showName,
        joinMode: 'invite-only',
        directoryListing: 'unlisted',
        retention: { mode: 'temporary', reconnectGraceMs: EMPTY_ROOM_GRACE_MS },
        maxMembers: STAGE_CAPACITY
    });
    const roomRef = { ...STAGE_SCOPE, groupId: group.groupId };
    try {
        const invitation = await issueStageInvitation(rooms, roomRef);
        const saved = {
            roomId: group.groupId,
            invitation,
            ...startHostedShow(startShow(showName, invitation.secret))
        };
        await writeSavedShow(hostPrincipalId, saved);
        return saved;
    }
    catch (error) {
        // Nobody could come back to this room, and the host's next try makes another one.
        await rooms.archive(roomRef).catch((failure) =>
            console.warn('The unused room stays open:', toError(failure).message)
        );
        throw error;
    }
}
