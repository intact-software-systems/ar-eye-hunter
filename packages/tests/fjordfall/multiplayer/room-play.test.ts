import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { isTransmission, type Command, type Signal, type Snapshot } from '../../../../apps/fjordfall/src/multiplayer/channels/room-protocol.ts';
import type { RoomIdentity } from '../../../../apps/fjordfall/src/multiplayer/connect-room.ts';
import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';
import { RoomPlay } from '../../../../apps/fjordfall/src/multiplayer/room-play.ts';
import { idleInput } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { drivingPreset } from '../rules/driving-preset.ts';

const empty = createWorld('local');
const trout = { ...createObject(empty, 'fish', { x: 0, z: 7.6 }), name: 'Trout', sketch: createTrout(), rules: drivingPreset };
const world = { ...empty, objects: [trout] };
const identity: RoomIdentity = { epoch: 7, own: 'host', director: 'host', roomRef: { applicationId: 'fjordfall', workspaceId: 'default', groupId: 'cove' } };
const move: Signal = { kind: 'move', round: 3, aspect: 16 / 9, move: 0, turn: 0, strafe: 0, lookX: 0, lookY: 0 };
const enter: Command = { kind: 'action', round: 3, aspect: 16 / 9, seq: 1, interact: true, honk: false, lights: false };
const tick = 1 / 60;

afterEach(() => vi.useRealTimers());

class TestLink {
    readonly signals: { data: Signal; to: string | undefined; }[] = [];
    readonly commands: Command[] = [];
    async send(data: Signal, to?: string) {
        this.signals.push({ data, to });
    }
    async command(data: Command) {
        this.commands.push(data);
        return { status: 'sent' } as const;
    }
}

function snapshotFor(scene: typeof world): Snapshot {
    const link = new TestLink();
    const host = new RoomPlay(scene, identity, { round: 3, link });
    host.signal('guest', move);
    host.advance(0, idleInput);
    return readSnapshot(link.signals[0].data);
}

function readSnapshot(data: Signal): Snapshot {
    if (data.kind !== 'snapshot') {
        throw new Error('Expected a snapshot, received ' + data.kind + '.');
    }
    return data;
}

// Snapshots and pulses are one stream at the server: at most 20 and 2 a second, against the sender's shared 20 and that stream's own 2.
it.each([2, 3, 4, 5, 16])('hands the room channel no more play a second than the server takes from one sender with %i players', (players) => {
    const link = new TestLink();
    const host = new RoomPlay(empty, identity, { round: 3, link, capacity: 16 });
    const seconds = 10;
    for (let i = 0; i < seconds / tick; i++) {
        for (let guest = 1; guest < players; guest++) {
            host.signal('guest' + guest, move);
        }
        host.advance(tick, idleInput);
    }
    expect(link.signals.length).toBeGreaterThan(0);
    expect(link.signals.length / seconds).toBeLessThanOrEqual(WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender.sendRate.perSecond);
});

it('only the host simulates, sends one snapshot to the room and delivers transient cues once between samples', () => {
    const outbound = new TestLink();
    const inbound = new TestLink();
    const host = new RoomPlay(world, identity, { round: 3, link: outbound });
    const guest = new RoomPlay(world, { ...identity, own: 'guest' }, { round: 3, link: inbound });
    expect(guest.advance(tick, { ...idleInput, interact: true })).toBeUndefined();
    host.signal('guest', inbound.signals[0].data);
    host.command('guest', inbound.commands[0]);
    const own = host.advance(tick, idleInput);
    expect(own?.occupied).toBeUndefined();
    expect(own?.players).toEqual([]);
    const first = outbound.signals[0];
    expect(first.to).toBeUndefined();
    guest.signal('host', first.data);
    expect(guest.advance(tick, { ...idleInput, honk: true })?.occupied).toBe('fish');
    host.command('guest', inbound.commands[1]);
    expect(host.advance(tick, idleInput)?.sounds).toEqual(['Horn']);
    for (let i = 0; i < 10; i++) {
        host.advance(tick, idleInput);
    }
    for (const packet of outbound.signals.slice(1)) {
        guest.signal('host', packet.data);
    }
    expect(guest.advance(tick, idleInput)?.sounds).toEqual(['Horn']);
    expect(guest.advance(tick, idleInput)?.sounds).toEqual([]);
});

