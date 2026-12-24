import { rallar } from '@shared-web/browser/rallar.ts';
import { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { RallarRecentRooms } from '@shared-web/browser/rooms/recent-rooms/rallar-recent-rooms.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';

export const ARENA_ROOM_SCOPE = { applicationId: 'ar-eye-hunter', workspaceId: 'default' };

/** The leaves in progress, by arena id. */
export const arenaLeaves = new SingleFlight<string, void>();

/** Resolves once no leave is in progress, finished or refused: one that lands after a join undoes it (D1318). */
export async function waitForArenaLeaves(): Promise<void> {
    await Promise.all(arenaLeaves.completions());
}

export const arenaRoomEntry = RallarRoomEntry.createBrowser({
    auth: rallar.auth,
    session: () => rallar.session(),
    rooms: {
        onChange: (listener, options) => rallar.rooms.onChange(listener, options),
        join: async (roomRef, options) => {
            await waitForArenaLeaves();
            options.signal?.throwIfAborted();
            return await rallar.rooms.join(roomRef, options);
        }
    }
}, { scope: ARENA_ROOM_SCOPE });
export const arenaRecentRooms = RallarRecentRooms.createBrowser(rallar, arenaRoomEntry, { scope: ARENA_ROOM_SCOPE });
