import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { Either } from '@shared/resilience/Either.ts';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { drawingGift } from '../../../../apps/fjordfall/src/library/drawing-gift.ts';
import { RoomLink } from '../../../../apps/fjordfall/src/multiplayer/channels/room-link.ts';
import { absentSender, isCommand, isTransmission } from '../../../../apps/fjordfall/src/multiplayer/channels/room-protocol.ts';
import type { RoomChange } from '../../../../apps/fjordfall/src/multiplayer/publication/room-edits.ts';
import { revisionDigest, splitTransfer } from '../../../../apps/fjordfall/src/multiplayer/publication/transfer.ts';
import { packWorld } from '../../../../apps/fjordfall/src/multiplayer/publication/world-packet.ts';
import { RoomSession } from '../../../../apps/fjordfall/src/multiplayer/room-session.ts';
import { assemble } from '../../../../apps/fjordfall/src/parts/assembly/invention.ts';
import { idleInput } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const room = vi.hoisted(() => ({
    disconnected: new Set<string>(),
    ref: { applicationId: 'fjordfall', workspaceId: 'default', groupId: 'cove' },
    listen: vi.fn(),
    send: vi.fn(),
    subscribe: vi.fn(),
    sendIntent: vi.fn(),
    connected: true,
    watch: { dropped: () => {}, lost: () => {} }
}));

