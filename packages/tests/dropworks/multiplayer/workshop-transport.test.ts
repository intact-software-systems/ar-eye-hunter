import { describe, expect, it } from 'vitest';

import type { ALTargets } from '@shared/al-contracts/al-contract.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { WorkshopTransport } from '../../../../apps/dropworks/src/multiplayer/workshop-transport.js';

const workshop: GroupRef = { applicationId: 'dropworks', workspaceId: 'default', groupId: 'workshop' };
const otherWorkshop: GroupRef = { ...workshop, groupId: 'other' };

/** Delivers one WebSocket control message with the given targets and answers what the workshop received. */
function receiveOverWs(targets: ALTargets): readonly string[] {
    let deliver: ((packet: string, message: { senderId: string; raw: { targets: ALTargets; }; }) => void) | undefined;
    const session = {
        roomRef: workshop,
        message: () => ({
            onWs: (handler: typeof deliver) => {
                deliver = handler;
                return () => {};
            }
        }),
        realtime: () => ({ on: () => () => {} })
    };
    const received: string[] = [];
    const stop = new WorkshopTransport(session, 'host').listen((packet: string) => received.push(packet));
    deliver!('hello', { senderId: 'guest', raw: { targets } });
    stop();
    return received;
}

describe('Dropworks workshop control reception', () => {
    it('accepts a room broadcast addressed to its workshop and ignores one addressed to another room', () => {
        expect(receiveOverWs({ mode: 'broadcast', scope: 'room', groupRef: workshop, recipientPeerIds: ['host'] })).toEqual(['hello']);
        expect(receiveOverWs({ mode: 'broadcast', scope: 'room', groupRef: otherWorkshop })).toEqual([]);
        expect(receiveOverWs({ mode: 'multicast', groupRef: otherWorkshop })).toEqual([]);
    });

    // B6 (latent): only `broadcast/room` passes the filter; no current sender produces a room multicast over WebSocket.
    it.fails('accepts a room multicast addressed to its workshop', () => {
        expect(receiveOverWs({ mode: 'multicast', groupRef: workshop, recipientPeerIds: ['host'] })).toEqual(['hello']);
    });
});
