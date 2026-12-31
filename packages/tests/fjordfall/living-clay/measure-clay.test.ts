import { expect, it } from 'vitest';

import { measureClay } from '../../../../apps/fjordfall/living-clay/measure-clay.ts';

it('compares solid edits on a round body without counting added clay as a bend', { timeout: 20000 }, () => {
    const { pull, bend } = measureClay(performance, { warmup: 1, samples: 2 });
    expect(bend.v2).toBe('unsupported: solid strokes only add or cut');
    for (const result of [pull.v2, pull.v3, pull.hybrid, bend.v3, bend.hybrid]) {
        expect(result.final.height).toBeGreaterThan(2.2);
        expect(result.final.geometryBytes).toBeGreaterThan(0);
        for (const phase of [result.previewMs, result.settleMs]) {
            expect(phase.p50).toBeGreaterThanOrEqual(0);
            expect(phase.p95).toBeGreaterThanOrEqual(phase.p50);
        }
    }
    expect(pull.v3.final).toEqual(pull.hybrid.final);
    expect(bend.v3.final).toEqual(bend.hybrid.final);
    expect(pull.v3.final.tipRight).toBeLessThan(.3);
    expect(bend.v3.final.tipRight).toBeGreaterThan(.4);
    expect(bend.hybrid.preview.tipRight).toBeGreaterThan(.4);
});

it('excludes warmups and separates preview from release', { timeout: 20000 }, () => {
    const timestamps = [0, 800, 1800, 2000, 2001, 2005, 2010, 2012, 2019];
    let index = 0;
    const result = measureClay({ now: () => timestamps[index++ % timestamps.length] }, { warmup: 1, samples: 2 });
    expect(result.pull.v3.previewMs).toEqual({ p50: 1, p95: 2 });
    expect(result.pull.v3.settleMs).toEqual({ p50: 4, p95: 7 });
});
