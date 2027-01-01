import { afterEach, describe, expect, it, vi } from 'vitest';

import { observePeerConnections } from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/observe-peer-connections.ts';

class Channel extends EventTarget {
    bufferedAmount = 70;
    send(): void {}
}

class PeerConnection extends EventTarget {
    createDataChannel(): Channel {
        return new Channel();
    }
}

/** As edge delivery writes it on the wire, without the parts that nothing here reads. */
function toCopyFrame(typeId: string, nextHop: string): string {
    const resource = '[{"at":["e6d44d96",3,3,1],"id":"93ffb2ac-18db-4e5f-a2db-52868283c678","type":"edge.trial.data.v1"},\n' +
        '{"key":"p3-3","sentAtMs":1767225616602,"filler":"xx"}]';
    return JSON.stringify({
        id: { v: 4, msgId: 'e5dd6eec-ac83-46b0-b5ba-4325b8c7ebdb.session-a', senderId: 'session-a' },
        payload: { typeId, resource },
        forwarding: { nextHopPeerIds: [nextHop] }
    });
}

describe('the frames of edge delivery on a page\'s data channels', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('are noted with the message they carry, both ways, and a confirmation is not', () => {
        vi.stubGlobal('RTCPeerConnection', PeerConnection);
        const observed = observePeerConnections();
        const channel = new RTCPeerConnection().createDataChannel('data');
        const send = (frame: string) => channel.send(frame);
        send(toCopyFrame('al.edge.copy', 'session-b'));
        send(toCopyFrame('al.edge.copy.every-way', 'session-b'));
        send(toCopyFrame('al.edge.confirmation', 'session-b'));
        channel.dispatchEvent(new MessageEvent('message', { data: toCopyFrame('al.edge.copy', 'session-a') }));

        const frameId = 'e5dd6eec-ac83-46b0-b5ba-4325b8c7ebdb.session-a';
        const { framesSent, framesArrived } = observed.readRecord();
        expect(framesSent).toMatchObject([1, 2].map(() => ({ frameId, keys: ['p3-3'], toSessionId: 'session-b', unsentBytes: 70 })));
        expect(framesArrived).toMatchObject([{ frameId, fromSessionId: 'session-b' }]);
    });
});