it('rejects old rounds, duplicate and late actions, and releases a departing session even before the next step', () => {
    const link = new TestLink();
    const host = new RoomPlay(world, identity, { round: 3, link });
    host.signal('guest', { ...move, round: 2 });
    host.command('guest', { ...enter, round: 2 });
    expect(host.advance(tick, idleInput)?.players).toEqual([]);
    host.command('guest', enter);
    host.advance(tick, idleInput);
    host.command('guest', enter);
    host.command('guest', { ...enter, seq: 0 });
    expect(host.advance(tick, idleInput)?.prompt).toBe('');
    host.command('guest', { kind: 'depart', round: 3 });
    host.signal('guest', move);
    expect(host.advance(0, idleInput)?.prompt).toContain('Trout');
    expect(host.advance(0, idleInput)?.players).toEqual([]);
});

it('expires movement before removing a silent player', () => {
    vi.useFakeTimers();
    const link = new TestLink();
    const host = new RoomPlay(empty, identity, { round: 3, link });
    host.signal('guest', { ...move, move: 1 });
    const start = host.advance(tick, idleInput)!.players[0].z;
    for (let i = 0; i < 30; i++) {
        vi.advanceTimersByTime(17);
        host.advance(tick, idleInput);
    }
    const resting = host.advance(tick, idleInput)!.players[0].z;
    expect(resting).toBeLessThan(start);
    expect(host.advance(.1, idleInput)?.players[0].z).toBe(resting);
    vi.advanceTimersByTime(2500);
    expect(host.advance(tick, idleInput)?.players).toEqual([]);
});

it('applies movement received just before the host resumes rendering', () => {
    vi.useFakeTimers();
    const host = new RoomPlay(empty, identity, { round: 3, link: new TestLink() });
    host.signal('guest', move);
    const start = host.advance(tick, idleInput)!.players[0].z;
    host.signal('guest', { ...move, lookX: .5 });
    vi.advanceTimersByTime(950);
    host.signal('guest', { ...move, move: 1, lookX: .6 });
    vi.advanceTimersByTime(50);
    const player = host.advance(1, idleInput)!.players[0];
    expect(player.z).toBeLessThan(start);
    expect(player.yaw).toBeCloseTo(-.1);
});

it('accepts a fresh action after a render pause without replaying an expired action', () => {
    vi.useFakeTimers();
    const host = new RoomPlay(world, identity, { round: 3, link: new TestLink() });
    host.command('guest', enter);
    vi.advanceTimersByTime(2000);
    host.signal('guest', move);
    vi.advanceTimersByTime(2000);
    host.command('guest', { ...enter, seq: 2 });
    expect(host.advance(4, idleInput)?.prompt).toBe('');
    expect(host.advance(.06, idleInput)?.prompt).toBe('');
});

it('does not revive a stale seat claim when only movement resumes', () => {
    vi.useFakeTimers();
    const host = new RoomPlay(world, identity, { round: 3, link: new TestLink() });
    host.command('guest', enter);
    vi.advanceTimersByTime(3000);
    host.signal('guest', move);
    const frame = host.advance(tick, idleInput)!;
    expect(frame.prompt).toBe('Drive Trout');
    expect(frame.players[0].id).toBe('guest');
});

it('bounds movement updates and sends action edges independently of the frame cadence', () => {
    const link = new TestLink();
    const guest = new RoomPlay(empty, { ...identity, own: 'guest' }, { round: 3, link });
    for (let i = 0; i < 144; i++) {
        guest.advance(1 / 144, { ...idleInput, move: 1, lights: i === 1, interact: i === 2 });
    }
    expect(link.signals.length).toBeGreaterThan(10);
    expect(link.signals.length).toBeLessThanOrEqual(25);
    expect(link.commands).toMatchObject([{ kind: 'action', round: 3, seq: 1, lights: true }, { kind: 'action', round: 3, seq: 2, interact: true }]);
});

it('fences foreign frames and drops cues from an expired frame before recovery', () => {
    vi.useFakeTimers();
    const guest = new RoomPlay(world, { ...identity, own: 'guest' }, { round: 3, link: new TestLink() });
    const snapshot = snapshotFor(world);
    guest.signal('other', snapshot);
    guest.signal('host', { ...snapshot, round: 2 });
    expect(guest.advance(tick, idleInput)).toBeUndefined();
    guest.signal('host', { ...snapshot, sounds: ['Horn'] });
    vi.advanceTimersByTime(5000);
    expect(guest.advance(tick, idleInput)).toBeUndefined();
    guest.signal('host', snapshot);
    expect(guest.advance(tick, idleInput)?.sounds).toEqual([]);
});

