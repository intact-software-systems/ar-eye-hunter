import {
    describe,
    expect,
    it
} from 'vitest';

import { decodeRtcSignal, decodeRtcSignalingMessage } from '@shared/webrtc/decode-rtc-signaling-message.ts';

describe('decodeRtcSignal', () => {
    it.each([
        { signalType: 'Offer', offerId: 'offer-1', payload: { description: { type: 'offer', sdp: 'offer-sdp' }, candidate: null } },
        { signalType: 'Answer', offerId: 'offer-1', payload: { description: { type: 'answer', sdp: 'answer-sdp' }, candidate: null } },
        { signalType: 'IceCandidate', payload: { description: null, candidate: { candidate: 'candidate:1' } } }
    ])('requires the sending connection generation on a $signalType', (signal) => {
        expect(() => decodeRtcSignal(signal)).toThrow('Invalid RTC connection generation');
        expect(decodeRtcSignal({ ...signal, connectionGeneration: 4 })).toEqual({ ...signal, connectionGeneration: 4 });
    });

    it('names the offer identity an ICE candidate must not carry', () => {
        expect(() =>
            decodeRtcSignal({
                signalType: 'IceCandidate',
                offerId: 'offer-1',
                connectionGeneration: 1,
                payload: { description: null, candidate: { candidate: 'candidate:1' } }
            })
        ).toThrow('Unexpected RTC ICE offer identity');
    });

    it('reads the mark of a copied offer, and refuses any other value of it', () => {
        const copy = {
            channel: 'RtcSignal',
            type: 'Signal',
            fromId: 'a',
            toId: 'z',
            sessionId: 'a',
            token: 'token',
            signalType: 'Offer',
            offerId: 'offer-1',
            repeated: true,
            connectionGeneration: 1,
            payload: { description: { type: 'offer', sdp: 'offer-sdp' }, candidate: null }
        };

        expect(decodeRtcSignalingMessage(JSON.stringify(copy))).toEqual(copy);
        expect(() => decodeRtcSignalingMessage(JSON.stringify({ ...copy, repeated: false }))).toThrow(
            'Invalid RTC offer repeat mark'
        );
        expect(() => decodeRtcSignalingMessage(JSON.stringify({ ...copy, signalType: 'Answer' }))).toThrow(
            'Invalid RTC signaling message'
        );
    });

    it.each(['Offer', 'Answer'])('refuses an %s message without the identity of its offer', (signalType) => {
        const message = {
            channel: 'RtcSignal',
            type: 'Signal',
            fromId: 'a',
            toId: 'z',
            sessionId: 'a',
            token: 'token',
            signalType,
            connectionGeneration: 1,
            payload: { description: { type: signalType.toLowerCase(), sdp: 'sdp' }, candidate: null }
        };

        expect(() => decodeRtcSignalingMessage(JSON.stringify(message))).toThrow('Invalid RTC offer identity');
    });
});
