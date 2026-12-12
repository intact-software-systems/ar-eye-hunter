import { Either } from '@shared/resilience/Either.ts';
import { afterEach, expect, it, vi } from 'vitest';
import { isCommand } from '../../../../apps/fjordfall/src/multiplayer/room-protocol.ts';
import { RoomSession } from '../../../../apps/fjordfall/src/multiplayer/room-session.ts';
import { packWorld } from '../../../../apps/fjordfall/src/multiplayer/world-packet.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

vi.mock('../../../../apps/fjordfall/src/multiplayer/connect-room.ts', () => ({
    connectRoom: async () => ({ own: 'host', director: 'host', epoch: 1, roomRef: { applicationId: 'fjordfall', workspaceId: 'default', groupId: 'cove' } }),
    disconnectRoom: async () => {}
}));
vi.mock('@shared-web/browser/rallar.ts', () => ({
    rallar: {
        ws: { onStatus: () => () => {} },
        director: { createRelay: () => ({ stop: () => {} }) },
        messages: { room: () => ({ onWs: () => () => {}, send: async () => {} }) },
        crdt: {
            open: async () => ({
                failedPendingUpdates: () => [],
                health: () => ({ lastLiveSendStatus: 'sent' }),
                applyLocal: async () => Either.ofRight({ updateId: 'accepted' }),
                close: async () => {}
            })
        }
    }
}));
afterEach(() => vi.unstubAllGlobals());

it('rejects delayed edits across a complete play round even when the document revision has not changed', async () => {
    vi.stubGlobal('window', globalThis);
    const world = createWorld('shared');
    const host = await RoomSession.open({ username: 'host', password: '', register: false, roomId: '' }, world);
    try {
        const proposal = { id: 'late', base: host.head.revision, data: await packWorld({ ...world, name: 'Late' }) };
        const delayed = { kind: 'edit', round: host.round, proposal } as const;
        host.setPlaying(true);
        host.setPlaying(false);
        const result = await host.command('guest', delayed);
        expect(host.round).toBe(2);
        expect(result?.error).toBeTruthy();
        expect(host.head.world).toEqual(world);
        const fresh = { ...delayed, round: host.round, proposal: { ...proposal, id: 'fresh' } };
        expect(isCommand(fresh)).toBe(true);
        expect(isCommand({ kind: 'edit', proposal })).toBe(false);
        expect((await host.command('guest', fresh))?.error).toBe('');
        expect(host.head.revision).toBe(2);
    }
    finally {
        await host.close();
    }
});
