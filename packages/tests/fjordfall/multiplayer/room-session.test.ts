import { Either } from '@shared/resilience/Either.ts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isCommand } from '../../../../apps/fjordfall/src/multiplayer/room-protocol.ts';
import { RoomSession } from '../../../../apps/fjordfall/src/multiplayer/room-session.ts';
import { revisionDigest } from '../../../../apps/fjordfall/src/multiplayer/transfer.ts';
import { packWorld } from '../../../../apps/fjordfall/src/multiplayer/world-packet.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const room = vi.hoisted(() => ({
    ref: { applicationId: 'fjordfall', workspaceId: 'default', groupId: 'cove' },
    listen: vi.fn(),
    subscribe: vi.fn(),
    sendIntent: vi.fn()
}));

vi.mock('../../../../apps/fjordfall/src/multiplayer/connect-room.ts', () => ({
    resolvePrincipal: (_room: object, session: string) => session,
    connectRoom: async ({ username }: { username: string; }) => ({ own: username, director: 'host', epoch: 1, roomRef: room.ref }),
    disconnectRoom: async () => {}
}));
vi.mock('@shared-web/browser/rallar.ts', () => ({
    rallar: {
        ws: { onStatus: () => () => {} },
        director: { createRelay: () => ({ stop: () => {}, sendIntent: room.sendIntent }) },
        messages: { room: () => ({ onWs: room.listen, send: async () => {} }) },
        crdt: {
            open: async () => ({
                subscribe: room.subscribe,
                sync: async () => ({ status: 'synced' }),
                failedPendingUpdates: () => [],
                health: () => ({ lastLiveSendStatus: 'sent' }),
                applyLocal: async () => Either.ofRight({ updateId: 'accepted' }),
                close: async () => {}
            })
        }
    }
}));
beforeEach(() => {
    vi.stubGlobal('window', globalThis);
    room.sendIntent.mockResolvedValue({ status: 'sent' });
    room.listen.mockReturnValue(() => {});
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

it('rejects delayed edits across a complete play round even when the document revision has not changed', async () => {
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

const digests: string[] = [];
async function startGuest() {
    const world = createWorld('shared');
    const data = await packWorld(world);
    for (let revision = 1; revision <= 16; revision++) {
        digests[revision] = await revisionDigest({ epoch: 1, revision, data, author: 'host' });
    }
    const loaded = Promise.withResolvers<void>();
    room.subscribe.mockImplementationOnce((listener) => {
        Promise.resolve(listener({ value: { head: { revision: 2, epoch: 1, data, author: 'host' } } })).then(() => loaded.resolve());
        return () => {};
    });
    const joining = RoomSession.open({ username: 'guest', password: '', register: false, roomId: 'cove' }, world);
    await loaded.promise;
    const snapshot = (revision: number) => room.subscribe.mock.calls[0][0]({ value: { head: { revision, epoch: 1, data, author: 'host' } } });
    return { joining, world, snapshot };
}

function pulse(seq: number, revision: number, playing: boolean) {
    const deliver = room.listen.mock.calls[0][0];
    deliver({
        epoch: 1,
        seq,
        recipient: '',
        data: { kind: 'pulse', digest: digests[revision], revision, round: revision === 1 ? 0 : playing ? 3 : 2, playing }
    }, {
        senderId: 'host',
        raw: { targets: { mode: 'broadcast', scope: 'room', groupRef: room.ref } }
    });
}

it('opens the guest editor only after a matching host heartbeat and sends the first edit in that round', async () => {
    vi.useFakeTimers();
    const { joining, world } = await startGuest();
    const sent = Promise.withResolvers<{ round: number; }>();
    room.sendIntent.mockImplementationOnce(async (command) => {
        sent.resolve(command);
        return { status: 'sent' };
    });
    const initial = joining.then((guest) => guest.round);
    await vi.advanceTimersByTimeAsync(250);
    pulse(1, 1, false);
    await vi.advanceTimersByTimeAsync(500);
    pulse(2, 2, false);
    const guest = await joining;
    try {
        expect(await initial).toBe(2);
        guest.edits.edit({ ...world, name: 'First' });
        expect((await sent.promise).round).toBe(2);
    }
    finally {
        await guest.close();
    }
});

it('joins a running round directly without briefly opening the editor', async () => {
    vi.useFakeTimers();
    const { joining } = await startGuest();
    const initial = joining.then((guest) => !!guest.play);
    await vi.advanceTimersByTimeAsync(500);
    pulse(1, 2, true);
    const guest = await joining;
    try {
        expect(await initial).toBe(true);
    }
    finally {
        await guest.close();
    }
});

it('fails the join if the document exists but the host never reports a round', async () => {
    vi.useFakeTimers();
    const { joining } = await startGuest();
    const outcome = joining.then(async (guest) => {
        await guest.close();
        return 'opened';
    }, () => 'unavailable');
    await vi.advanceTimersByTimeAsync(10001);
    expect(await outcome).toBe('unavailable');
});

it('opens on the matching snapshot when the heartbeat arrives first', async () => {
    vi.useFakeTimers();
    const { joining, snapshot } = await startGuest();
    await vi.advanceTimersByTimeAsync(500);
    pulse(1, 3, true);
    await snapshot(3);
    await vi.advanceTimersByTimeAsync(50);
    const ready = await Promise.race([joining, Promise.resolve(undefined)]);
    pulse(2, 3, true);
    const guest = await joining;
    try {
        expect(ready?.play).toBeDefined();
    }
    finally {
        await guest.close();
    }
});

it('stays connected when each heartbeat leads its snapshot during continuous editing', async () => {
    vi.useFakeTimers();
    const { joining, snapshot } = await startGuest();
    await vi.advanceTimersByTimeAsync(500);
    pulse(1, 2, false);
    const guest = await joining;
    try {
        for (let revision = 3; revision <= 16; revision++) {
            await vi.advanceTimersByTimeAsync(450);
            pulse(revision - 1, revision, false);
            await vi.advanceTimersByTimeAsync(50);
            await snapshot(revision);
        }
        expect(guest.offline).toBe(false);
        expect(guest.head.revision).toBe(16);
    }
    finally {
        await guest.close();
    }
});

it('refuses nonbuilder and locked edits before a revision is published', async () => {
    const world = createWorld('shared');
    const host = await RoomSession.open({ username: 'host', password: '', register: false, roomId: '' }, world);
    try {
        const command = { kind: 'edit', round: 0, proposal: { id: 'lock', base: 1, data: await packWorld({ ...world, name: 'Forbidden' }) } } as const;
        host.access.admit('guest', false);
        host.access.assign('guest', { role: 'Spectator', team: '' });
        expect((await host.command('guest', command))?.error).toBeTruthy();
        host.access.assign('guest', { role: 'Builder', team: '' });
        host.access.locked = true;
        expect((await host.command('guest', { ...command, proposal: { ...command.proposal, id: 'new-lock' } }))?.error).toBeTruthy();
        expect(host.head.revision).toBe(1);
    }
    finally {
        await host.close();
    }
});

it('refreshes participant controls without replacing an unconfirmed edit', async () => {
    const world = createWorld('shared');
    const host = await RoomSession.open({ username: 'host', password: '', register: false, roomId: '' }, world);
    try {
        const refresh = vi.fn();
        host.attach(refresh);
        host.edits.edit({ ...world, name: 'Draft' });
        host.signal('guest', { kind: 'presence' });
        expect(refresh).toHaveBeenCalledWith({});
    }
    finally {
        await host.close();
    }
});