it('shows the frame received just before rendering resumes without old sound cues', () => {
    vi.useFakeTimers();
    const guest = new RoomPlay(world, { ...identity, own: 'guest' }, { round: 3, link: new TestLink() });
    const snapshot = snapshotFor(world);
    guest.signal('host', { ...snapshot, sounds: ['Horn'] });
    vi.advanceTimersByTime(2000);
    guest.signal('host', snapshot);
    vi.advanceTimersByTime(2000);
    guest.signal('host', { ...snapshot, sounds: ['Bell'] });
    expect(guest.advance(4, idleInput)?.sounds).toEqual(['Bell']);
});

it('keeps guest views within four seats while a departed connection times out', () => {
    const link = new TestLink();
    const host = new RoomPlay(world, identity, { round: 3, link });
    for (const id of ['a', 'b', 'c', 'replacement']) {
        host.signal(id, move);
    }
    expect(host.advance(tick, idleInput)?.players).toHaveLength(3);
    expect(readSnapshot(link.signals[0].data).views.map((view) => view.id)).toEqual(['a', 'b', 'c']);
    host.command('b', { kind: 'depart', round: 3 });
    host.signal('replacement', move);
    expect(host.advance(.1, idleInput)?.players.map((player) => player.id)).toEqual(['a', 'c', 'replacement']);
});

it('preserves two distinct action edges while the host renders faster than the simulation', () => {
    const link = new TestLink();
    const host = new RoomPlay(world, identity, { round: 3, link });
    host.command('guest', enter);
    host.advance(tick, idleInput);
    const horn = { ...enter, interact: false, honk: true };
    host.command('guest', { ...horn, seq: 2 });
    host.command('guest', { ...horn, seq: 3 });
    const sounds = [];
    for (let i = 0; i < 12; i++) {
        sounds.push(...host.advance(1 / 144, idleInput)!.sounds);
    }
    expect(sounds).toEqual(['Horn', 'Horn']);
});

it('keeps a refused action visible despite later successful movement updates', async () => {
    const link: RoomPlay.Link = { send: async () => {}, command: async () => ({ status: 'failed' }) };
    const guest = new RoomPlay(world, { ...identity, own: 'guest' }, { round: 3, link });
    guest.signal('host', snapshotFor(world));
    guest.advance(tick, { ...idleInput, interact: true });
    await Promise.resolve();
    expect(guest.advance(.1, idleInput)?.message).toContain('refused');
    await Promise.resolve();
    expect(guest.advance(.1, idleInput)?.message).toContain('refused');
    expect(guest.advance(1.5, idleInput)?.message).toBe('');
});

it('uses cumulative look so a replaced live sample neither loses nor repeats a turn', () => {
    const host = new RoomPlay(empty, identity, { round: 3, link: new TestLink() });
    const inbound = new TestLink();
    const guest = new RoomPlay(empty, { ...identity, own: 'guest' }, { round: 3, link: inbound });
    guest.advance(.06, { ...idleInput, lookX: .1 });
    guest.advance(.06, { ...idleInput, lookX: .2 });
    host.signal('guest', inbound.signals[1].data);
    expect(host.advance(tick, idleInput)?.players[0].yaw).toBeCloseTo(-.3);
    guest.advance(.06, idleInput);
    host.signal('guest', inbound.signals[2].data);
    expect(host.advance(tick, idleInput)?.players[0].yaw).toBeCloseTo(-.3);
});

it('uses the guest viewport for prompts and actions even when the action arrives before movement', () => {
    const sketch = { ...empty.sketch, grid: empty.sketch.grid.map((_, i) => Number(i === 0 || i === 640)) };
    const side = { ...trout, id: 'side', name: 'Side', x: 1.6, z: 8.7, sketch };
    const centre = { ...trout, id: 'centre', name: 'Centre', x: 0, z: 7.4, sketch };
    const scene = { ...empty, objects: [side, centre] };
    const outbound = new TestLink();
    const inbound = new TestLink();
    const host = new RoomPlay(scene, identity, { round: 3, link: outbound });
    const guest = new RoomPlay(scene, { ...identity, own: 'guest' }, { round: 3, link: inbound });
    const portrait = { ...idleInput, aspect: 390 / 844 };
    guest.advance(tick, portrait);
    host.signal('guest', inbound.signals[0].data);
    host.advance(tick, idleInput);
    guest.signal('host', outbound.signals[0].data);
    expect(guest.advance(tick, portrait)?.prompt).toBe('Drive Centre');
    guest.advance(tick, { ...portrait, interact: true, aspect: 844 / 390 });
    host.command('guest', inbound.commands[0]);
    host.advance(.06, idleInput);
    guest.signal('host', outbound.signals.at(-1)!.data);
    expect(guest.advance(tick, portrait)?.occupied).toBe('side');
});

