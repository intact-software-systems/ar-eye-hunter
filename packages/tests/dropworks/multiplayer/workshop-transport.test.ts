import { describe, expect, it } from 'vitest';

import type { ALTargets } from '@shared/al-contracts/al-contract.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { WORKSHOP_PROTOCOL } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import type { WorkshopPacket } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import { WorkshopRound } from '../../../../apps/dropworks/src/multiplayer/workshop-round.ts';
import { WorkshopTransport } from '../../../../apps/dropworks/src/multiplayer/workshop-transport.ts';

const workshop = { applicationId: 'dropworks', workspaceId: 'default', groupId: 'workshop' } satisfies GroupRef;
const otherWorkshop = { ...workshop, groupId: 'other' } satisfies GroupRef;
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
    { type: 'incompatible', directorEpoch: 1, recipient: 'guest' }
];

type WsListener = Parameters<WorkshopTransport.Messages['onWs']>[0];
type RtcListener = Parameters<WorkshopTransport.Realtime['on']>[0];

interface Carriers {
    readonly ws: WsListener;
    readonly rtc: RtcListener;
    readonly received: readonly WorkshopPacket[];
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
    const received: WorkshopPacket[] = [];
    transport.listen(({ packet }) => {
        if (packet.right !== undefined) {
            received.push(packet.right);
        }
    });
    if (listeners.ws === undefined || listeners.rtc === undefined) {
        throw new Error('Expected the transport to listen on both carriers.');
    }
    return { ws: listeners.ws, rtc: listeners.rtc, received };
}

function receiveOverWs(targets: ALTargets): readonly string[] {
    const carriers = listenToWorkshop();
    carriers.ws(hello, { senderId: 'guest', raw: { targets } });
    return carriers.received.map((packet) => packet.type);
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

    it('accepts only live packets for its own room over RTC', () => {
        const carriers = listenToWorkshop();
        const motion = { type: 'motion', protocol: WORKSHOP_PROTOCOL, directorEpoch: 1, epoch: 1, number: 2, motion: { props: {}, ink: [] } };
        const deliver = (data: WorkshopTransport.Payload) => carriers.rtc({ peerId: 'guest', data });
        deliver({ ...motion, roomRef: otherWorkshop });
        deliver({ ...hello, roomRef: workshop });
        deliver({ ...motion, roomRef: workshop });
        expect(carriers.received.map((packet) => packet.type)).toEqual(['motion']);
    });

    // D1168: the game repairs a lost control message itself, so none asks the platform to confirm or retry it.
    it.each(CONTROL_PACKETS)('sends a $type once, without a receipt, to the seats it names', (packet) => {
        const sent: Parameters<WorkshopTransport.Messages['sendWs']>[] = [];
        const transport = new WorkshopTransport({
            roomRef: workshop,
            own: 'guest',
            messages: {
                onWs: () => () => {},
                sendWs: (...send) => {
                    sent.push(send);
                    return Promise.reject(new Error('The control packet is lost.'));
                }
            },
            realtime: { on: () => () => {}, send: () => Promise.reject(new Error('A control packet never rides RTC.')) }
        });
        transport.sendControl(packet, ['host']);
        transport.sendControl(packet, undefined);
        const once = { ttlMs: 1000, ack: 'none', reliability: 'best-effort' };
        expect(sent.map(([, options]) => options)).toEqual([{ ...once, recipientPeerIds: ['host'] }, once]);
    });
});
