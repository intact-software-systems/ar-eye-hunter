import {
    decodeRtcSignalingRoute,
    validateRtcSignalingMessage
} from '@shared-server/rallar-system/communication/decode-rtc-signaling-route.ts';
import {
    newALEventRoute,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import {
    describe,
    expect,
    it
} from 'vitest';

const ANSWER_PAYLOAD = { description: { type: 'answer', sdp: 'sdp' }, candidate: null };
const ICE_PAYLOAD = { description: null, candidate: { candidate: 'candidate:1 1 udp 1 10.0.0.1 9 typ host', sdpMid: '0' } };

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };

describe('RTC signaling route authority', () => {
    it('rejects a signal that names no room', () => {
        const named = createSignal({});
        const message: ALMessage = { ...named, targets: { mode: 'unicast', toPeerId: 'receiver' } };
        expect(validateRtcSignalingMessage(message).left?.code).toBe('malformed');
    });

    it('routes an offer from its authenticated origin to its bound recipient', () => {
        const message = createSignal({});
        expect(decodeRtcSignalingRoute(message).right).toEqual({ toId: 'receiver', room: ROOM });
        expect(validateRtcSignalingMessage(message).right).toBe(message);
    });

    it.each([
        { signalType: 'Answer', payload: ANSWER_PAYLOAD },
        { signalType: 'IceCandidate', offerId: undefined, payload: ICE_PAYLOAD }
    ])('routes a $signalType, which carries its sending connection generation', (replacement) => {
        const message = createSignal(replacement);
        expect(validateRtcSignalingMessage(message).right).toBe(message);
    });

    it.each([
        { fromId: 'victim' },
        { toId: 'another-recipient' }
    ])('rejects a signaling identity that differs from its AL envelope: %j', (replacement) => {
        expect(validateRtcSignalingMessage(createSignal(replacement)).left?.code).toBe('unauthorized');
    });

    it.each([
        { unexpected: true },
        { channel: 'OldRtcSignal' },
        { toId: undefined },
        { offerId: undefined },
        { offerId: null },
        { offerId: '' },
        { offerId: '   ' },
        { offerId: 17 },
        { connectionGeneration: undefined },
        { connectionGeneration: null },
        { connectionGeneration: -1 },
        { connectionGeneration: 1.5 },
        { connectionGeneration: Number.POSITIVE_INFINITY },
        { connectionGeneration: '1' },
        { signalType: 'Answer', connectionGeneration: undefined, payload: ANSWER_PAYLOAD },
        { signalType: 'IceCandidate', offerId: undefined, connectionGeneration: undefined, payload: ICE_PAYLOAD },
        { signalType: 'IceCandidate', offerId: undefined, connectionGeneration: -1, payload: ICE_PAYLOAD },
        { signalType: 'Renegotiate' },
        { payload: { description: { type: 'offer', sdp: 'sdp', extra: true }, candidate: null } },
        { payload: { description: { type: 'offer', sdp: 'sdp' }, candidate: null, extra: true } },
        { payload: { description: { type: 'answer', sdp: 'sdp' }, candidate: null } },
        { signalType: 'IceCandidate', payload: ICE_PAYLOAD }
    ])('rejects a malformed signaling value: %j', (replacement) => {
        expect(validateRtcSignalingMessage(createSignal(replacement)).left?.code).toBe('malformed');
    });
});

function createSignal(replacement: Readonly<Record<string, unknown>>): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'sender',
        route: newALEventRoute('rtc', 'receiver'),
        toPeerId: 'receiver',
        typeId: 'rtc',
        resource: {
            channel: 'RtcSignal',
            type: 'Signal',
            fromId: 'sender',
            toId: 'receiver',
            sessionId: 'sender',
            token: 'ticket',
            signalType: 'Offer',
            offerId: 'offer-1',
            connectionGeneration: 1,
            payload: { description: { type: 'offer', sdp: 'sdp' }, candidate: null },
            ...replacement
        },
        options: { groupRef: ROOM }
    });
}