it('drops an expired seat claim between renders of the same tick', () => {
    vi.useFakeTimers();
    const host = new RoomPlay(world, identity, { round: 3, link: new TestLink() });
    host.command('guest', enter);
    expect(host.advance(tick / 2, idleInput)?.prompt).toBe('Drive Trout');
    vi.advanceTimersByTime(3000);
    host.signal('guest', move);
    expect(host.advance(3, idleInput)?.prompt).toBe('Drive Trout');
});

it('discards unsimulated pointer travel after a pause', () => {
    vi.useFakeTimers();
    const host = new RoomPlay(empty, identity, { round: 3, link: new TestLink() });
    host.signal('guest', { ...move, lookX: .5 });
    host.advance(tick / 2, idleInput);
    vi.advanceTimersByTime(300);
    host.signal('guest', { ...move, lookX: .6 });
    expect(host.advance(.3, idleInput)?.players[0].yaw).toBeCloseTo(-.1);
});

it('expires unpublished host sounds before sending a resumed frame', () => {
    vi.useFakeTimers();
    const link = new TestLink();
    const host = new RoomPlay(world, identity, { round: 3, link });
    host.command('guest', enter);
    host.advance(tick, idleInput);
    host.command('guest', { ...enter, interact: false, honk: true, seq: 2 });
    expect(host.advance(tick, idleInput)?.sounds).toEqual(['Horn']);
    vi.advanceTimersByTime(3000);
    host.signal('guest', move);
    host.advance(3, idleInput);
    expect(link.signals).toHaveLength(2);
    expect(link.signals[1].data).toMatchObject({ kind: 'snapshot', sounds: [] });
});

it('admits sixteen including host, excludes a seventeenth and freezes on pause', () => {
    const link = new TestLink();
    const host = new RoomPlay(world, identity, { round: 3, link, capacity: 16 });
    for (let i = 1; i <= 16; i++) {
        host.signal('guest' + i, move);
    }
    const start = host.advance(tick, idleInput)!;
    expect(start.players).toHaveLength(15);
    host.pause(true);
    const frozen = host.advance(0.5, { ...idleInput, move: 1 })!;
    expect(frozen.tick).toBe(start.tick);
    expect(frozen.camera).toEqual(start.camera);
    host.pause(false);
    expect(host.advance(tick, idleInput)!.tick).toBe(start.tick + 1);
});

it('sends nothing from a host that is alone', () => {
    const link = new TestLink();
    const host = new RoomPlay(world, identity, { round: 3, link });
    host.advance(tick, idleInput);
    host.advance(.1, idleInput);
    expect(link.signals).toEqual([]);
});

it('sends a valid snapshot of a full room in which everybody walks', () => {
    const link = new TestLink();
    const host = new RoomPlay(world, identity, { round: 3, link, capacity: 16 });
    for (let i = 1; i <= 15; i++) {
        host.signal('guest' + i, move);
    }
    host.advance(tick, idleInput);
    const data = readSnapshot(link.signals[0].data);
    expect(data.players).toHaveLength(16);
    expect(isTransmission({ roomRef: identity.roomRef, epoch: 7, recipient: '', seq: 1, data })).toBe(true);
});

it('sends a single validated snapshot with distinct controls to fifteen guests', () => {
    const link = new TestLink();
    const host = new RoomPlay(world, identity, { round: 3, link, capacity: 16 });
    for (let i = 1; i <= 15; i++) {
        host.signal('guest' + i, move);
    }
    host.command('guest2', enter);
    host.advance(tick, idleInput);
    expect(link.signals).toHaveLength(1);
    const { data, to } = link.signals[0];
    expect(to).toBeUndefined();
    expect(isTransmission({ roomRef: identity.roomRef, epoch: 7, recipient: '', seq: 1, data })).toBe(true);
    for (const own of ['guest2', 'guest14']) {
        const guest = new RoomPlay(world, { ...identity, own }, { round: 3, link });
        guest.signal('host', data);
        const view = guest.advance(tick, idleInput)!;
        expect(view.occupied).toBe(own === 'guest2' ? 'fish' : undefined);
        expect(view.players.some((player) => player.id === own)).toBe(false);
        expect(view.players.some((player) => player.id === 'host')).toBe(true);
    }
});

