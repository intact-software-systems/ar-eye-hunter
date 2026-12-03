import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALAckAlgo } from '@shared/al-contracts/al-policy.ts';
import { isRtcPublisherProofRequired } from '@shared/multicast/publication/is-rtc-publisher-proof-required.ts';

import { createOriginReceiverMulticast, ORIGIN_ROOM } from '../rtc-origin-overlay-fixture.ts';

const RECEIVER: ALMessage = createOriginReceiverMulticast('receiver');

describe('isRtcPublisherProofRequired', () => {
    it.each<[string, ALMessage, boolean]>([
        ['a receiver room multicast', RECEIVER, true],
        ['a group-leader room multicast', { ...RECEIVER, delivery: { reliability: 'at-least-once', ack: 'group-leader' } }, true],
        ['a room multicast asking no receipt', toUnreceipted(RECEIVER), true],
        ['a room multicast asking a hop receipt', toQosAck(toUnreceipted(RECEIVER), 'hop'), true],
        ['a room multicast asking a subtree receipt', toQosAck(toUnreceipted(RECEIVER), 'subtree'), true],
        ['a listed room broadcast asking receiver', createRoomBroadcast({ ack: 'receiver', recipientPeerIds: ['b', 'c'] }), true],
        ['a listed room broadcast asking no receipt', createRoomBroadcast({ ack: 'none', recipientPeerIds: ['b', 'c'] }), true],
        ['a room broadcast naming only its exclusions and asking receiver', createRoomBroadcast({ ack: 'receiver', exceptPeerIds: ['c'] }), true],
        ['a room broadcast naming only its exclusions and asking no receipt', createRoomBroadcast({ ack: 'none', exceptPeerIds: ['c'] }), true],
        ['a receiver room unicast, whose channel peer must be its origin', createRoomUnicast('receiver'), false],
        ['a room unicast asking no receipt', createRoomUnicast('none'), false]
    ])('on a topic that is not granted, asks a proof of %s: %s', (_name, message, required) => {
        expect(isRtcPublisherProofRequired({ message, topicGranted: false })).toBe(required);
    });

    it('asks a proof of every frame on a granted topic, whatever its shape or receipt', () => {
        expect([toUnreceipted(RECEIVER), createRoomUnicast('none')].map((message) => isRtcPublisherProofRequired({ message, topicGranted: true })))
            .toEqual([true, true]);
    });
});

function toUnreceipted(message: ALMessage): ALMessage {
    return { ...message, delivery: { reliability: 'best-effort', ack: 'none' } };
}

function toQosAck(message: ALMessage, algo: ALAckAlgo): ALMessage {
    return { ...message, qos: { ...message.qos, ack: { algo } } };
}

interface RoomBroadcastInput {
    readonly ack: 'receiver' | 'none';
    readonly recipientPeerIds?: readonly string[];
    readonly exceptPeerIds?: readonly string[];
}

function createRoomBroadcast(input: RoomBroadcastInput): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: RECEIVER.route,
        scope: 'room',
        typeId: RECEIVER.payload.typeId,
        resource: {},
        options: {
            ack: input.ack,
            reliability: input.ack === 'none' ? 'best-effort' : 'at-least-once',
            groupRef: ORIGIN_ROOM,
            recipientPeerIds: input.recipientPeerIds,
            exceptPeerIds: input.exceptPeerIds
        }
    });
}

function createRoomUnicast(ack: 'receiver' | 'none'): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: RECEIVER.route,
        toPeerId: 'c',
        typeId: RECEIVER.payload.typeId,
        resource: {},
        options: { ack, reliability: ack === 'none' ? 'best-effort' : 'at-least-once', groupRef: ORIGIN_ROOM }
    });
}
