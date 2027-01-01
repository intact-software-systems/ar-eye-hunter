import { expect, it, vi } from 'vitest';

import { idleInput } from '../../../../apps/fjordfall/src/play/solo-play.ts';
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

// What stands far from every player is left out of most snapshots.
it('a guest goes on playing when a direct link dies during play, and the host sees them walk', async () => {
    const world = await createWorldOfParts(1);
    const far = { ...world.objects[0], id: 'far', x: 12, z: -36 };
    const { shared, host } = await openRoom({ ...world, objects: [...world.objects, far] });
    shared.links = 'open';
    const guest = await join(shared, 'guest', world);
    host.room.setPlaying(true);
    await pass(2000, () => !!guest.room.play);

    const shown = { guestAt: 0, waiting: 0 };
    let strafe = 0;
    const frames = setInterval(() => {
        const atHost = host.room.play!.advance(.05, idleInput)!.players.find(({ id }) => id === 'guest');
        shown.guestAt = atHost?.x ?? shown.guestAt;
        shown.waiting += guest.room.play!.advance(.05, { ...idleInput, strafe }) ? 0 : 1;
    }, 50);
    await pass(1000);
    shown.waiting = 0;
    const startedAt = shown.guestAt;
    shared.links = 'dead';
    strafe = 1;
    await pass(10_000);
    clearInterval(frames);

    expect(shown.waiting).toBe(0);
    expect(Math.abs(shown.guestAt - startedAt)).toBeGreaterThan(2);
}, 30_000);
