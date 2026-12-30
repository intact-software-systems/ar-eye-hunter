import { describe, expect, it } from 'vitest';

import { RtcLiveLinkPace } from '@shared/multicast/live-pace/rtc-live-link-pace.ts';

/** Links by whether they are busy now. */
function createPace() {
    const busy: Record<string, boolean> = {};
    const asked: string[][] = [];
    const pace = new RtcLiveLinkPace({ ask: (peerIds) => asked.push([...peerIds]), isBusy: (peerId) => busy[peerId] ?? false });
    return { pace, busy, asked };
}

const PACE = { laneKey: 'arena/pose', slowestCadenceMs: 800 };

function readHeld(
    { pace, busy }: ReturnType<typeof createPace>,
    value: { msgId: string; atMs: number; links: Record<string, boolean>; }
) {
    Object.assign(busy, value.links);
    pace.start(value.msgId, PACE);
    const held = [...pace.takeHeldPeerIds(value.msgId, Object.keys(value.links), value.atMs)];
    pace.end(value.msgId);
    return held;
}

describe('RtcLiveLinkPace', () => {
    it('leaves out a link that is still busy, and only that one', () => {
        const page = createPace();

        expect(readHeld(page, { msgId: 'm1', atMs: 0, links: { near: false, slow: false } })).toEqual([]);
        expect(readHeld(page, { msgId: 'm2', atMs: 100, links: { near: false, slow: true } })).toEqual(['slow']);
        expect(readHeld(page, { msgId: 'm3', atMs: 200, links: { near: false, slow: false } })).toEqual([]);
    });

    it('gives a full link a copy once the slowest cadence has gone by since its last one', () => {
        const page = createPace();
        readHeld(page, { msgId: 'm1', atMs: 0, links: { near: false, slow: false } });

        expect(readHeld(page, { msgId: 'm2', atMs: 799, links: { near: false, slow: true } })).toEqual(['slow']);
        expect(readHeld(page, { msgId: 'm3', atMs: 800, links: { near: false, slow: true } })).toEqual([]);
        expect(readHeld(page, { msgId: 'm4', atMs: 900, links: { near: false, slow: true } })).toEqual(['slow']);
    });

    it('holds no link when it would hold every one, since the stage already let the value go', () => {
        const page = createPace();
        readHeld(page, { msgId: 'm1', atMs: 0, links: { near: false, slow: false } });

        expect(readHeld(page, { msgId: 'm2', atMs: 100, links: { near: true, slow: true } })).toEqual([]);
    });

    it('answers the same for a value that is planned twice', () => {
        const page = createPace();
        readHeld(page, { msgId: 'm1', atMs: 0, links: { near: false, slow: false } });
        page.pace.start('m2', PACE);
        page.busy['slow'] = true;

        expect([...page.pace.takeHeldPeerIds('m2', ['near', 'slow'], 100)]).toEqual(['slow']);
        page.busy['slow'] = false;
        expect([...page.pace.takeHeldPeerIds('m2', ['near', 'slow'], 101)]).toEqual(['slow']);
    });

    it('holds nothing for a message that states no slowest cadence', () => {
        const page = createPace();

        page.busy['slow'] = true;

        expect([...page.pace.takeHeldPeerIds('command', ['slow'], 0)]).toEqual([]);
    });

    it('asks every link at each look, and calls the way full only when each one is busy', () => {
        const { pace, busy, asked } = createPace();

        expect(pace.isEveryLinkBusy([])).toBe(false);
        expect(pace.isEveryLinkBusy(['near', 'slow'])).toBe(false);
        busy['slow'] = true;
        expect(pace.isEveryLinkBusy(['near', 'slow'])).toBe(false);
        busy['near'] = true;
        expect(pace.isEveryLinkBusy(['near', 'slow'])).toBe(true);
        expect(asked).toEqual([[], ['near', 'slow'], ['near', 'slow'], ['near', 'slow']]);
    });
});
