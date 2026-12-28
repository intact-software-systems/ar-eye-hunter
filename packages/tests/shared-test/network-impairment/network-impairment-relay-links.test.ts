import { describe, expect, it } from 'vitest';

import {
    computeNetworkImpairmentLinkSeed,
    NetworkImpairmentRelayLinks
} from '@shared-test/network-impairment/network-impairment-relay-links.ts';
import type { NetworkImpairment } from '@shared-test/network-impairment/network-impairment.ts';

const LOSSY: NetworkImpairment = {
    latencyMs: 0,
    jitterMs: 0,
    lossRatio: 0.4,
    bytesPerSecond: 'uncapped',
    queueLimitMs: 'unbounded',
    seed: 11
};

/** 32-bit FNV-1a of the text `7/a>b`, from an implementation outside this repository. */
const FNV_1A_32_OF_7_A_B = 0x2E66AD76;

function createLinks(impairment: NetworkImpairment): NetworkImpairmentRelayLinks {
    return NetworkImpairmentRelayLinks.create('datagram', impairment).fold(
        (issues) => {
            throw new Error(`The test's impairment was refused: ${issues.join('; ')}`);
        },
        (links) => links
    );
}

/** Which of `count` units offered to the named link, whose sequence has its name, are lost, by index. */
function readLostIndexes(links: NetworkImpairmentRelayLinks, linkName: string, count: number): readonly number[] {
    return readLostIndexesOfSequence(links, { linkName, sequenceName: linkName }, count);
}

function readLostIndexesOfSequence(
    links: NetworkImpairmentRelayLinks,
    names: Readonly<{ linkName: string; sequenceName: string; }>,
    count: number
): readonly number[] {
    return Array.from({ length: count }, (_unused, index) => index)
        .filter((index) => links.getLink(names.linkName, names.sequenceName).scheduleUnit({ sizeBytes: 100, arrivalMs: index }).kind === 'drop');
}

describe('network impairment relay links', () => {
    it('gives each named link its own sequence, the same one whenever the name and the impairment are the same', () => {
        const links = createLinks(LOSSY);
        const again = createLinks(LOSSY);
        const otherSeed = createLinks({ ...LOSSY, seed: 12 });

        const forward = readLostIndexes(links, 'director>player', 200);
        const backward = readLostIndexes(links, 'player>director', 200);

        expect(forward.length).toBeGreaterThan(0);
        expect(backward).not.toEqual(forward);
        expect(readLostIndexes(again, 'player>director', 200)).toEqual(backward);
        expect(readLostIndexes(again, 'director>player', 200)).toEqual(forward);
        expect(readLostIndexes(otherSeed, 'director>player', 200)).not.toEqual(forward);
    });

    it('starts links that are counted apart and share a sequence name on the same sequence, each from its beginning', () => {
        const links = createLinks(LOSSY);

        const first = readLostIndexesOfSequence(links, { linkName: '1:up', sequenceName: 'up' }, 200);
        const second = readLostIndexesOfSequence(links, { linkName: '2:up', sequenceName: 'up' }, 150);
        const counts = links.getCounts().byLinkName;

        expect(first.length).toBeGreaterThan(0);
        expect(second).toEqual(first.filter((index) => index < 150));
        expect(first).toEqual(readLostIndexes(createLinks(LOSSY), 'up', 200));
        expect(counts.get('1:up')?.offered.units).toBe(200);
        expect(counts.get('2:up')?.offered.units).toBe(150);
    });

    it('derives a link seed from the text of the impairment seed and the sequence name', () => {
        expect(computeNetworkImpairmentLinkSeed(7, 'a>b')).toBe(FNV_1A_32_OF_7_A_B);
        expect(computeNetworkImpairmentLinkSeed(7, 'b>a')).not.toBe(FNV_1A_32_OF_7_A_B);
        expect(computeNetworkImpairmentLinkSeed(8, 'a>b')).not.toBe(FNV_1A_32_OF_7_A_B);
    });

    it('counts every link in the total, a retired one too, and each remaining link by its name', () => {
        const links = createLinks({ ...LOSSY, lossRatio: 0 });

        links.getLink('a>b', 'a>b').scheduleUnit({ sizeBytes: 100, arrivalMs: 0 });
        links.getLink('a>b', 'a>b').scheduleUnit({ sizeBytes: 50, arrivalMs: 1 });
        links.getLink('b>a', 'b>a').scheduleUnit({ sizeBytes: 7, arrivalMs: 2 });
        links.retireLink('a>b');
        const counts = links.getCounts();

        expect(counts.total.offered).toEqual({ units: 3, bytes: 157 });
        expect(counts.total.released).toEqual({ units: 3, bytes: 157 });
        expect([...counts.byLinkName.keys()]).toEqual(['b>a']);
        expect(counts.byLinkName.get('b>a')?.offered).toEqual({ units: 1, bytes: 7 });
    });

    it('starts every link and every count again when the impairment is replaced', () => {
        const links = createLinks(LOSSY);
        const fromStart = readLostIndexes(createLinks(LOSSY), 'a>b', 50);

        readLostIndexes(links, 'a>b', 13);
        links.retireLink('a>b');
        readLostIndexes(links, 'c>d', 5);
        const replaced = links.setImpairment(LOSSY);

        expect(replaced.right).toEqual(LOSSY);
        expect(links.getCounts().total.offered).toEqual({ units: 0, bytes: 0 });
        expect(links.getCounts().byLinkName.size).toBe(0);
        expect(readLostIndexes(links, 'a>b', 50)).toEqual(fromStart);
    });

    it('refuses an impairment its kind of link cannot apply, at creation and afterwards, and keeps the one it had', () => {
        const refusedAtCreation = NetworkImpairmentRelayLinks.create('stream', LOSSY);
        const links = createLinks(LOSSY);
        const lostBefore = readLostIndexes(createLinks(LOSSY), 'a>b', 60);
        readLostIndexes(links, 'a>b', 20);

        const refused = links.setImpairment({ ...LOSSY, lossRatio: 1, latencyMs: -1 });

        expect(refusedAtCreation.left).toEqual(['lossRatio must be 0 on a stream link, which cannot lose a unit']);
        expect(refused.left).toEqual([
            'latencyMs must be a number of milliseconds, 0 or more',
            'lossRatio must be a number from 0 to below 1'
        ]);
        expect(links.getCounts().total.offered.units).toBe(20);
        expect(readLostIndexes(links, 'a>b', 40)).toEqual(lostBefore.filter((index) => index >= 20).map((index) => index - 20));
    });
});
