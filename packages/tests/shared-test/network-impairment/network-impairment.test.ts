import { describe, expect, it } from 'vitest';

import { decodeNetworkImpairment, validateNetworkImpairment } from '@shared-test/network-impairment/network-impairment.ts';

const UNIMPAIRED = {
    latencyMs: 0,
    jitterMs: 0,
    lossRatio: 0,
    bytesPerSecond: 'uncapped',
    queueLimitMs: 'unbounded',
    seed: 7
};

function toIssueFields(issues: readonly string[]): readonly string[] {
    return issues.map((issue) => issue.split(' ')[0] ?? '').sort();
}

describe('network impairment contract', () => {
    it('accepts an impairment at each edge of its ranges', () => {
        expect(validateNetworkImpairment(UNIMPAIRED)).toEqual([]);
        expect(validateNetworkImpairment({
            latencyMs: 250.5,
            jitterMs: 40,
            lossRatio: 0.999,
            bytesPerSecond: 0.5,
            queueLimitMs: 0.5,
            seed: -3
        })).toEqual([]);
    });

    it('names every field of a candidate that cannot be applied, not only the first', () => {
        const refused = decodeNetworkImpairment({
            latencyMs: -1,
            jitterMs: Number.NaN,
            lossRatio: 1,
            bytesPerSecond: 0,
            queueLimitMs: 'none',
            seed: 1.5,
            burstMs: 20
        });

        expect(refused.right).toBeUndefined();
        expect(toIssueFields(refused.left ?? [])).toEqual([
            'burstMs',
            'bytesPerSecond',
            'jitterMs',
            'latencyMs',
            'lossRatio',
            'queueLimitMs',
            'seed'
        ]);
    });

    it('names every missing field, and refuses a value that is not an object', () => {
        expect(toIssueFields(validateNetworkImpairment({}))).toEqual([
            'bytesPerSecond',
            'jitterMs',
            'latencyMs',
            'lossRatio',
            'queueLimitMs',
            'seed'
        ]);
        expect(decodeNetworkImpairment(null).left).toHaveLength(1);
        expect(decodeNetworkImpairment([UNIMPAIRED]).left).toHaveLength(1);
        expect(validateNetworkImpairment({ ...UNIMPAIRED, latencyMs: '5', bytesPerSecond: Infinity })).toHaveLength(2);
    });

    it('decodes a valid candidate to the impairment and refuses an invalid one', () => {
        expect(decodeNetworkImpairment(UNIMPAIRED).right).toEqual(UNIMPAIRED);

        expect(decodeNetworkImpairment({ ...UNIMPAIRED, lossRatio: -0.1 }).right).toBeUndefined();
    });
});
