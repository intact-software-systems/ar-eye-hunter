import { expect, it, vi } from 'vitest';

import { enterRoom } from '../../../../apps/fjordfall/src/multiplayer/enter-room.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { WorldLibrary } from '../../../../apps/fjordfall/src/world/world-library.ts';

const ports = vi.hoisted(() => ({ login: vi.fn() }));
vi.mock('@shared-web/browser/rallar.ts', () => ({ rallar: { auth: { login: ports.login } } }));

function openEntrance() {
    const world = createWorld('bay');
    const nextId = () => 'new';
    const open = async () => ({ get: async () => undefined, getAll: async () => [], set: async () => {}, close: async () => true });
    const studio = new Studio({
        library: new WorldLibrary({ nextId, now: () => 1, exclusive: (operation) => operation(), open }),
        nextId
    });
    const entered: string[] = [];
    vi.spyOn(studio, 'join').mockImplementation(async () => {
        entered.push('bay');
    });
    const account = { username: 'ada', password: 'secret', register: false, invitationCode: '' };
    return { entered, entrance: { studio, account, room: { roomId: 'bay' }, world, signal: new AbortController().signal } };
}

it('enters the room without a refusal', async () => {
    ports.login.mockResolvedValueOnce(undefined);
    const { entered, entrance } = openEntrance();
    await expect(enterRoom(entrance)).resolves.toBeUndefined();
    expect(entered).toEqual(['bay']);
});

it('refuses with the reason when the sign-in fails', async () => {
    ports.login.mockRejectedValueOnce(new Error('No such account'));
    const { entered, entrance } = openEntrance();
    expect((await enterRoom(entrance))?.message).toBe('No such account');
    expect(entered).toEqual([]);
});
