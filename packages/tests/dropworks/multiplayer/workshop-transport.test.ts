import { describe, expect, it, vi } from 'vitest';

import type { ALTargets } from '@shared/al-contracts/al-contract.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { WORKSHOP_PROTOCOL } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import type { WorkshopPacket } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import { WorkshopRound } from '../../../../apps/dropworks/src/multiplayer/workshop-round.ts';
import { WorkshopTransport } from '../../../../apps/dropworks/src/multiplayer/workshop-transport.ts';

const workshop = { applicationId: 'dropworks', workspaceId: 'default', groupId: 'workshop' } satisfies GroupRef;
const otherWorkshop = { ...workshop, groupId: 'other' } satisfies GroupRef;
const toHost = { roomRef: workshop, recipientPeerIds: ['host'], sendNumber: 1 };
const hello = { type: 'hello', protocol: WORKSHOP_PROTOCOL, directorEpoch: 1, join: 7, epoch: 1, revision: -1, sequence: 1 };

const CONTROL_PACKETS: readonly WorkshopPacket.Control[] = [
    { type: 'hello', directorEpoch: 1, join: 7, epoch: 1, revision: -1, sequence: 1 },
    { type: 'action', directorEpoch: 1, command: { kind: 'ready', ready: true, seq: 1, join: 7, epoch: 1, sequence: 1 } },
    {
        type: 'state',
        directorEpoch: 1,
        state: new WorkshopRound('pottery', 'host').state,
        joins: { guest: 7 },
        sequence: 1,
        motion: null,
        frameNumber: 0
    },
    { type: 'pulse', directorEpoch: 1, epoch: 1, revision: 1, sequence: 1 },
    { type: 'incompatible', directorEpoch: 1 }
];

type WsListener = Parameters<WorkshopTransport.Messages['onWs']>[0];
type RtcListener = Parameters<WorkshopTransport.Realtime['on']>[0];

interface Carriers {
    readonly ws: WsListener;
    readonly rtc: RtcListener;
    readonly received: readonly WorkshopTransport.Reception[];
}

/** A transport over channels the test drives by hand; answers what the workshop received. */
function listenToWorkshop(): Carriers {
    const listeners: { ws?: WsListener; rtc?: RtcListener; } = {};
    const transport = new WorkshopTransport({
        roomRef: workshop,
        own: 'host',
        messages: {
            onWs: (listener) => {
                listeners.ws = listener;
                return () => {};
            },
            sendWs: () => Promise.reject(new Error('This test sends nothing.'))
        },
        realtime: {
            on: (listener) => {
                listeners.rtc = listener;
                return () => {};
            },
            send: () => Promise.reject(new Error('This test sends nothing.'))
        }
    });
    const received: WorkshopTransport.Reception[] = [];
    transport.listen((reception) => received.push(reception));
    if (listeners.ws === undefined || listeners.rtc === undefined) {
        throw new Error('Expected the transport to listen on both carriers.');
    }
    return { ws: listeners.ws, rtc: listeners.rtc, received };
}

interface SentOverRtc {
    readonly data: WorkshopTransport.Payload;
    readonly key: string | undefined;
}

interface SentOverWs {
    readonly data: WorkshopTransport.Payload;
    readonly options: Parameters<WorkshopTransport.Messages['sendWs']>[1];
}

/** A guest's transport whose RTC lane takes packets for the linked peers alone; answers what each carrier was given. */
function sendToWorkshop(linkedPeerIds: readonly string[]) {
    const rtc: SentOverRtc[] = [];
    const ws: SentOverWs[] = [];
    const transport = new WorkshopTransport({
        roomRef: workshop,
        own: 'guest',
        messages: {
            onWs: () => () => {},
            sendWs: (data, options) => {
                ws.push({ data, options });
                return Promise.reject(new Error('The WebSocket copy is lost.'));
            }
        },
        realtime: {
            on: () => () => {},
            send: async (data, options) => {
                rtc.push({ data, key: options?.key });
                return {
                    transport: 'rtc',
                    status: 'partial',
                    laneId: 'realtime',
                    peerIds: linkedPeerIds,
                    desiredPeerIds: linkedPeerIds,
                    results: linkedPeerIds.map((peerId) => ({
                        peerId,
                        laneId: 'realtime',
                        result: { status: 'sent', bufferedAmount: 0 }
                    }))
                };
            }
        }
    });
    return { transport, rtc, ws };
}

function receiveOverWs(targets: ALTargets): readonly string[] {
    const carriers = listenToWorkshop();
    carriers.ws(hello, { senderId: 'guest', raw: { targets } });
    return carriers.received.flatMap(({ packet }) => packet.right?.type ?? []);
}

