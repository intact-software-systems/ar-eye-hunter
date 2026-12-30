import { describe, expect, it } from 'vitest';

import { RtcLiveLinkPace } from '@shared/multicast/live-pace/rtc-live-link-pace.ts';

const PACE = { laneKey: 'arena/pose', slowestCadenceMs: 800 };

function readHeld(pace: RtcLiveLinkPace, value: { msgId: string; atMs: number; unsent: Record<string, number>; }) {
    pace.start(value.msgId, PACE);
    const links = Object.entries(value.unsent).map(([peerId, unsentBytes]) => ({ peerId, unsentBytes }));
    const held = [...pace.takeHeldPeerIds(value.msgId, links, value.atMs)];
    pace.end(value.msgId);
    return held;
}

describe('RtcLiveLinkPace', () => {
    it('leaves out a link that still holds unsent bytes, and only that one', () => {
        const pace = new RtcLiveLinkPace();

        expect(readHeld(pace, { msgId: 'm1', atMs: 0, unsent: { near: 0, slow: 0 } })).toEqual([]);
        expect(readHeld(pace, { msgId: 'm2', atMs: 100, unsent: { near: 0, slow: 4_000 } })).toEqual(['slow']);
        expect(readHeld(pace, { msgId: 'm3', atMs: 200, unsent: { near: 0, slow: 0 } })).toEqual([]);
    });

    it('gives a full link a copy once the slowest cadence has gone by since its last one', () => {
        const pace = new RtcLiveLinkPace();
        readHeld(pace, { msgId: 'm1', atMs: 0, unsent: { near: 0, slow: 0 } });

        expect(readHeld(pace, { msgId: 'm2', atMs: 799, unsent: { near: 0, slow: 9_000 } })).toEqual(['slow']);
        expect(readHeld(pace, { msgId: 'm3', atMs: 800, unsent: { near: 0, slow: 9_000 } })).toEqual([]);
        expect(readHeld(pace, { msgId: 'm4', atMs: 900, unsent: { near: 0, slow: 9_000 } })).toEqual(['slow']);
    });

    it('holds no link when it would hold every one, since the stage already let the value go', () => {
        const pace = new RtcLiveLinkPace();
        readHeld(pace, { msgId: 'm1', atMs: 0, unsent: { near: 0, slow: 0 } });

        expect(readHeld(pace, { msgId: 'm2', atMs: 100, unsent: { near: 1, slow: 1 } })).toEqual([]);
    });

    it('answers the same for a value that is planned twice', () => {
        const pace = new RtcLiveLinkPace();
        readHeld(pace, { msgId: 'm1', atMs: 0, unsent: { near: 0, slow: 0 } });
        pace.start('m2', PACE);
        const links = [{ peerId: 'near', unsentBytes: 0 }, { peerId: 'slow', unsentBytes: 1 }];

        expect([...pace.takeHeldPeerIds('m2', links, 100)]).toEqual(['slow']);
        expect([...pace.takeHeldPeerIds('m2', links.map((link) => ({ ...link, unsentBytes: 5 })), 101)]).toEqual(['slow']);
    });

    it('holds nothing for a message that states no slowest cadence', () => {
        const pace = new RtcLiveLinkPace();

        expect([...pace.takeHeldPeerIds('command', [{ peerId: 'slow', unsentBytes: 60_000 }], 0)]).toEqual([]);
    });
});
