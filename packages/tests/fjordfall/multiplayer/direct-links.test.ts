import { expect, it, vi } from 'vitest';

import { createWorldOfParts } from './shared-room/large-world.ts';
import { pass, type SharedRoom } from './shared-room/shared-room.ts';
import { useSharedRooms } from './shared-room/use-shared-rooms.ts';

vi.mock('../../../../apps/fjordfall/src/multiplayer/connect-room.ts', async () => (await import('./shared-room/shared-room.ts')).createPageConnection());
vi.mock(
    '../../../../apps/fjordfall/src/world/storage/compressed-file.ts',
    async (original) => (await import('./shared-room/shared-room.ts')).createPackingOutsideTime(await original())
);
vi.mock('@shared-web/browser/rallar.ts', async () => ({ rallar: (await import('./shared-room/shared-room.ts')).createPageRallar() }));

const { openRoom, join } = useSharedRooms();

/** How long each player waits for what the other does, and what they are told, while both build and then play. */
async function playTogether(links: SharedRoom['links']) {
    const world = await createWorldOfParts(1);
    const { shared, host } = await openRoom(world);
    shared.links = links;
    const guest = await join(shared, 'guest', world);
    const time = async (happened: () => boolean) => {
        const startedAt = performance.now();
        await pass(5000, happened);
        return performance.now() - startedAt;
    };

    await pass(1000);
    guest.room.signals.send(guest.room.round, 'Wave');
    const waveMs = await time(() => host.room.signals.latest?.sender === 'guest' && guest.room.signals.latest?.sender === 'guest');
    await pass(10_000);
    const stayed = [host, guest].every(({ room }) => !room.offline);
    host.room.setPlaying(true);
    const enterMs = await time(() => !!guest.room.play);
    await pass(10_000);
    return { waveMs, enterMs, stayed, playing: !!guest.room.play && !guest.room.offline, notices: [...host.notices, ...guest.notices] };
}

it.each(['dead', 'open'] as const)('a guest stays in the room as through the server alone when the direct links are %s', async (links) => {
    const throughServer = await playTogether('none');
    expect(throughServer).toMatchObject({ stayed: true, playing: true });
    expect(throughServer.waveMs).toBeLessThan(200);
    expect(await playTogether(links)).toEqual(throughServer);
}, 30_000);
