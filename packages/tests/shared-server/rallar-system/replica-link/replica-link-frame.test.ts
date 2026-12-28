import { describe, expect, it } from 'vitest';

import {
    decodeReplicaLinkFrame,
    encodeReplicaLinkFrame,
    type ReplicaLinkControlFrame
} from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';

describe('replica link frames', () => {
    it.each<ReplicaLinkControlFrame>([
        { kind: 'hello', protocolVersion: 1, streamId: 'a', peerStreamId: 'b' },
        { kind: 'ping', sentAtMs: 12.5 },
        { kind: 'pong', sentAtMs: 0 }
    ])('reads back the $kind frame it wrote', (frame) => {
        expect(decodeReplicaLinkFrame(encodeReplicaLinkFrame(frame))).toEqual(frame);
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
        ['a signal without its scope', '{"kind":"signal","message":{}}'],
        ['a signal whose scope names no workspace', '{"kind":"signal","scope":{"applicationId":"a"},"message":{}}'],
        ['a signal whose message is not an object', '{"kind":"signal","scope":{"applicationId":"a","workspaceId":"w"},"message":"text"}']
    ])('reads %s as no frame', (_name, text) => {
        expect(decodeReplicaLinkFrame(text)).toBeUndefined();
    });
});
