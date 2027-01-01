import { beforeEach, expect, it, vi } from 'vitest';

import { RoomLink } from '../../../../apps/fjordfall/src/multiplayer/channels/room-link.ts';
import type { Signal, Transmission } from '../../../../apps/fjordfall/src/multiplayer/channels/room-protocol.ts';

interface ServerMessage {
    readonly senderId: string;
    readonly raw: object;
}

const roomRef = { applicationId: 'fjordfall', workspaceId: 'default', groupId: 'cove' };
/** What stands in for the page's connection: whose direct link takes a message, and what left the page on each way. */
const page = vi.hoisted(() => ({
    present: ['host', 'guest', 'other'],
    linked: [] as string[],
    direct: [] as Transmission[],
    server: [] as { packet: Transmission; to?: readonly string[]; stream?: string; lifetimeMs?: number; }[],
    hearDirect: (_message: { peerId: string; data: object; }) => {},
    hearServer: (_packet: object, _message: ServerMessage) => {}
}));

vi.mock('../../../../apps/fjordfall/src/multiplayer/connect-room.ts', () => ({
    resolvePrincipal: (_room: object, session: string) => page.present.find((id) => id === session),
    readOtherSessionIds: ({ own }: { own: string; }) => page.present.filter((id) => id !== own)
}));
vi.mock('@shared-web/browser/rallar.ts', () => ({
    rallar: {
        director: { createRelay: () => ({ stop: () => {} }) },
        realtime: {
            room: () => ({
                on: (hear: typeof page.hearDirect) => {
                    page.hearDirect = hear;
                    return () => page.hearDirect = () => {};
                },
                send: async (packet: Transmission) => {
                    page.direct.push(packet);
                    return { results: page.linked.map((peerId) => ({ peerId, laneId: 'realtime', result: { status: 'sent', bufferedAmount: 0 } })) };
                }
            })
        },
        messages: {
            room: () => ({
                onWs: (hear: typeof page.hearServer) => {
                    page.hearServer = hear;
                    return () => page.hearServer = () => {};
                },
                sendWs: async (
                    packet: Transmission,
                    { recipientPeerIds, resourceId, ttlMs }: { recipientPeerIds?: readonly string[]; resourceId?: string; ttlMs?: number; }
                ) => {
                    page.server.push({ packet, to: recipientPeerIds, stream: resourceId, lifetimeMs: ttlMs });
                }
            })
        }
    }
}));

beforeEach(() => {
    page.present = ['host', 'guest', 'other'];
    page.linked = [];
    page.direct = [];
    page.server = [];
});

const snapshot: Signal = { kind: 'snapshot', round: 3, tick: 1, players: [], poses: [], sounds: [], views: [] };
const presence: Signal = { kind: 'presence' };

function openLink(own: string) {
    const received: string[] = [];
    const link = new RoomLink({ roomRef, own, director: 'host', epoch: 1 }, {
        command: async () => undefined,
        signal: (sender, data) => received.push(sender + ' ' + data.kind),
        verdict: () => {}
    });
    return { link, received };
}

function toPacket(data: Signal, changes: Partial<Transmission> = {}): Transmission {
    return { roomRef, epoch: 1, seq: 1, recipient: '', data, ...changes };
}

const throughServer = (senderId: string): ServerMessage => ({
    senderId,
    raw: { targets: { mode: 'broadcast', scope: 'room', groupRef: roomRef } }
});

it('a snapshot goes straight to the others, and through the server only to those whose direct link does not take it', async () => {
    const { link } = openLink('host');
    page.linked = ['guest', 'other'];
    await link.send(snapshot);
    expect(page.direct).toEqual([toPacket(snapshot)]);
    expect(page.server).toEqual([]);
    page.linked = ['other'];
    await link.send(snapshot);
    expect(page.server).toEqual([
        { packet: toPacket(snapshot, { seq: 2 }), to: ['guest'], stream: 'snapshot-room', lifetimeMs: 1000 }
    ]);
    link.close();
});