it('paces idle guests independently of continuous controls', () => {
    const link = new TestLink();
    const guest = new RoomPlay(world, { ...identity, own: 'guest' }, { round: 3, link });
    for (let i = 0; i < 60; i++) {
        guest.advance(tick, idleInput);
    }
    expect(link.signals.length).toBeGreaterThan(1);
    expect(link.signals.length).toBeLessThanOrEqual(4);
});

it('paces distant poses, reconstructs them between sends and recovers from packet loss', () => {
    const link = new TestLink();
    const scene = { ...world, objects: [trout, { ...trout, id: 'far', z: -34 }] };
    const host = new RoomPlay(scene, identity, { round: 3, link });
    const guest = new RoomPlay(scene, { ...identity, own: 'guest' }, { round: 3, link });
    host.signal('guest', move);
    host.advance(tick, idleInput);
    const first = link.signals[0].data;
    guest.signal('host', first);
    host.advance(.06, idleInput);
    const second = link.signals[1].data;
    expect(second).toMatchObject({ kind: 'snapshot', retained: ['far'] });
    guest.signal('host', second);
    expect(guest.advance(tick, idleInput)?.poses.map((p) => p.id).sort()).toEqual(['far', 'fish']);
    const late = new RoomPlay(scene, { ...identity, own: 'guest' }, { round: 3, link });
    late.signal('host', second);
    expect(late.advance(tick, idleInput)).toBeUndefined();
    for (let i = 0; i < 12; i++) {
        host.advance(.06, idleInput);
        late.signal('host', link.signals.at(-1)!.data);
    }
    expect(late.advance(tick, idleInput)?.poses).toHaveLength(2);
});

it('keeps guest seats and the frozen camera through a long pause while still consuming departures', () => {
    vi.useFakeTimers();
    const link = new TestLink();
    const host = new RoomPlay(world, identity, { round: 3, link });
    const guest = new RoomPlay(world, { ...identity, own: 'guest' }, { round: 3, link });
    host.command('guest', enter);
    host.advance(tick, idleInput);
    guest.signal('host', link.signals[0].data);
    host.pause(true);
    guest.pause(true);
    for (let i = 0; i < 10; i++) {
        vi.advanceTimersByTime(500);
        guest.advance(.5, idleInput);
        const last = link.signals.at(-1)!;
        if (last.to === 'host') {
            host.signal('guest', last.data);
        }
        host.advance(.5, idleInput);
        guest.signal('host', link.signals.at(-1)!.data);
    }
    expect(guest.advance(0, idleInput)?.occupied).toBe('fish');
    host.command('guest', { kind: 'depart', round: 3 });
    host.pause(false);
    expect(host.advance(tick, idleInput)?.prompt).toBe('Drive Trout');
});

it('publishes a valid scoreboard after more than sixteen guests take turns in two seats', () => {
    const link = new TestLink();
    const play = new RoomPlay(instantiate(empty, 'Treasure'), identity, { round: 3, link, capacity: 2 });
    for (let index = 0; index < 17; index++) {
        const id = 'visitor' + index;
        play.signal(id, move);
        play.advance(.05, idleInput);
        play.command(id, { kind: 'depart', round: 3 });
    }
    const data = readSnapshot(link.signals.at(-1)!.data);
    expect(isTransmission({ roomRef: identity.roomRef, epoch: 7, seq: 17, recipient: '', data })).toBe(true);
    expect(data.views.map((view) => view.id)).toEqual(['visitor16']);
    expect(data.views[0].game?.scores.map((score) => score.name)).toEqual(['host', 'visitor16']);
});

it('discards queued spectator actions on promotion', () => {
    const link = new TestLink();
    const access = new HostPermissions('host', 2, (id) => id);
    access.admit('guest', false);
    access.assign('guest', { role: 'Spectator', team: '' });
    const host = new RoomPlay(world, identity, { round: 3, link, access });
    host.command('guest', enter);
    host.advance(0, idleInput);
    access.assign('guest', { role: 'Player', team: '' });
    expect(host.advance(tick, idleInput)?.prompt).toBe('Drive Trout');
});

it('only sends camera pose when a guest uses the chase view', () => {
    const link = new TestLink();
    const host = new RoomPlay(empty, identity, { round: 3, link });
    host.command('guest', { ...enter, interact: false, camera: true });
    host.advance(tick, idleInput);
    const data = readSnapshot(link.signals[0].data);
    const { camera } = data.views[0];
    expect(camera.yaw).toBeGreaterThan(0);
    expect(camera).not.toHaveProperty('heading');
    expect(isTransmission({ roomRef: identity.roomRef, epoch: 7, recipient: '', seq: 1, data })).toBe(true);
});
