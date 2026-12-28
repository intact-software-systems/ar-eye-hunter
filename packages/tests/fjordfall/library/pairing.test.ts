import { expect, it } from 'vitest';
import { IncomingBackup, pairingCode, readPairing } from '../../../../apps/fjordfall/src/library/backup/pairing.ts';

const offer = { type: 'offer', id: crypto.randomUUID(), expires: 300000, sdp: 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n' } as const;
it('limits a pairing to five minutes and binds the answer to the original invitation', () => {
    const code = pairingCode(offer);
    expect(readPairing(code, 0)).toEqual(offer);
    expect(readPairing(code, 300000)).toBeUndefined();
    expect(readPairing(code, -1)).toBeUndefined();
    expect(readPairing(code, 1, offer)).toBeUndefined();
    const reply = { ...offer, type: 'answer' } as const;
    expect(readPairing(pairingCode(reply), 1)).toBeUndefined();
    expect(readPairing(pairingCode(reply), 1, offer)).toEqual(reply);
    expect(readPairing(pairingCode({ ...reply, id: crypto.randomUUID() }), 1, offer)).toBeUndefined();
    expect(readPairing(pairingCode({ ...reply, expires: 299999 }), 1, offer)).toBeUndefined();
});
it('rejects malformed, oversized or media pairing codes', () => {
    for (
        const bad of [
            '',
            'xyz',
            'a'.repeat(32000),
            pairingCode({ ...offer, id: 'x' }),
            pairingCode({ ...offer, sdp: 'v=0\r\nm=audio 9\r\n' }),
            pairingCode({ ...offer, sdp: offer.sdp + 'm=video 9\r\n' })
        ]
    ) {
        expect(readPairing(bad, 1)).toBeUndefined();
    }
});
it('only releases complete, ordered binary data once and enforces packet and total bounds', async () => {
    const incoming = new IncomingBackup();
    expect(incoming.accept('size:5')).toBeUndefined();
    incoming.accept(new Uint8Array([104, 101]).buffer);
    incoming.accept(new Uint8Array([108, 108, 111]).buffer);
    expect(await incoming.accept('done')?.text()).toBe('hello');
    expect(() => incoming.accept('done')).toThrow();
    for (const data of ['size:0', 'size:67108865', 'size:-1', 'size:1.2', 'done', new ArrayBuffer(4)]) {
        expect(() => new IncomingBackup().accept(data)).toThrow();
    }
    for (const data of ['done', 'size:5', new ArrayBuffer(0), new ArrayBuffer(6)]) {
        const partial = new IncomingBackup();
        partial.accept('size:5');
        expect(() => partial.accept(data)).toThrow();
    }
    const big = new IncomingBackup();
    big.accept('size:67108864');
    expect(() => big.accept(new ArrayBuffer(16385))).toThrow();
});