vi.mock('../../../../apps/fjordfall/src/multiplayer/connect-room.ts', () => ({
    resolvePrincipal: (_room: object, session: string) => room.disconnected.has(session) ? undefined : session,
    connectRoom: async ({ roomId }: { roomId: string; }) => ({ own: roomId ? 'guest' : 'host', director: 'host', epoch: 1, roomRef: room.ref }),
    disconnectRoom: async () => {},
    isRoomReachable: () => room.connected,
    watchRoomConnection: (_room: object, watch: typeof room.watch) => {
        room.watch = watch;
        return () => {};
    }
}));
vi.mock('@shared-web/browser/rallar.ts', () => ({
    rallar: {
        director: { createRelay: () => ({ stop: () => {}, sendIntent: room.sendIntent }) },
        messages: {
            room: () => ({ onWs: room.listen, send: room.send }),
            readUsage: () => ({ own: { bytes: 0 }, limits: { maxBytes: 4_194_304 } })
        },
        crdt: {
            open: async () => ({
                subscribe: room.subscribe,
                sync: async () => ({ status: 'synced' }),
                failedPendingUpdates: () => [],
                pendingUpdates: () => [],
                health: () => ({ pendingUpdateCount: 0, seenUpdateCount: 0 }),
                applyLocal: async () => Either.ofRight({ updateId: 'accepted' }),
                close: async () => {}
            })
        }
    }
}));
beforeEach(() => {
    vi.stubGlobal('window', globalThis);
    room.sendIntent.mockResolvedValue({ status: 'sent' });
    room.send.mockResolvedValue({ status: 'sent' });
    room.listen.mockReturnValue(() => {});
});
afterEach(() => {
    room.disconnected.clear();
    room.connected = true;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

it('rejects delayed edits across a complete play round even when the document revision has not changed', async () => {
    const world = createWorld('shared');
    const host = await RoomSession.open({ roomId: '' }, world);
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
async function startGuest(world = createWorld('shared')) {
    const data = await packWorld(world);
    for (let revision = 1; revision <= 16; revision++) {
        digests[revision] = await revisionDigest({ epoch: 1, revision, data, author: 'host' });
    }
    const loaded = Promise.withResolvers<void>();
    room.subscribe.mockImplementationOnce((listener) => {
        Promise.resolve(listener({ value: { head: { revision: 2, epoch: 1, data, author: 'host' } } })).then(() => loaded.resolve());
        return () => {};
    });
    const joining = RoomSession.open({ roomId: 'cove' }, world);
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
    const host = await RoomSession.open({ roomId: '' }, world);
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
    const host = await RoomSession.open({ roomId: '' }, world);
    try {
        const refresh = vi.fn();
        host.attach(refresh);
        host.edits.edit({ ...world, name: 'Draft' });
        host.signal('guest', { kind: 'presence' });
        expect(refresh).toHaveBeenCalledWith({});
        refresh.mockClear();
        host.access.assign('guest', { role: 'Player', team: '' });
        expect(refresh).toHaveBeenCalledWith({});
    }
    finally {
        await host.close();
    }
});

const drawing = { ...createWorld('shared'), sketch: createTrout() };
const fish = createObject(drawing, 'fish', { x: -5, z: 3 });
const dock = createObject(drawing, 'dock', { x: 5, z: 3 });
const workshop = { ...drawing, objects: [fish, dock] };
const login = { roomId: '' };

function claim(object: string, seq = 1) {
    return {
        kind: 'lease',
        round: 0,
        operation: 'claim',
        object,
        seq,
        id: 'request-' + seq,
        base: 1,
        stamp: Math.floor(performance.now())
    } as const;
}

it('admits one editor per creation, keeps other objects editable and requires a matching actor and token', async () => {
    const host = await RoomSession.open(login, workshop);
    try {
        const request = claim(fish.id);
        expect(isCommand(request)).toBe(true);
        const [first, second] = await Promise.all([host.command('guest', request), host.command('other', request)]);
        expect(first?.error).toBe('');
        expect(second?.error).toBeTruthy();
        expect(await host.leases.acquire(fish)).toBe(false);
        const token = host.leases.snapshot()[0].token;
        const data = await packWorld({ ...workshop, objects: [{ ...fish, name: 'Red' }, dock] });
        const proposal = { base: 1, data, lease: token, id: 'forged' };
        const edit = { kind: 'edit', round: 0, proposal } as const;
        expect(isCommand(edit)).toBe(true);
        expect((await host.command('other', edit))?.error).toBeTruthy();
        expect((await host.command('host', { ...edit, proposal: { base: 1, data, id: 'bypass' } }))?.error).toBeTruthy();
        const unrelated = await packWorld({ ...workshop, objects: [fish, { ...dock, name: 'Blue' }] });
        expect((await host.command('host', { ...edit, proposal: { base: 1, data: unrelated, id: 'other' } }))?.error).toBe('');
        expect((await host.command('guest', edit))?.error).toBe('');
        expect(host.head.world.objects.map((item) => item.name)).toEqual(['Red', 'Blue']);
        expect(host.leases.list).toEqual([]);
        expect((await host.command('other', claim(fish.id, 2)))?.error).toBeTruthy();
    }
    finally {
        await host.close();
    }
});

it('refuses a claim received during a lock even when unlocked before the next document turn', async () => {
    const host = await RoomSession.open(login, workshop);
    try {
        host.access.locked = true;
        const pending = host.command('guest', claim(fish.id));
        host.access.locked = false;
        expect((await pending)?.error).toBeTruthy();
        expect(host.leases.list).toEqual([]);
        expect((await host.command('guest', claim(fish.id, 2)))?.error).toBe('');
    }
    finally {
        await host.close();
    }
});

it('revokes only the affected queued claim when object permissions change during a publication', async () => {
    const host = await RoomSession.open(login, workshop);
    try {
        const data = await packWorld({ ...workshop, name: 'New name' });
        const writing = host.command('host', { kind: 'edit', round: 0, proposal: { id: 'rename', data, base: 1 } });
        const revoked = host.command('guest', claim(fish.id));
        const allowed = host.command('other', claim(dock.id));
        host.access.lock(fish.id, { owner: 'host', team: '', drive: true, carry: true });
        host.access.lock(fish.id, { owner: '', team: '', drive: true, carry: true });
        expect((await writing)?.error).toBe('');
        expect((await revoked)?.error).toBeTruthy();
        expect((await allowed)?.error).toBe('');
        expect(host.leases.list).toMatchObject([{ owner: 'other', object: dock.id }]);
        expect((await host.command('guest', claim(fish.id, 2)))?.error).toBe('');
    }
    finally {
        await host.close();
    }
});

it('rejects applying an old draft under a newer lease even when the changed fields merge', async () => {
    const host = await RoomSession.open(login, workshop);
    try {
        const renamed = { ...fish, name: 'Renamed' };
        const data = await packWorld({ ...workshop, objects: [renamed, dock] });
        await host.command('guest', { kind: 'edit', round: 0, proposal: { base: 1, data, id: 'rename' } });
        expect(await host.leases.acquire(renamed)).toBe(true);
        const resized = { ...fish, sketch: { ...fish.sketch, depth: 4 } };
        const stale = await packWorld({ ...workshop, objects: [resized, dock] });
        const proposal = { id: 'old', data: stale, base: 1, lease: host.leases.token(fish.id) };
        expect((await host.command('host', { kind: 'edit', round: 0, proposal }))?.error).toBeTruthy();
        expect(host.head.world.objects[0]).toEqual(renamed);
    }
    finally {
        await host.close();
    }
});

it('cancels before an async apply and refuses the old proof even after the same editor reacquires', async () => {
    const host = await RoomSession.open(login, workshop);
    try {
        expect(await host.leases.acquire(fish)).toBe(true);
        const lease = host.leases.token(fish.id)!;
        const data = await packWorld({ ...workshop, objects: [dock] });
        const pending = host.command('host', { kind: 'edit', round: 0, proposal: { lease, base: 1, data, id: 'late' } });
        host.leases.release();
        expect((await pending)?.error).toBeTruthy();
        expect(await host.leases.acquire(fish)).toBe(true);
        expect(host.leases.token(fish.id)).not.toBe(lease);
        const replay = { kind: 'edit', round: 0, proposal: { lease, base: 1, data, id: 'replay' } } as const;
        expect((await host.command('host', replay))?.error).toBeTruthy();
        expect(host.head.world).toEqual(workshop);
        host.edits.edit({ ...workshop, objects: [{ ...fish, speed: 5 }, dock] }, host.leases.token(fish.id));
        await expect.poll(() => host.head.world.objects[0].speed).toBe(5);
        expect(host.leases.list).toEqual([]);
    }
    finally {
        await host.close();
    }
});

it('expires silent leases, ignores forged renewals and clears previews on departure or permission loss', async () => {
    vi.useFakeTimers();
    const host = await RoomSession.open(login, workshop);
    try {
        const request = claim(fish.id);
        await host.command('guest', request);
        const token = host.leases.snapshot()[0].token;
        const preview = { name: 'Salmon', depth: 4, pixels: 'ffeecc'.repeat(256) };
        const live = { kind: 'lease-live', round: 0, token, stamp: 0, preview } as const;
        const packet = { epoch: 1, recipient: '', seq: 2, data: live };
        expect(isTransmission(packet)).toBe(true);
        expect(isTransmission({ ...packet, data: { ...live, preview: { ...preview, pixels: preview.pixels + '0' } } })).toBe(false);
        host.signal('other', live);
        expect(host.leases.list[0].preview).toBeUndefined();
        await vi.advanceTimersByTimeAsync(2500);
        host.signal('guest', { ...live, stamp: 2500 });
        await vi.advanceTimersByTimeAsync(2500);
        expect(host.leases.list[0].preview).toEqual(preview);
        expect(host.head.world).toEqual(workshop);
        host.signal('other', { ...live, stamp: 5000 });
        await vi.advanceTimersByTimeAsync(2500);
        expect(host.leases.list).toEqual([]);
        host.signal('guest', { ...live, stamp: 7500 });
        await host.command('guest', request);
        expect(host.leases.list).toEqual([]);
        await host.command('guest', claim(fish.id, 2));
        expect(host.leases.list).toHaveLength(1);
        host.access.assign('guest', { role: 'Player', team: '' });
        await vi.advanceTimersByTimeAsync(500);
        expect(host.leases.list).toEqual([]);
        host.access.assign('guest', { role: 'Builder', team: '' });
        await host.command('guest', claim(fish.id, 3));
        expect(host.leases.list).toHaveLength(1);
        await host.command('guest', { kind: 'depart', round: 0 });
        expect(host.leases.list).toEqual([]);
    }
    finally {
        await host.close();
    }
});

it('rejects delayed renewals that only echo the original pulse and cancels on temporary revocation', async () => {
    vi.useFakeTimers();
    const host = await RoomSession.open(login, workshop);
    try {
        await host.command('guest', claim(fish.id));
        const token = host.leases.snapshot()[0].token;
        await vi.advanceTimersByTimeAsync(3500);
        host.signal('guest', { kind: 'lease-live', round: 0, stamp: 0, token });
        await vi.advanceTimersByTimeAsync(1000);
        expect(host.leases.list).toEqual([]);
        await host.command('guest', claim(fish.id, 2));
        expect(host.leases.list).toHaveLength(1);
        host.access.locked = true;
        host.access.locked = false;
        expect(host.leases.list).toEqual([]);
    }
    finally {
        await host.close();
    }
});

it('requires a host grant in the current room and epoch before publishing a bounded preview, then clears on host loss', async () => {
    vi.useFakeTimers();
    const { joining } = await startGuest(workshop);
    await vi.advanceTimersByTimeAsync(500);
    pulse(1, 2, false);
    const guest = await joining;
    try {
        const waiting = guest.leases.acquire(fish);
        const request = room.sendIntent.mock.calls[0][0];
        expect(isCommand(request)).toBe(true);
        const grant = { owner: 'guest', object: fish.id, token: 'token', request: request.id, base: 2 };
        const data = { kind: 'pulse', digest: digests[2], revision: 2, round: 2, stamp: 500, playing: false, leases: [grant] };
        const packet = { data, epoch: 1, recipient: '', seq: 2 };
        const message = { senderId: 'host', raw: { targets: { mode: 'broadcast', scope: 'room', groupRef: room.ref } } };
        const deliver = room.listen.mock.calls[0][0];
        deliver(packet, { ...message, senderId: 'other' });
        deliver({ ...packet, epoch: 2 }, message);
        deliver(packet, { ...message, raw: { targets: { ...message.raw.targets, groupRef: { ...room.ref, groupId: 'elsewhere' } } } });
        expect(guest.leases.list).toEqual([]);
        deliver(packet, message);
        expect(await waiting).toBe(true);
        guest.leases.preview({ ...fish, name: 'Salmon' });
        await vi.advanceTimersByTimeAsync(500);
        const live = room.send.mock.calls.find(([sent]) => sent.data.kind === 'lease-live')![0];
        expect(isTransmission(live)).toBe(true);
        expect(live.data.preview.pixels).toHaveLength(1536);
        expect(live.data.preview.name).toBe('Salmon');
        expect(guest.head.world).toEqual(workshop);
        await vi.advanceTimersByTimeAsync(6500);
        expect(guest.offline).toBe(true);
        expect(guest.leases.list).toEqual([]);
    }
    finally {
        await guest.close();
    }
});

it('does not re-admit a signed-out session on delayed presence or a queued edit', async () => {
    const world = createWorld('shared');
    const host = await RoomSession.open({ roomId: '' }, world);
    try {
        host.signal('guest', { kind: 'presence' });
        expect(host.access.members.has('guest')).toBe(true);
        await host.command('guest', { kind: 'depart', round: host.round });
        expect(host.access.members.has('guest')).toBe(false);
        host.signal('guest', { kind: 'presence' });
        expect.soft(host.access.members.has('guest')).toBe(false);
        const proposal = { id: 'queued', base: 1, data: await packWorld({ ...world, name: 'Delayed' }) };
        await host.command('guest', { kind: 'edit', round: host.round, proposal });
        expect(host.head.revision).toBe(1);
        host.signal('new-session', { kind: 'presence' });
        expect(host.access.members.has('new-session')).toBe(true);
    }
    finally {
        await host.close();
    }
});

it('explains a view-only refusal for both complete edits and transfers without waiting for expiry', async () => {
    const world = createWorld('shared');
    const host = await RoomSession.open({ roomId: '', invitation: 'View only' }, world);
    try {
        const proposal = { id: 'blocked', base: 1, data: await packWorld({ ...world, name: 'Change' }) };
        const result = await host.command('guest', { kind: 'edit', round: 0, proposal });
        expect.soft(result?.error).toContain('Spectator');
        const part = { ...proposal, id: 'parts', index: 0, manifest: { count: 2, digest: 'unused' } };
        const refused = await host.command('guest', { kind: 'chunk', round: 0, part });
        expect(refused?.error).toContain('Spectator');
        expect(host.head.revision).toBe(1);
    }
    finally {
        await host.close();
    }
});

it('cancels an active workshop grant and refuses queued work outside a changed area', async () => {
    const host = await RoomSession.open(login, workshop);
    try {
        expect((await host.command('guest', claim(fish.id)))?.error).toBe('');
        host.access.setArea('guest', 'East half');
        expect(host.leases.list).toEqual([]);
        expect((await host.command('guest', claim(fish.id, 2)))?.error).toBeTruthy();
        expect((await host.command('guest', claim(dock.id, 3)))?.error).toBe('');
        const data = await packWorld({ ...workshop, objects: [{ ...fish, x: -6 }, dock] });
        const result = await host.command('guest', { kind: 'edit', round: 0, proposal: { id: 'outside', base: 1, data } });
        expect(result?.error).toContain('East half');
        expect(host.head.revision).toBe(1);
    }
    finally {
        await host.close();
    }
});

it('restores only a reviewed version as a new revision and rejects edits based on the old timeline', async () => {
    const host = await RoomSession.open(login, workshop);
    try {
        const data = await packWorld({ ...workshop, name: 'New build' });
        await host.command('guest', { kind: 'edit', round: 0, proposal: { base: 1, id: 'name', data } });
        expect(host.versions.map((entry) => entry.revision)).toEqual([2, 1]);
        expect(await host.restoreVersion(1, 1)).toMatch(/changed/i);
        expect(await host.restoreVersion(0, 2)).toMatch(/expired/i);
        expect(host.head.revision).toBe(2);
        const changes: RoomChange[] = [];
        host.attach((change) => changes.push(change));
        expect(await host.restoreVersion(1, 2)).toBeUndefined();
        expect(host.head.revision).toBe(3);
        expect(host.head.world).toEqual(workshop);
        expect(changes.at(-1)?.resetHistory).toBe(true);
        const late = await packWorld({ ...workshop, name: 'New build', objects: [{ ...fish, x: -7 }, dock] });
        const result = await host.command('guest', { kind: 'edit', round: 0, proposal: { base: 2, id: 'late', data: late } });
        expect(result?.error).toBeTruthy();
        expect(host.head.revision).toBe(3);
        expect(await host.restoreVersion(2, 3)).toBeUndefined();
        expect(host.head.world.name).toBe('New build');
    }
    finally {
        await host.close();
    }
});

it('keeps restoration out of active workshops and play and expires old versions', async () => {
    const host = await RoomSession.open(login, workshop);
    try {
        for (let base = 1; base <= 16; base++) {
            const data = await packWorld({ ...workshop, name: 'v' + base });
            await host.command('host', { kind: 'edit', round: 0, proposal: { base, id: 'edit' + base, data } });
        }
        expect(host.versions).toHaveLength(16);
        expect(await host.restoreVersion(1, 17)).toMatch(/expired/i);
        expect((await host.command('guest', { ...claim(fish.id), base: 17 }))?.error).toBe('');
        expect(await host.restoreVersion(2, 17)).toMatch(/workshop/i);
        host.setPlaying(true);
        expect(await host.restoreVersion(2, 17)).toMatch(/play/i);
        expect(host.head.revision).toBe(17);
    }
    finally {
        await host.close();
    }
});

it('resets guest undo once even when the first snapshot after restoration has another edit', async () => {
    vi.useFakeTimers();
    const { joining, snapshot } = await startGuest();
    await vi.advanceTimersByTimeAsync(500);
    pulse(1, 2, false);
    const guest = await joining;
    try {
        expect(guest.versions).toEqual([]);
        expect(await guest.restoreVersion(1, 2)).toMatch(/owner/i);
        const changes: RoomChange[] = [];
        guest.attach((change) => changes.push(change));
        for (const revision of [4, 5]) {
            const data = { kind: 'pulse', revision, digest: digests[revision], playing: false, round: 2, restoredAt: 3 };
            const packet = { epoch: 1, seq: revision, recipient: '', data };
            expect.soft(isTransmission(packet)).toBe(true);
            room.listen.mock.calls[0][0](packet, { senderId: 'host', raw: { targets: { mode: 'broadcast', scope: 'room', groupRef: room.ref } } });
            await snapshot(revision);
            await vi.advanceTimersByTimeAsync(50);
        }
        expect(changes.filter((change) => change.world).map((change) => change.resetHistory)).toEqual([true, false]);
    }
    finally {
        await guest.close();
    }
});

it('rejects stale workshop requests after restoration even for identical objects', async () => {
    const host = await RoomSession.open(login, workshop);
    try {
        const data = await packWorld({ ...workshop, name: 'Edited' });
        const spoof = await host.command('guest', { kind: 'edit', round: 0, proposal: { base: 1, id: 'restore', data } });
        expect(spoof?.error).toBeTruthy();
        await host.command('host', { kind: 'edit', round: 0, proposal: { base: 1, id: 'rename', data } });
        expect(await host.restoreVersion(1, 2)).toBeUndefined();
        expect((await host.command('guest', claim(fish.id)))?.error).toBeTruthy();
        expect((await host.command('guest', { ...claim(fish.id, 2), base: 3 }))?.error).toBe('');
    }
    finally {
        await host.close();
    }
});

it('holds a workshop draft until owner approval and rechecks the grant on acceptance', async () => {
    const host = await RoomSession.open(login, workshop);
    try {
        host.reviews.required = true;
        await host.command('guest', claim(fish.id));
        const lease = host.leases.snapshot()[0].token;
        const data = await packWorld({ ...workshop, objects: [{ ...fish, name: 'New fish' }, dock] });
        const request = (id: string) => host.command('guest', { kind: 'edit', round: 0, proposal: { id, base: 1, data, lease } });
        const declined = request('one');
        await expect.poll(() => host.reviews.pending.length).toBe(1);
        expect(host.head.world).toEqual(workshop);
        expect(host.reviews.pending[0].item.name).toBe('New fish');
        host.reviews.decide(host.reviews.pending[0], false);
        expect((await declined)?.error).toMatch(/returned/i);
        const second = request('two');
        await expect.poll(() => host.reviews.pending.length).toBe(1);
        const stale = host.reviews.pending[0];
        host.access.locked = true;
        host.access.locked = false;
        host.reviews.decide(stale, true);
        expect((await second)?.error).toBeTruthy();
        expect(host.head.revision).toBe(1);
        await host.command('guest', claim(fish.id, 2));
        const next = host.leases.snapshot()[0].token;
        const third = host.command('guest', { kind: 'edit', round: 0, proposal: { id: 'three', base: 1, data, lease: next } });
        await expect.poll(() => host.reviews.pending.length).toBe(1);
        host.reviews.decide(stale, true);
        expect(host.reviews.pending.length).toBe(1);
        host.reviews.decide(host.reviews.pending[0], true);
        expect((await third)?.error).toBe('');
        expect(host.head.world.objects[0].name).toBe('New fish');
    }
    finally {
        await host.close();
    }
});

it('cannot bypass workshop review by sending a changed shape without the grant', async () => {
    const host = await RoomSession.open(login, workshop);
    try {
        host.reviews.required = true;
        const changed = { ...fish, sketch: { ...fish.sketch, depth: 3 } };
        const data = await packWorld({ ...workshop, objects: [changed, dock] });
        const result = await host.command('guest', { kind: 'edit', round: 0, proposal: { id: 'skip', base: 1, data } });
        expect(result?.error).toContain('Edit creation');
        const move = await packWorld({ ...workshop, objects: [{ ...fish, x: -6 }, dock] });
        expect((await host.command('guest', { kind: 'edit', round: 0, proposal: { id: 'move', base: 1, data: move } }))?.error).toBe('');
        expect(host.head.world.objects[0].sketch.depth).toBe(fish.sketch.depth);
    }
    finally {
        await host.close();
    }
});

it('relays preset drawing notes for active guests only and expires markers without editing the world', async () => {
    const host = await RoomSession.open(login, workshop);
    try {
        const note = { kind: 'quick', round: 0, phrase: 'Paint here', cell: 135 } as const;
        const packet = { epoch: 1, seq: 1, recipient: 'host', data: note };
        expect.soft(isTransmission(packet)).toBe(true);
        for (const patch of [{ phrase: 'typed text' }, { cell: 4096 }, { cell: -1 }, { text: 'extra' }, { phrase: 'Wave' }]) {
            expect(isTransmission({ ...packet, data: { ...note, ...patch } })).toBe(false);
        }
        host.signal('guest', { ...note, round: 1 });
        expect(host.signals.latest).toBeUndefined();
        host.signal('guest', note);
        expect(host.signals.latest).toMatchObject({ phrase: 'Paint here', cell: 135 });
        const sent = room.send.mock.calls.filter(([packet]) => packet.data.kind === 'announcement');
        expect(sent).toHaveLength(1);
        expect(isTransmission(sent[0][0])).toBe(true);
        host.signal('guest', { ...note, cell: 136 });
        expect(host.signals.latest?.cell).toBe(135);
        host.signals.expire(performance.now() + 15000);
        expect(host.signals.latest).toBeUndefined();
        await host.command('guest', { kind: 'depart', round: 0 });
        host.signal('guest', note);
        expect(host.signals.latest).toBeUndefined();
        expect(host.head.revision).toBe(1);
    }
    finally {
        await host.close();
    }
});

it('only displays the director’s quick messages for the current round', async () => {
    vi.useFakeTimers();
    const { joining } = await startGuest();
    await vi.advanceTimersByTimeAsync(500);
    pulse(1, 2, false);
    const guest = await joining;
    try {
        const note = { kind: 'announcement', phrase: 'Wave', round: 2, cell: -1, sender: 'other' } as const;
        guest.signal('other', note);
        guest.signal('host', { ...note, round: 1 });
        expect(guest.signals.latest).toBeUndefined();
        guest.signal('host', note);
        expect(guest.signals.latest?.phrase).toBe('Wave');
        await vi.advanceTimersByTimeAsync(6500);
        expect(guest.signals.latest).toBeUndefined();
    }
    finally {
        await guest.close();
    }
});

it('derives meeting points from the room simulation and never accepts guest coordinates', async () => {
    const host = await RoomSession.open(login, workshop);
    try {
        const request = { kind: 'quick', phrase: 'Meet here', cell: -1, round: 1 } as const;
        const packet = { epoch: 1, seq: 1, recipient: 'host', data: request };
        expect.soft(isTransmission(packet)).toBe(true);
        expect(isTransmission({ ...packet, data: { ...request, point: { x: 1, z: 4 } } })).toBe(false);
        host.signal('guest', { ...request, round: 0 });
        expect(host.signals.latest).toBeUndefined();
        host.setPlaying(true);
        await expect.poll(() => host.play).toBeDefined();
        host.signal('guest', request);
        expect(host.signals.latest).toBeUndefined();
        host.signal('guest', { kind: 'move', round: 1, move: 1, strafe: 0, turn: 0, lookX: 0, lookY: 0, aspect: 1 });
        const frame = host.play!.advance(1 / 60, idleInput)!;
        const guest = frame.players.find((player) => player.id === 'guest')!;
        expect(guest).toBeDefined();
        host.signal('guest', request);
        expect(host.signals.latest).toMatchObject({ phrase: 'Meet here', point: { x: guest.x, z: guest.z } });
        const announced = room.send.mock.calls.find(([packet]) => packet.data.kind === 'announcement')![0];
        expect(isTransmission(announced)).toBe(true);
        expect(isTransmission({ ...announced, data: { ...announced.data, point: { x: Infinity, z: 3 } } })).toBe(false);
        host.signal('viewer', { kind: 'presence' });
        host.access.assign('viewer', { role: 'Spectator', team: '' });
        host.signal('viewer', { kind: 'move', round: 1, move: 0, strafe: 0, turn: 0, lookX: 0, lookY: 0, aspect: 1 });
        const next = host.play!.advance(1 / 60, idleInput)!;
        expect(next.players.some((player) => player.id === 'viewer')).toBe(false);
        host.signal('viewer', request);
        expect(host.signals.latest).toMatchObject({ phrase: 'Meet here', sender: 'viewer' });
    }
    finally {
        await host.close();
    }
});

it.each([true, false])('gives queued host packets one turn after a stalled play frame (pulse arrives %s)', async (recovered) => {
    vi.useFakeTimers();
    const { joining } = await startGuest();
    await vi.advanceTimersByTimeAsync(500);
    pulse(1, 2, true);
    const guest = await joining;
    const clock = vi.spyOn(performance, 'now').mockReturnValue(8900);
    try {
        await vi.advanceTimersByTimeAsync(500);
        expect(guest.offline).toBe(false);
        if (recovered) {
            pulse(2, 2, true);
        }
        clock.mockReturnValue(9400);
        await vi.advanceTimersByTimeAsync(500);
        expect(guest.offline).toBe(!recovered);
    }
    finally {
        clock.mockRestore();
        await guest.close();
    }
});

it.each([
    { sender: 'host', round: 3, offline: false },
    { sender: 'other', round: 3, offline: true },
    { sender: 'host', round: 5, offline: true }
])('without any pulse, snapshots of round $round from $sender leave a guest in round 3 offline: $offline', async ({ sender, round, offline }) => {
    vi.useFakeTimers();
    const { joining } = await startGuest();
    await vi.advanceTimersByTimeAsync(500);
    pulse(1, 2, true);
    const guest = await joining;
    try {
        for (let tick = 0; tick < 16; tick++) {
            guest.signal(sender, { kind: 'snapshot', round, tick, players: [], poses: [], sounds: [], views: [] });
            await vi.advanceTimersByTimeAsync(500);
        }
        expect(guest.offline).toBe(offline);
    }
    finally {
        await guest.close();
    }
});

it('the room link hands on a snapshot from the host and none from another guest', () => {
    const received: string[] = [];
    const link = new RoomLink({ roomRef: room.ref, own: 'guest', director: 'host', epoch: 1 }, {
        command: async () => undefined,
        signal: (sender, data) => received.push(sender + ' ' + data.kind),
        verdict: () => {}
    });
    const deliver = room.listen.mock.calls[0][0];
    const data = { kind: 'snapshot', round: 3, tick: 1, players: [], poses: [], sounds: [], views: [] };
    for (const senderId of ['other', 'host']) {
        deliver({ epoch: 1, seq: 1, recipient: '', data }, {
            senderId,
            raw: { targets: { mode: 'broadcast', scope: 'room', groupRef: room.ref } }
        });
    }
    link.close();
    expect(received).toEqual(['host snapshot']);
});

const cheek = { id: 'fish', block: 22555, face: 5 };
const aim = { kind: 'cursor', round: 0, revision: 1, hit: cheek, stamp: 0 } as const;

it('accepts only scoped, current Build faces from authorised artists and clears revoked markers', async () => {
    vi.useFakeTimers();
    const host = await RoomSession.open(login, workshop);
    try {
        const packet = { epoch: 1, seq: 1, recipient: 'host', data: aim };
        expect(isTransmission(packet)).toBe(true);
        for (const patch of [{ face: 6 }, { face: 1.5 }, { block: -1 }, { block: 65536 }, { text: 'extra' }]) {
            expect(isTransmission({ ...packet, data: { ...aim, hit: { ...cheek, ...patch } } })).toBe(false);
        }
        const deliver = room.listen.mock.calls[0][0];
        const targets = { mode: 'broadcast', scope: 'room', groupRef: room.ref };
        const message = { senderId: 'guest', raw: { targets } };
        host.signal('guest', { kind: 'presence' });
        deliver(packet, { ...message, raw: { targets: { ...targets, groupRef: { ...room.ref, workspaceId: 'other' } } } });
        deliver({ ...packet, epoch: 2 }, message);
        deliver({ ...packet, recipient: 'other' }, message);
        host.signal('guest', { ...aim, round: 2 });
        host.signal('guest', { ...aim, revision: 2 });
        for (const patch of [{ id: 'removed' }, { block: 0 }, { block: 40000 }, { face: 4 }]) {
            host.signal('guest', { ...aim, hit: { ...cheek, ...patch } });
        }
        expect(host.pointers.faces()).toEqual([]);
        deliver(packet, message);
        deliver({ ...packet, data: { ...aim, hit: false } }, message);
        expect(host.pointers.faces()).toMatchObject([cheek]);
        expect(host.pointers.visible('fish')).toEqual([]);
        host.access.assign('guest', { role: 'Spectator', team: '' });
        expect(host.pointers.faces()).toEqual([]);
        host.signal('guest', aim);
        expect(host.pointers.faces()).toEqual([]);
        host.access.assign('guest', { role: 'Builder', team: '' });
        host.access.lock('fish', { owner: 'other', team: '', drive: true, carry: true });
        host.signal('guest', aim);
        expect(host.pointers.faces()).toEqual([]);
        host.signal('guest', { ...aim, hit: { ...cheek, id: 'dock' } });
        expect(host.pointers.faces()).toMatchObject([{ id: 'dock' }]);
        host.access.locked = true;
        expect(host.pointers.faces()).toEqual([]);
        expect(host.head.revision).toBe(1);
    }
    finally {
        await host.close();
    }
});

it('relays the newest faces together without extending another artist’s lifetime or exposing workshops', async () => {
    vi.useFakeTimers();
    const host = await RoomSession.open(login, workshop);
    try {
        for (const artist of ['guest', 'other', 'viewer']) {
            host.signal(artist, { kind: 'presence' });
        }
        const latest = () => room.send.mock.calls.findLast(([packet]) => packet.recipient === 'viewer' && packet.data.kind === 'cursor')?.[0];
        host.signal('guest', aim);
        await vi.advanceTimersByTimeAsync(900);
        host.signal('other', { ...aim, stamp: 500, hit: { ...cheek, id: 'dock' } });
        await vi.advanceTimersByTimeAsync(150);
        expect(latest()?.data.markers).toMatchObject([{ artist: 'guest', hit: cheek }, { artist: 'other', hit: { id: 'dock' } }]);
        expect(isTransmission(latest())).toBe(true);
        await vi.advanceTimersByTimeAsync(900);
        host.signal('guest', aim);
        expect(host.pointers.faces()).toMatchObject([{ id: 'dock' }]);
        host.access.assign('viewer', { role: 'Player', team: '' });
        await vi.advanceTimersByTimeAsync(150);
        expect(latest()?.data.markers).toEqual([]);
        expect(await host.leases.acquire(dock)).toBe(true);
        expect(host.pointers.faces()).toEqual([]);
        host.signal('other', { ...aim, stamp: 2000, hit: { ...cheek, id: 'dock' } });
        expect(host.pointers.faces()).toEqual([]);
        host.signal('guest', { kind: 'cursor', object: '', cell: 5 });
        expect(host.pointers.visible('')).toMatchObject([{ cell: 5 }]);
        host.setPlaying(true);
        await vi.advanceTimersByTimeAsync(1);
        host.signal('guest', { ...aim, stamp: 2000, round: 1 });
        expect(host.pointers.visible('')).toEqual([]);
        expect(host.pointers.faces()).toEqual([]);
    }
    finally {
        await host.close();
    }
});

it('displays only fresh director markers in this guest session and never echoes its own face', async () => {
    vi.useFakeTimers();
    const { joining } = await startGuest(workshop);
    await vi.advanceTimersByTimeAsync(500);
    pulse(1, 2, false);
    const guest = await joining;
    try {
        const markers = [{ artist: 'guest', hit: cheek, stamp: 500 }, { artist: 'other', hit: cheek, stamp: 500 }];
        const snapshot = { kind: 'cursor', round: 2, revision: 2, markers } as const;
        expect(isTransmission({ data: snapshot, epoch: 1, seq: 1, recipient: 'guest' })).toBe(true);
        guest.signal('other', snapshot);
        guest.signal('host', { ...snapshot, revision: 1 });
        expect(guest.pointers.faces()).toEqual([]);
        guest.signal('host', snapshot);
        expect(guest.pointers.faces()).toMatchObject([cheek]);
        await vi.advanceTimersByTimeAsync(1900);
        expect(guest.pointers.faces()).toEqual([]);
        await vi.advanceTimersByTimeAsync(5000);
        guest.signal('host', snapshot);
        expect(guest.offline).toBe(true);
        expect(guest.pointers.faces()).toEqual([]);
    }
    finally {
        await guest.close();
    }
});

it('shows a still-live host tap to a builder whose first presence arrives after the initial relay', async () => {
    vi.useFakeTimers();
    const host = await RoomSession.open(login, workshop);
    try {
        host.pointers.pointFace(cheek);
        await vi.advanceTimersByTimeAsync(200);
        host.signal('viewer', { kind: 'presence' });
        await vi.advanceTimersByTimeAsync(500);
        const latest = () => room.send.mock.calls.findLast(([sent]) => sent.recipient === 'viewer' && sent.data.markers)?.[0];
        expect(latest()?.data.markers).toMatchObject([{ artist: 'host', hit: cheek, stamp: 0 }]);
        await vi.advanceTimersByTimeAsync(1200);
        expect(latest()?.data.markers).toEqual([]);
    }
    finally {
        await host.close();
    }
});

it('drops an artist who loses their principal between aiming and relay while preserving other markers', async () => {
    vi.useFakeTimers();
    const host = await RoomSession.open(login, workshop);
    try {
        host.signal('artist', { kind: 'presence' });
        host.signal('viewer', { kind: 'presence' });
        host.signal('artist', aim);
        expect(host.pointers.faces()).toMatchObject([cheek]);
        host.pointers.pointFace({ ...cheek, id: 'dock' });
        room.disconnected.add('artist');
        await vi.advanceTimersByTimeAsync(100);

        const snapshots = room.send.mock.calls.filter(([sent]) => sent.recipient === 'viewer' && sent.data.markers);
        expect(snapshots.map(([sent]) => sent.data.markers)).toMatchObject([[{ artist: 'host', hit: { id: 'dock' } }]]);
        expect(host.pointers.faces()).toEqual([]);
    }
    finally {
        await host.close();
    }
});

it('drops a removed creation before an outstanding cursor relay can reach a viewer', async () => {
    vi.useFakeTimers();
    const host = await RoomSession.open(login, workshop);
    try {
        host.signal('guest', { kind: 'presence' });
        host.signal('viewer', { kind: 'presence' });
        host.signal('guest', aim);
        expect(host.pointers.faces()).toMatchObject([cheek]);
        const data = await packWorld({ ...workshop, objects: [dock] });
        const result = await host.command('host', { kind: 'edit', round: 0, proposal: { id: 'remove', base: 1, data } });
        expect(result?.revision).toBe(2);
        expect(host.pointers.faces()).toEqual([]);
        await vi.advanceTimersByTimeAsync(150);
        expect(room.send.mock.calls.some(([sent]) => sent.data.markers?.length)).toBe(false);
    }
    finally {
        await host.close();
    }
});

it('reviews a guest part even with general reviews off and accepts only one copy', async () => {
    const host = await RoomSession.open(login, workshop);
    try {
        await host.command('guest', claim(fish.id));
        const lease = host.leases.snapshot()[0].token;
        const source = { ...dock, name: 'Private name' };
        const donor = drawingGift(source).objects[0];
        const experiment = assemble({ base: fish, donor, id: 'part', side: 'Top', divisor: 4, pivot: 'Hinge' });
        expect.assert(typeof experiment !== 'string');
        const data = await packWorld({ ...workshop, objects: [experiment, dock] });
        const offer = (id: string) => host.command('guest', { kind: 'edit', round: 0, proposal: { id, base: 1, data, lease } });
        const first = offer('one');
        await expect.poll(() => host.reviews.pending.length).toBe(1);
        const submission = host.reviews.pending[0];
        expect(JSON.stringify(submission.item)).not.toContain('Private name');
        host.reviews.decide(submission, false);
        expect((await first)?.error).toMatch(/returned/);
        expect(host.head.world).toEqual(workshop);
        const second = offer('two');
        await expect.poll(() => host.reviews.pending.length).toBe(1);
        host.reviews.decide(host.reviews.pending[0], true);
        expect((await second)?.error).toBe('');
        await offer('two');
        expect(host.head.world.objects[0].parts).toHaveLength(1);
        expect(source.name).toBe('Private name');
    }
    finally {
        await host.close();
    }
});

function dropConnection() {
    room.connected = false;
    room.send.mockRejectedValue(new Error('closed'));
    room.watch.dropped();
}
function restoreConnection() {
    room.connected = true;
    room.send.mockResolvedValue({ status: 'sent' });
}

it.each([false, true])('returns a guest to the round the host kept after a short drop (playing %s)', async (playing) => {
    vi.useFakeTimers();
    const { joining, world } = await startGuest();
    await vi.advanceTimersByTimeAsync(500);
    pulse(1, 2, playing);
    const guest = await joining;
    try {
        const changed = vi.fn();
        guest.attach(changed);
        for (const seq of [2, 3]) {
            dropConnection();
            expect(guest.offline).toBe(true);
            expect(guest.play).toBeUndefined();
            await vi.advanceTimersByTimeAsync(300);
            restoreConnection();
            pulse(seq, 2, playing);
            expect(guest.offline).toBe(false);
            expect(!!guest.play).toBe(playing);
        }
        room.sendIntent.mockClear();
        guest.edits.edit({ ...world, name: 'After the drop' });
        await vi.waitFor(() => expect(room.sendIntent).toHaveBeenCalledWith(expect.objectContaining({ kind: 'edit', round: guest.round })));
        await vi.advanceTimersByTimeAsync(500);
        expect(room.send).toHaveBeenLastCalledWith(expect.objectContaining({ data: { kind: 'presence' } }), expect.anything());
    }
    finally {
        await guest.close();
    }
});

it('takes an edit again once a guest it missed for a moment is back in the room', async () => {
    const world = createWorld('shared');
    const host = await RoomSession.open({ roomId: '' }, world);
    try {
        host.signal('guest', { kind: 'presence' });
        const proposal = { id: 'early', base: 1, data: await packWorld({ ...world, name: 'Early' }) };
        const edit = { kind: 'edit', round: host.round, proposal } as const;
        room.disconnected.add('guest');
        expect((await host.command('guest', edit))?.error).toBe(absentSender);
        room.disconnected.clear();
        expect((await host.command('guest', edit))?.error).toBe('');
        expect(host.head.world.name).toBe('Early');
    }
    finally {
        await host.close();
    }
});

/** A renamed world as a guest sends it in parts. Noise in the drawing keeps it from compressing into one packet. */
async function splitEdit() {
    const noise = Array.from({ length: 10000 }, (_, cell) => [cell, Math.floor(Math.abs(Math.sin(cell + 1)) * 1e6) % 16]);
    const world = { ...drawing, sketch: { ...drawing.sketch, overrides: Object.fromEntries(noise) } };
    const { manifest, chunks } = await splitTransfer(await packWorld({ ...world, name: 'Large' }));
    expect(chunks.length).toBeGreaterThan(2);
    const commands = chunks.map((data, index) => ({ kind: 'chunk', round: 0, part: { id: 'large', base: 1, data, index, manifest } } as const));
    return { world, commands };
}

it.each(['whole', 'first part'])('asks once for a large edit again when it missed the guest for the %s of it', async (missed) => {
    const { world, commands } = await splitEdit();
    const host = await RoomSession.open({ roomId: '' }, world);
    const transfer = async () => {
        const verdicts = [];
        for (const command of commands) {
            verdicts.push(await host.command('guest', command));
            if (missed === 'first part') {
                room.disconnected.clear();
            }
        }
        return verdicts.filter((verdict) => verdict);
    };
    try {
        host.signal('guest', { kind: 'presence' });
        room.disconnected.add('guest');
        expect(await transfer()).toEqual([{ id: 'large', revision: 1, error: absentSender }]);
        room.disconnected.clear();
        expect(await transfer()).toEqual([{ id: 'large', revision: 2, error: '' }]);
        expect(host.head.world.name).toBe('Large');
    }
    finally {
        await host.close();
    }
});

it('asks for an edit again that arrives before the host itself is back', async () => {
    const { world, commands } = await splitEdit();
    const host = await RoomSession.open({ roomId: '' }, world);
    try {
        host.signal('guest', { kind: 'presence' });
        dropConnection();
        const proposal = { id: 'small', base: 1, data: await packWorld({ ...world, name: 'Small' }) };
        const edit = { kind: 'edit', round: 0, proposal } as const;
        expect(await host.command('guest', edit)).toEqual({ id: 'small', revision: 1, error: absentSender });
        expect((await host.command('guest', commands.at(-1)!))?.error).toBe(absentSender);
        restoreConnection();
        await expect.poll(() => host.offline).toBe(false);
        expect((await host.command('guest', edit))?.error).toBe('');
        room.watch.lost();
        expect(await host.command('guest', { ...edit, proposal: { ...proposal, id: 'late' } })).toBeUndefined();
    }
    finally {
        await host.close();
    }
});

it('shows and sends pointers again after a return', async () => {
    vi.useFakeTimers();
    const { joining } = await startGuest(workshop);
    await vi.advanceTimersByTimeAsync(500);
    pulse(1, 2, false);
    const guest = await joining;
    try {
        let redraws = 0;
        guest.pointers.subscribe(() => redraws++);
        dropConnection();
        restoreConnection();
        pulse(2, 2, false);
        expect(guest.offline).toBe(false);
        const earlier = redraws;
        guest.signal('host', { kind: 'cursor', object: fish.id, cell: 7 });
        expect(guest.pointers.visible(fish.id)).toHaveLength(1);
        expect(redraws).toBeGreaterThan(earlier);
        room.send.mockClear();
        guest.pointers.point(fish.id, 8);
        expect(room.send).toHaveBeenCalledWith(expect.objectContaining({ data: { kind: 'cursor', object: fish.id, cell: 8 } }), expect.anything());
    }
    finally {
        await guest.close();
    }
});

it('returns a guest only once its own edits can reach the host, not on the first heartbeat it hears', async () => {
    vi.useFakeTimers();
    const { joining } = await startGuest();
    await vi.advanceTimersByTimeAsync(500);
    pulse(1, 2, false);
    const guest = await joining;
    try {
        dropConnection();
        pulse(2, 2, false);
        expect(guest.offline).toBe(true);
        restoreConnection();
        pulse(3, 2, false);
        expect(guest.offline).toBe(false);
    }
    finally {
        await guest.close();
    }
});

it('keeps a returning guest away from editing until it holds the revision it missed', async () => {
    vi.useFakeTimers();
    const { joining, snapshot } = await startGuest();
    await vi.advanceTimersByTimeAsync(500);
    pulse(1, 2, false);
    const guest = await joining;
    try {
        dropConnection();
        // An earlier catch-up ran out of time during the outage.
        pulse(2, 3, false);
        await vi.advanceTimersByTimeAsync(14_000);
        restoreConnection();
        expect(guest.offline).toBe(true);
        pulse(3, 4, false);
        await vi.advanceTimersByTimeAsync(0);
        expect(guest.offline).toBe(true);
        await snapshot(4);
        await vi.advanceTimersByTimeAsync(0);
        expect(guest.offline).toBe(false);
        expect(guest.head.revision).toBe(4);
    }
    finally {
        await guest.close();
    }
});

it('returns the host with its round and its guests after an outage longer than a guest may be silent', async () => {
    vi.useFakeTimers();
    const host = await RoomSession.open({ roomId: '' }, createWorld('shared'));
    try {
        host.signal('guest', { kind: 'presence' });
        host.setPlaying(true);
        await vi.advanceTimersByTimeAsync(0);
        host.access.lateJoin = false;
        const { play, round } = host;
        expect(play).toBeDefined();
        dropConnection();
        await vi.advanceTimersByTimeAsync(16_000);
        expect(host.offline).toBe(true);
        restoreConnection();
        await vi.advanceTimersByTimeAsync(1000);
        expect(host.offline).toBe(false);
        expect(host.play).toBe(play);
        expect(host.round).toBe(round);
        expect(host.access.members.has('guest')).toBe(true);
    }
    finally {
        await host.close();
    }
});

it.each(['refused', 'lost'] as const)('does not return a guest that was %s', async (ending) => {
    vi.useFakeTimers();
    const { joining } = await startGuest();
    await vi.advanceTimersByTimeAsync(500);
    pulse(1, 2, true);
    const guest = await joining;
    try {
        if (ending === 'refused') {
            guest.signal('host', { kind: 'refused' });
        }
        else {
            dropConnection();
            room.watch.lost();
            restoreConnection();
        }
        pulse(2, 2, true);
        await vi.advanceTimersByTimeAsync(1000);
        expect(guest.offline).toBe(true);
        expect(guest.play).toBeUndefined();
    }
    finally {
        await guest.close();
    }
});

it('ends the round of a host that cannot return, so that it can save a copy', async () => {
    vi.useFakeTimers();
    const host = await RoomSession.open({ roomId: '' }, createWorld('shared'));
    try {
        host.setPlaying(true);
        await vi.advanceTimersByTimeAsync(0);
        dropConnection();
        expect(host.play).toBeDefined();
        room.watch.lost();
        restoreConnection();
        await vi.advanceTimersByTimeAsync(1000);
        expect(host.play).toBeUndefined();
        expect(host.offline).toBe(true);
    }
    finally {
        await host.close();
    }
});
