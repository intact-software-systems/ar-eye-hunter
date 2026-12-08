import { describe, expect, it } from 'vitest';

import type { ALTargets } from '@shared/al-contracts/al-contract.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { WORKSHOP_PROTOCOL } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import type { WorkshopPacket } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import { WorkshopTransport } from '../../../../apps/dropworks/src/multiplayer/workshop-transport.ts';

const workshop: GroupRef = { applicationId: 'dropworks', workspaceId: 'default', groupId: 'workshop' };
const otherWorkshop: GroupRef = { ...workshop, groupId: 'other' };
const hello = { type: 'hello', protocol: WORKSHOP_PROTOCOL, directorEpoch: 1, join: 7, epoch: 1, revision: -1, sequence: 1 };

type WsHandler = Parameters<WorkshopTransport.Dependencies['messages']['onWs']>[0];
type RtcHandler = Parameters<WorkshopTransport.Dependencies['realtime']['on']>[0];

interface Carriers {
    readonly ws: WsHandler;
    readonly rtc: RtcHandler;
    readonly received: readonly WorkshopPacket[];
}

/** A transport over channels the test drives by hand; answers what the workshop received. */
function listenToWorkshop(): Carriers {
    const handlers: { ws?: WsHandler; rtc?: RtcHandler; } = {};
    const transport = new WorkshopTransport({
        roomRef: workshop,
        own: 'host',
        messages: {
            onWs: (handler) => {
                handlers.ws = handler;
                return () => {};
            },
            sendWs: () => Promise.reject(new Error('This test sends nothing.'))
        },
        realtime: {
            on: (handler) => {
                handlers.rtc = handler;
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
    if (handlers.ws === undefined || handlers.rtc === undefined) {
        throw new Error('Expected the transport to listen on both carriers.');
    }
    return { ws: handlers.ws, rtc: handlers.rtc, received };
}

function receiveOverWs(targets: ALTargets): readonly string[] {
    const carriers = listenToWorkshop();
    const message = { senderId: 'guest', raw: { targets } };
    void carriers.ws(hello, message as Parameters<WsHandler>[1]);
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
        const deliver = (data: object) => void carriers.rtc({ peerId: 'guest', data } as Parameters<RtcHandler>[0]);
        deliver({ ...motion, roomRef: otherWorkshop });
        deliver({ ...hello, roomRef: workshop });
        deliver({ ...motion, roomRef: workshop });
        expect(carriers.received.map((packet) => packet.type)).toEqual(['motion']);
    });
});
