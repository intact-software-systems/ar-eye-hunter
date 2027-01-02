import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

/** Connects the page and takes its seat in the room again; the seat itself was given before. */
export async function enterStage(rallar: RallarFacade, roomRef: GroupRef, signal: AbortSignal): Promise<void> {
    const { connected } = await rallar.start({
        connect: true,
        refreshRooms: false,
        refreshPeople: false,
        signal
    });
    if (!connected) {
        throw new Error('The page is not connected to the server.');
    }
    await rallar.rooms.join(roomRef, { presenceOnly: true, signal });
}
