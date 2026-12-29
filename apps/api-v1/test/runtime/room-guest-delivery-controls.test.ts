import { expect, test } from 'bun:test';

import { newALMulticastMessage, type ALMessage, type ALReliability } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';

import { RoomGuestDeliveryControls } from '../../src/runtime/room-guest-delivery-controls.ts';

const FULL_MEMORY = 1_024;
const ROOM = { applicationId: 'app', workspaceId: 'default', groupId: 'room' };
const GUEST = { roomRef: ROOM, clientId: 'guest', sessionId: 'guest' };

test('fast messages, which are never acknowledged, do not push out the ones a guest still owes a receipt for', () => {
    const controls = new RoomGuestDeliveryControls('server', GUEST);
    const receipted = messageOf('at-least-once');
    controls.remember('outbound', receipted);

    for (let index = 0; index < FULL_MEMORY; index += 1) {
        controls.remember('outbound', messageOf('fast'));
    }

    expect(controls.permits(acknowledgementOf(receipted), 'inbound')).toBe(true);
});

function messageOf(reliability: ALReliability): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: 1_000,
        senderId: 'host',
        route: { topicId: 'app.jump', contextId: 'room', resourceId: 'jump' },
        groupRef: ROOM,
        typeId: 'app.jump.v1',
        resource: {},
        options: { ttlMs: 1_000, reliability, ack: reliability === 'fast' ? 'none' : 'receiver' }
    });
}

function acknowledgementOf({ id }: ALMessage): ALMessage {
    return newALAckControlMessage(
        { ...id, senderId: 'guest', msgId: 'ack' },
        {
            ackedMsgId: id.msgId,
            fromPeerId: 'guest',
            toPeerId: 'server',
            originPeerId: id.senderId,
            logicalRecipientPeerId: 'guest',
            carrier: 'ws',
            status: 'delivered',
            observedAtEpochMs: 1_000,
            proof: null
        }
    );
}
