import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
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

interface UntoldArenaLeave {
    readonly roomId: string;
    readonly clientId: string;
}

/** The arena its player left while no server could be told. */
let untoldArenaLeave: UntoldArenaLeave | undefined;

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
export function leaveArena(roomId: string): Promise<void> {
    const leave = leaveAndForgetArena(roomId);
    latestArenaLeave = leave.catch(() => undefined);
    return leave;
}

/** Leaves the arena on this page alone; `tellUntoldArenaLeave` tells the server once the page is connected again. */
export function leaveArenaUntold(leave: UntoldArenaLeave): void {
    arenaRoomEntry.cancel();
    untoldArenaLeave = leave;
}

/**
 * Tells the server of such a leave, unless its player chose the same arena again, and answers whether there was one.
 * Called before room entry resumes: a leave that lands after a join undoes it (D1318), and room entry takes over the
 * arena the platform returned to as if its player had entered it.
 * Rejects as `leaveArena` does: the page is then in the arena again, where its player can leave it. A connection that
 * ended meanwhile leaves it to the next.
 */
export async function tellUntoldArenaLeave(clientId: string, isConnected: () => boolean): Promise<boolean> {
    const leave = untoldArenaLeave;
    if (!leave) {
        return false;
    }
    try {
        if (leave.clientId === clientId && !triesArena(leave.roomId)) {
            await leaveArena(leave.roomId);
        }
        return true;
    }
    finally {
        if (isConnected()) {
            untoldArenaLeave = undefined;
        }
    }
}

async function leaveAndForgetArena(roomId: string): Promise<void> {
    // Another arena that room entry still tries is the player's next one and stays.
    if (arenaRoomEntry.getState().status === 'failed' || triesArena(roomId)) {
        arenaRoomEntry.cancel();
    }
    try {
        await leaveWithinLimit(roomId);
    }
    catch (error) {
        // A last owner stays a member, but is out of the arena as after a leave that succeeds (D1327).
        if (error instanceof Error && error.cause instanceof ApiHttpError && error.cause.status === 403) {
            forgetEnteredArena(roomId);
        }
        throw error;
    }
    forgetEnteredArena(roomId);
}

function triesArena(roomId: string): boolean {
    const { status, destination } = arenaRoomEntry.getState();
    return ['pending', 'joining'].includes(status) && destination?.roomRef.groupId === roomId;
}

/** Room entry hears of no leave once the page was hidden, and would return its player to the arena. */
function forgetEnteredArena(roomId: string): void {
    const { status, destination } = arenaRoomEntry.getState();
    if (status === 'entered' && destination?.roomRef.groupId === roomId) {
        arenaRoomEntry.cancel();
    }
}

/**
 * Races the limit as well: a relaying player's departure goes on although its signal aborted. Its errors are sentences
 * for the player.
 */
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
    catch (error) {
        throw limit.signal.aborted
            ? error
            : new Error('The server did not confirm that you left the arena. Try again.', { cause: error });
    }
    finally {
        clearTimeout(timeout);
    }
}
