import { rallar } from '@shared-web/browser/rallar.ts';
import { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { RallarRecentRooms } from '@shared-web/browser/rooms/recent-rooms/rallar-recent-rooms.ts';

export const ARENA_ROOM_SCOPE = { applicationId: 'ar-eye-hunter', workspaceId: 'default' };
/**
 * A player who relays for others drains for up to 12.5 s before they leave: 5 s for a new layout, 7.5 s of forwarding.
 * The rest is for the requests, and a page that returns meanwhile keeps 10 s of its 30 s attempt.
 */
const ARENA_LEAVE_LIMIT_MS = 20_000;

/** Settles with the latest leave, and never rejects. */
let latestArenaLeave: Promise<void> = Promise.resolve();

export const arenaRoomEntry = RallarRoomEntry.createBrowser({
    auth: rallar.auth,
    session: () => rallar.session(),
    rooms: {
        onChange: (listener, options) => rallar.rooms.onChange(listener, options),
        // A leave that lands after a join undoes it (D1318).
        join: async (roomRef, options) => {
            await waitForArenaLeave();
            options.signal?.throwIfAborted();
            return await rallar.rooms.join(roomRef, options);
        }
    }
}, { scope: ARENA_ROOM_SCOPE });
export const arenaRecentRooms = RallarRecentRooms.createBrowser(rallar, arenaRoomEntry, { scope: ARENA_ROOM_SCOPE });

/** Resolves once no leave is running, whether it finished, was refused or ran out of time. */
export function waitForArenaLeave(): Promise<void> {
    return latestArenaLeave;
}

/** Leaves the arena; its controls allow one leave at a time. An arena chosen meanwhile is entered afterwards. */
export function leaveArena(roomId: string, principalId: string): Promise<void> {
    const leave = leaveAndForgetArena(roomId, principalId);
    latestArenaLeave = leave.catch(() => undefined);
    return leave;
}

async function leaveAndForgetArena(roomId: string, principalId: string): Promise<void> {
    // What room entry still tries, or failed at, ends here; whatever it holds afterwards was chosen since.
    if (['pending', 'joining', 'failed'].includes(arenaRoomEntry.getState().status)) {
        arenaRoomEntry.cancel();
    }
    try {
        await leaveWithinLimit(roomId);
    }
    catch (error) {
        // The player is still in the arena, so a hidden page returns to it unless they chose another.
        if (arenaRoomEntry.getState().status === 'idle') {
            arenaRoomEntry.returnTo({ ...ARENA_ROOM_SCOPE, groupId: roomId }, principalId);
        }
        throw error;
    }
    // Room entry hears of no leave once the page was hidden, and would return its player to the arena.
    const { status, destination } = arenaRoomEntry.getState();
    if (status === 'entered' && destination?.roomRef.groupId === roomId) {
        arenaRoomEntry.cancel();
    }
}

/** Races the limit as well: a relaying player's departure goes on although its signal aborted. */
async function leaveWithinLimit(roomId: string): Promise<void> {
    const limit = new AbortController();
    const expired = Promise.withResolvers<never>();
    const timeout = setTimeout(() => {
        const error = new Error('The server did not confirm in time that you left the arena. Try again.');
        expired.reject(error);
        limit.abort(error);
    }, ARENA_LEAVE_LIMIT_MS);
    try {
        await Promise.race([rallar.rooms.leave({ roomId, signal: limit.signal }), expired.promise]);
    }
    finally {
        clearTimeout(timeout);
    }
}
