import { describe, expect, it } from 'vitest';

import {
    toConfirmationBundles,
    toConfirmationsOfFrame
} from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/confirmation-bundle.ts';

function toFrame(sender: string, parts: object = {}): string {
    return JSON.stringify({
        id: { msgId: `m-${sender}`, senderId: sender },
        payload: { typeId: 'edge.trial.confirmation.v1', resource: `{"confirmations":["${sender}"]}` },
        targets: { recipientPeerIds: ['a'], snapshotVersion: 7 },
        proof: { signature: `signed-by-${sender}` },
        ...parts
    });
}

describe('several confirmations in one frame', () => {
    it('come out as they went in, letter for letter, since each is signed', () => {
        const frames = [toFrame('b'), toFrame('c', { targets: { recipientPeerIds: ['a', 'd'], snapshotVersion: 8 } }), toFrame('d')];
        const bundles = toConfirmationBundles(frames);

        expect(bundles).toHaveLength(1);
        expect(toConfirmationsOfFrame(bundles[0]!)).toEqual(frames);
    });

    it('say only once what they share', () => {
        const shared = { targets: { recipientPeerIds: Array.from({ length: 20 }, (_, index) => `player-${index}`) } };
        const frames = [toFrame('b', shared), toFrame('c', shared)];

        expect(toConfirmationBundles(frames)[0]!.length).toBeLessThan(frames[0]!.length + 200);
    });

    it('leave a lone one as it is', () => {
        expect(toConfirmationBundles([toFrame('b')])).toEqual([toFrame('b')]);
        expect(toConfirmationsOfFrame(toFrame('b'))).toEqual([toFrame('b')]);
    });

    it('go apart when their fields differ, so no field of one shows up in another', () => {
        const frames = [toFrame('b', { diagnostics: { visited: ['b'] } }), toFrame('c'), toFrame('d')];
        const bundles = toConfirmationBundles(frames);

        expect(bundles).toHaveLength(2);
        expect(bundles.flatMap(toConfirmationsOfFrame)).toEqual(frames);
    });

    it('go apart when a field is only named in another order, or lies deeper', () => {
        const frames = [
            toFrame('b', { extra: { one: 1, two: 2 } }),
            toFrame('c', { extra: { two: 2, one: 1 } }),
            toFrame('d', { extra: { two: 2 } })
        ];
        const bundles = toConfirmationBundles(frames);

        expect(bundles).toHaveLength(3);
        expect(bundles.flatMap(toConfirmationsOfFrame)).toEqual(frames);
    });

    it('fill no frame with more than one message may list', () => {
        const frames = Array.from({ length: 300 }, (_, index) => toFrame(`p${index}`));

        expect(toConfirmationBundles(frames).map((bundle) => toConfirmationsOfFrame(bundle).length)).toEqual([256, 44]);
    });

    it('fill no frame past the size that one message may have', () => {
        const frames = Array.from({ length: 30 }, (_, index) => toFrame(`p${index}`, { filler: `${index}`.repeat(5_000) }));
        const bundles = toConfirmationBundles(frames);

        expect(Math.max(...bundles.map((bundle) => bundle.length))).toBeLessThanOrEqual(64 * 1024);
        expect(bundles.length).toBeGreaterThan(1);
        expect(bundles.flatMap(toConfirmationsOfFrame)).toEqual(frames);
    });
});
