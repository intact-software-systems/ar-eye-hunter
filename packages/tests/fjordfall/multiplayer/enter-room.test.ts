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
    const join = vi.spyOn(studio, 'join').mockResolvedValue();
    const account = { username: 'ada', password: 'secret', register: false, invitationCode: '' };
    return { join, entrance: { studio, account, room: { roomId: 'bay' }, world, signal: new AbortController().signal } };
}

it('enters the room without a refusal', async () => {
    ports.login.mockResolvedValueOnce(undefined);
    const { join, entrance } = openEntrance();
    await expect(enterRoom(entrance)).resolves.toBeUndefined();
    expect(join).toHaveBeenCalledOnce();
});

it('refuses with the reason when the sign-in fails', async () => {
    ports.login.mockRejectedValueOnce(new Error('No such account'));
    const { join, entrance } = openEntrance();
    expect((await enterRoom(entrance))?.message).toBe('No such account');
    expect(join).not.toHaveBeenCalled();
});
