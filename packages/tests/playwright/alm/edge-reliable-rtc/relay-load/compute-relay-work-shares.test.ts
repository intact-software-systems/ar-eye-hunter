import { describe, expect, it } from 'vitest';

import {
    computeRelayWorkSamples,
    toBundleModules
} from '../../../../../../tests/playwright/alm/edge-reliable-rtc/relay-load/compute-relay-work-shares.ts';

const BUNDLE = ['(() => {', '  // packages/a.ts', '  function a() {', '  }', '  // node_modules/x/b.js', '  function b() {}'].join('\n');

function toNode(id: number, [url, lineNumber, functionName]: readonly [string, number, string], children: number[] = []) {
    return { id, callFrame: { functionName, scriptId: '1', url, lineNumber, columnNumber: 0 }, children };
}

describe('where a relay page\'s work goes', () => {
    it('names the module of each line of the page\'s script', () => {
        expect(toBundleModules(BUNDLE)).toEqual([
            'bundle',
            'packages/a.ts',
            'packages/a.ts',
            'packages/a.ts',
            'node_modules/x/b.js',
            'node_modules/x/b.js'
        ]);
    });

    it('counts a sample for the innermost function of the page, and none outside the page\'s own tasks', () => {
        const samples = computeRelayWorkSamples({
            profile: {
                nodes: [
                    toNode(1, ['', -1, '(root)'], [2, 5]),
                    toNode(2, ['page.js', 2, 'a'], [3, 4]),
                    toNode(3, ['', -1, 'parse']),
                    toNode(4, ['page.js', 5, 'b']),
                    toNode(5, ['', -1, '(idle)'])
                ],
                startTime: 1_000_000,
                endTime: 1_006_000,
                // At 1001 to 1006 ms of the profile's clock.
                samples: [2, 3, 4, 5, 3],
                timeDeltas: [1_000, 1_000, 1_000, 1_000, 2_000]
            },
            // Its clock is 1000 ms ahead, so the tasks are 1000.5 to 1003.5 and 1005.5 to 1005.7.
            tasks: [
                { dueAtMs: 0, startedAtMs: 0, tookMs: 3, machineStartedAtMs: 0.5 },
                { dueAtMs: 0, startedAtMs: 0, tookMs: 0.2, machineStartedAtMs: 5.5 }
            ],
            modules: toBundleModules(BUNDLE),
            pageFilename: 'page.js',
            profileAheadMs: 1_000
        });

        expect([...samples]).toEqual([['packages/a.ts a', 2], ['node_modules/x/b.js b', 1]]);
    });
});
