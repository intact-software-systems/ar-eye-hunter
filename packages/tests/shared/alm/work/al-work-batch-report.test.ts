import { describe, expect, it } from 'vitest';

import { computeALWorkSpansMs } from '@shared/alm/work/al-work-batch-report.ts';

describe('the time a batch report gives overlapping spans', () => {
    it.each([
        { name: 'no span', spans: [], coveredMs: 0 },
        { name: 'spans apart, latest first', spans: [[20, 25], [0, 10]], coveredMs: 15 },
        { name: 'spans that overlap', spans: [[0, 14], [7, 21]], coveredMs: 21 },
        { name: 'a span inside another, then one that overlaps the outer', spans: [[0, 20], [5, 10], [15, 25]], coveredMs: 25 }
    ])('counts shared time once and time between spans not at all: $name', ({ spans, coveredMs }) => {
        expect(computeALWorkSpansMs(spans.map(([startedAtMs, endedAtMs]) => ({ startedAtMs, endedAtMs })))).toBe(coveredMs);
    });
});