describe('Dropworks workshop transport', () => {
    it('accepts a room broadcast addressed to its workshop and ignores one addressed to another room', () => {
        expect(receiveOverWs({ mode: 'broadcast', scope: 'room', groupRef: workshop, recipientPeerIds: ['host'] }))
            .toEqual(['hello']);
        expect(receiveOverWs({ mode: 'broadcast', scope: 'room', groupRef: otherWorkshop })).toEqual([]);
        expect(receiveOverWs({ mode: 'multicast', groupRef: otherWorkshop })).toEqual([]);
    });

    // B6: the room's group ref is read from any target mode, as other room apps read it.
    it('accepts a room multicast addressed to its workshop', () => {
        expect(receiveOverWs({ mode: 'multicast', groupRef: workshop, recipientPeerIds: ['host'] })).toEqual(['hello']);
    });

    // The RTC copy reaches every peer of the page's rooms, so only the packet itself says whom it is for.
    it('accepts a packet over RTC only when it names this room and this seat', () => {
        const carriers = listenToWorkshop();
        const motion = { type: 'motion', protocol: WORKSHOP_PROTOCOL, directorEpoch: 1, epoch: 1, number: 2, motion: { props: {}, ink: [] } };
        for (const packet of [hello, motion]) {
            const deliver = (address: object) => carriers.rtc({ peerId: 'guest', data: { ...packet, ...address } });
            deliver({});
            deliver({ roomRef: workshop });
            deliver({ ...toHost, roomRef: otherWorkshop });
            deliver({ ...toHost, recipientPeerIds: ['other'] });
            deliver({ ...toHost, recipientPeerIds: ['other', 'host'] });
        }
        expect(carriers.received.map(({ packet, senderId }) => [packet.right?.type, senderId]))
            .toEqual([['hello', 'guest'], ['motion', 'guest']]);
    });

    it('hears a player on another build over RTC, so that its host can tell it to reload', () => {
        const carriers = listenToWorkshop();
        carriers.rtc({ peerId: 'guest', data: { type: 'hello', protocol: WORKSHOP_PROTOCOL + 1, ...toHost } });
        expect(carriers.received.map(({ packet }) => packet.left)).toEqual(['other-protocol-hello']);
    });

    // D1168: the game repairs a lost control message itself, so none asks the platform to confirm or retry it.
    it.each(CONTROL_PACKETS)('sends a $type straight and through the server at once to the seats it names', async (packet) => {
        const room = sendToWorkshop(['near', 'bystander']);
        room.transport.sendControl(packet, ['near', 'far'], new AbortController().signal);
        await vi.waitFor(() => expect(room.ws).toHaveLength(1));
        const sendNumber = expect.any(Number);
        const stamped = { ...packet, protocol: WORKSHOP_PROTOCOL, roomRef: workshop, recipientPeerIds: ['near', 'far'], sendNumber };
        expect(room.rtc.map(({ data }) => data)).toEqual([stamped]);
        expect(room.ws).toEqual([{
            data: room.rtc[0].data,
            options: { scope: 'room', recipientPeerIds: ['near', 'far'], ttlMs: 1000, ack: 'none', reliability: 'fast' }
        }]);
    });

    it('sends a live packet through the server only to the seats whose RTC lane does not take it', async () => {
        const room = sendToWorkshop(['near']);
        const signal = new AbortController().signal;
        const preview = { type: 'preview', directorEpoch: 1, epoch: 1, number: 1, stroke: null } as const;
        await room.transport.sendLive(preview, ['near'], signal);
        expect(room.ws).toEqual([]);
        await expect(room.transport.sendLive(preview, ['near', 'far'], signal)).rejects.toThrow('The WebSocket copy is lost.');
        expect(room.ws.map(({ options }) => [options?.recipientPeerIds, options?.reliability])).toEqual([[['far'], 'fast']]);
    });

    // A lane that is busy keeps one waiting packet per key and drops the one before it.
    it('lets a waiting control packet be replaced only by a later one of its type to the same seats', async () => {
        const room = sendToWorkshop(['near', 'far']);
        const signal = new AbortController().signal;
        const [greeting, , state, pulse] = CONTROL_PACKETS;
        for (const packet of [greeting, state, pulse]) {
            room.transport.sendControl(packet, ['near'], signal);
            room.transport.sendControl(packet, ['near'], signal);
            room.transport.sendControl(packet, ['far'], signal);
        }
        await vi.waitFor(() => expect(room.rtc).toHaveLength(9));
        const keys = room.rtc.map(({ key }) => key);
        expect(new Set(keys).size).toBe(6);
        expect([keys[1], keys[4], keys[7]]).toEqual([keys[0], keys[3], keys[6]]);
    });
});