it.each(
    [
        ['guest', presence, 'host'],
        ['guest', { kind: 'quick', round: 0, phrase: 'Wave', cell: -1 }, 'host'],
        ['guest', { kind: 'lease-live', round: 0, token: 'token', stamp: 0 }, undefined],
        ['host', { kind: 'pulse', digest: 'a', revision: 1, round: 0, playing: false }, undefined],
        ['host', { kind: 'announcement', round: 0, phrase: 'Wave', cell: -1, sender: 'guest' }, undefined],
        ['host', { kind: 'refused' }, 'guest'],
        ['host', { kind: 'cursor', object: 'fish', cell: 8 }, undefined]
    ] as const
)('a %s sends %o straight and through the server at once, though every direct link takes it', async (own, signal, to) => {
    const { link } = openLink(own);
    page.linked = page.present;
    await link.send(signal, to);
    const packet = toPacket(signal, { recipient: to ?? '' });
    expect(page.direct).toEqual([packet]);
    expect(page.server).toEqual([
        { packet, to: to ? [to] : page.present.filter((id) => id !== own), stream: `${signal.kind}-${to ?? 'room'}`, lifetimeMs: 1000 }
    ]);
    link.close();
});

it('a marker for one player goes to that player alone', async () => {
    const { link } = openLink('host');
    page.linked = ['guest', 'other'];
    await link.send({ kind: 'cursor', round: 0, revision: 1, markers: [] }, 'guest');
    expect(page.direct).toEqual([]);
    expect(page.server.map(({ to }) => to)).toEqual([['guest']]);
    link.close();
});

it('a signal that arrives both ways counts once, and an older one that arrives later not at all', () => {
    const { link, received } = openLink('guest');
    page.hearDirect({ peerId: 'host', data: toPacket(snapshot, { seq: 2 }) });
    page.hearServer(toPacket(snapshot, { seq: 2 }), throughServer('host'));
    page.hearServer(toPacket(snapshot, { seq: 1 }), throughServer('host'));
    expect(received).toEqual(['host snapshot']);
    page.hearServer(toPacket(snapshot, { seq: 3 }), throughServer('host'));
    expect(received).toEqual(['host snapshot', 'host snapshot']);
    link.close();
});

it('a direct signal counts only from someone in the room, for this room, this host and this player', () => {
    const { link, received } = openLink('guest');
    page.present = ['host', 'guest', 'other'];
    for (
        const [peerId, packet] of [
            ['stranger', toPacket({ kind: 'cursor', object: 'fish', cell: 8 })],
            ['other', toPacket(snapshot)],
            ['host', toPacket(snapshot, { roomRef: { ...roomRef, groupId: 'elsewhere' } })],
            ['host', toPacket(snapshot, { epoch: 2 })],
            ['host', toPacket({ kind: 'refused' }, { recipient: 'other' })],
            ['host', { ...toPacket(snapshot), extra: true }]
        ] as const
    ) {
        page.hearDirect({ peerId, data: packet });
    }
    expect(received).toEqual([]);
    page.hearDirect({ peerId: 'host', data: toPacket(snapshot) });
    expect(received).toEqual(['host snapshot']);
    link.close();
    page.hearDirect({ peerId: 'host', data: toPacket(snapshot, { seq: 2 }) });
    expect(received).toHaveLength(1);
});

it('a signal from the server counts only from this host and for this room', () => {
    const { link, received } = openLink('guest');
    const elsewhere = { mode: 'broadcast', scope: 'room', groupRef: { ...roomRef, groupId: 'elsewhere' } };
    page.hearServer(toPacket(snapshot), throughServer('other'));
    page.hearServer(toPacket(snapshot), { senderId: 'host', raw: { targets: elsewhere } });
    expect(received).toEqual([]);
    page.hearServer(toPacket(snapshot), throughServer('host'));
    expect(received).toEqual(['host snapshot']);
    link.close();
});
