import { describe, expect, it } from 'vitest';

import {
    decodeReplicaLinkFrame,
    encodeReplicaLinkDirectMessage,
    encodeReplicaLinkFrame,
    type ReplicaLinkControlFrame
} from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';

import { createRtcSignalingMessage } from '../communication/rtc-signaling-fixture.ts';

describe('replica link frames', () => {
    it.each<ReplicaLinkControlFrame>([
        { kind: 'hello', protocolVersion: 1, streamId: 'a', peerStreamId: 'b' },
        { kind: 'ping', sentAtMs: 12.5 },
        { kind: 'pong', sentAtMs: 0 }
    ])('reads back the $kind frame it wrote', (frame) => {
        expect(decodeReplicaLinkFrame(encodeReplicaLinkFrame(frame))).toEqual(frame);
    });

    it.each(['signal', 'fast'] as const)('reads back the recipients, scope and message of a %s frame', (kind) => {
        const message = createRtcSignalingMessage('offer-1');
        const scope = { applicationId: 'app', workspaceId: 'workspace' };

        expect(decodeReplicaLinkFrame(encodeReplicaLinkDirectMessage({ kind, scope, recipientSessionIds: ['one', 'two'], message })))
            .toEqual({ kind, scope, recipientSessionIds: ['one', 'two'], message: JSON.parse(JSON.stringify(message)) });
    });

    it.each([
        ['text that is not JSON', 'hello'],
        ['a JSON array', '[]'],
        ['an unknown kind', '{"kind":"live"}'],
        ['a hello without the sender', '{"kind":"hello","protocolVersion":1,"peerStreamId":"b"}'],
        ['a hello with an empty target', '{"kind":"hello","protocolVersion":1,"streamId":"a","peerStreamId":""}'],
        ['a hello with a version that is not a whole number', '{"kind":"hello","protocolVersion":"1","streamId":"a","peerStreamId":"b"}'],
        ['a ping without its time', '{"kind":"ping"}'],
        ['a notice without what it says', '{"kind":"notice"}'],
        ['a notice that is not an object', '{"kind":"notice","notice":[]}'],
        ['a signal without its scope', '{"kind":"signal","recipientSessionIds":["r"],"message":{}}'],
        ['a signal whose scope names no workspace', '{"kind":"signal","scope":{"applicationId":"a"},"recipientSessionIds":["r"],"message":{}}'],
        [
            'a signal whose message is not an object',
            '{"kind":"signal","scope":{"applicationId":"a","workspaceId":"w"},"recipientSessionIds":["r"],"message":"text"}'
        ],
        ['a fast message without its recipients', '{"kind":"fast","scope":{"applicationId":"a","workspaceId":"w"},"message":{}}'],
        [
            'a fast message to a recipient without an id',
            '{"kind":"fast","scope":{"applicationId":"a","workspaceId":"w"},"recipientSessionIds":["r",""],"message":{}}'
        ]
    ])('reads %s as no frame', (_name, text) => {
        expect(decodeReplicaLinkFrame(text)).toBeUndefined();
    });
});
