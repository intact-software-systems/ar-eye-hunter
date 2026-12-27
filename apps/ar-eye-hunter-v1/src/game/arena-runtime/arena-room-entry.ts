import { isApiAnswer, isTemporaryApiFailure } from '@shared-web/browser/api/read-api-view.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { isRoomLeftByLastOwner } from '@shared-web/browser/rooms/entry/is-room-left-by-last-owner.ts';
import { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { RallarRecentRooms } from '@shared-web/browser/rooms/recent-rooms/rallar-recent-rooms.ts';
import { CommandTimedOutError } from '@shared/cache/Command.ts';
import { toError } from '@shared/resilience/to-error.ts';

export const ARENA_ROOM_SCOPE = { applicationId: 'ar-eye-hunter', workspaceId: 'default' };
/**
 * A player who relays for others drains for up to 12.5 s before they leave: 5 s for a new layout, 7.5 s of forwarding.
 * The rest is for the requests, and a page that returns meanwhile keeps 10 s of its 30 s attempt.
 */
const ARENA_LEAVE_LIMIT_MS = 20_000;

/** Settles with the latest leave, and never rejects. */
let latestArenaLeave: Promise<void> = Promise.resolve();

interface ArenaLeave {
    readonly roomId: string;
    readonly clientId: string;
}

/** The arena its player left while no server could be told. */
let untoldArenaLeave: ArenaLeave | undefined;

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

/**
 * Leaves the arena; its controls allow one leave at a time. An arena chosen meanwhile is entered afterwards. A leave
 * that failed for now with a failure that `standsAfter` accepts stands on this page as after `leaveArenaUntold`.
 */
export function leaveArena(
    leave: ArenaLeave,
    standsAfter: (failure: Error) => boolean
): Promise<'told' | 'untold'> {
    // Another arena that room entry still tries is the player's next one and stays.
    if (arenaRoomEntry.getState().status === 'failed' || triesArena(leave.roomId)) {
        arenaRoomEntry.cancel();
    }
    return startArenaLeave(leave, standsAfter);
}

function startArenaLeave(leave: ArenaLeave, standsAfter: (failure: Error) => boolean): Promise<'told' | 'untold'> {
    const running = leaveAndForgetArena(leave, standsAfter);
    latestArenaLeave = running.then(() => undefined, () => undefined);
    return running;
}

/** Leaves the arena on this page alone; `tellUntoldArenaLeave` tells the server once the page is connected again. */
export function leaveArenaUntold(leave: ArenaLeave): void {
    arenaRoomEntry.cancel();
    untoldArenaLeave = leave;
}

/** For a sign-out, and for a page whose connection another tab took: that tab shows the arena to its player. */
export function forgetUntoldArenaLeave(): void {
    untoldArenaLeave = undefined;
}

/** The platform still names the arena until the server is told; the page shows its player outside it. */
export function isArenaLeftUntold(roomId: string | undefined): boolean {
    return untoldArenaLeave !== undefined && untoldArenaLeave.roomId === roomId;
}

/** The player chose this arena again. */
export function keepArena(roomId: string): void {
    if (untoldArenaLeave?.roomId === roomId) {
        untoldArenaLeave = undefined;
    }
}

/** Room entry stops. It keeps no arena that its player left and the platform has returned them to since. */
export function stopArenaRoomEntry(): void {
    if (untoldArenaLeave) {
        forgetEnteredArena(untoldArenaLeave.roomId);
    }
    arenaRoomEntry.stop();
}

interface ToldArenaLeave {
    readonly told: boolean;
    /** Why the server refused: the page is then in the arena again, where its player can leave it. */
    readonly refusal: Error | undefined;
}

/**
 * Tells the server of such a leave, unless its player chose the same arena again.
 * Called before room entry resumes: a leave that lands after a join undoes it (D1318), and room entry takes over the
 * arena the platform returned to as if its player had entered it.
 * Rejects when the server gave no answer, or the connection ended; the next connection tells it again.
 */
export async function tellUntoldArenaLeave(clientId: string, isConnected: () => boolean): Promise<ToldArenaLeave> {
    const leave = untoldArenaLeave;
    if (!leave) {
        return { told: false, refusal: undefined };
    }
    let refusal: Error | undefined;
    if (leave.clientId === clientId && !choosesArena(leave.roomId)) {
        try {
            // An arena chosen since could not be reached either, and is entered afterwards.
            await startArenaLeave(leave, () => false);
        }
        catch (error) {
            const failure = toError(error);
            if (!isConnected() || isTemporaryApiFailure(failure)) {
                throw failure;
            }
            refusal = isApiAnswer(failure, [404]) ? undefined : failure;
        }
    }
    if (untoldArenaLeave === leave) {
        untoldArenaLeave = undefined;
    }
    return { told: true, refusal };
}

async function leaveAndForgetArena(
    leave: ArenaLeave,
    standsAfter: (failure: Error) => boolean
): Promise<'told' | 'untold'> {
    const { roomId } = leave;
    try {
        await leaveWithinLimit(roomId);
    }
    catch (error) {
        const failure = toError(error);
        if (isTemporaryApiFailure(failure) && standsAfter(failure)) {
            forgetEnteredArena(roomId);
            untoldArenaLeave = leave;
            return 'untold';
        }
        if (isApiAnswer(failure, [403])) {
            forgetEnteredArena(roomId);
        }
        if (isRoomLeftByLastOwner(rallar.rooms, roomId, failure)) {
            return 'told';
        }
        throw error;
    }
    forgetEnteredArena(roomId);
    return 'told';
}

/** One who opens a session of the arena only looks at it. */
function choosesArena(roomId: string): boolean {
    return triesArena(roomId) && arenaRoomEntry.getState().destination?.intent === 'join';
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
        const error = new Error('The server did not confirm in time that you left the arena. Try again.', {
            cause: new CommandTimedOutError(ARENA_LEAVE_LIMIT_MS)
        });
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
