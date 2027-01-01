import { afterEach, beforeEach, vi } from 'vitest';

import { createTrout } from '../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createObject, type FjordWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { during, SharedRoom, type Player } from './shared-room.ts';

/** Rooms on fake time for the cases of a file. Every player has left once a case is over. */
export function useSharedRooms() {
    const players: Player[] = [];
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
        vi.stubGlobal('window', globalThis);
    });
    afterEach(async () => {
        await during(Promise.all(players.splice(0).map(({ room }) => room.close())));
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    async function openRoom(world: FjordWorld) {
        const shared = new SharedRoom();
        const host = await during(shared.open(world));
        players.push(host);
        return { shared, host };
    }

    async function join(shared: SharedRoom, session: string, world: FjordWorld) {
        const guest = await during(shared.join(session, world));
        players.push(guest);
        return guest;
    }

    return { openRoom, join };
}

/** Edits as the studio does: on top of what the player sees. */
export function rename({ room }: Player, name: string) {
    room.edits.edit({ ...room.world, name });
}

export function addTrout({ room }: Player) {
    const { world } = room;
    const trout = { ...createObject(world, 'trout', { x: 9, z: 7.6 }), sketch: createTrout() };
    room.edits.edit({ ...world, objects: [...world.objects, trout] });
}
