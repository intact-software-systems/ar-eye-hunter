import { expect, it } from 'vitest';

import { readRtcResultCoverage } from '../../../tests/playwright/rallar-black-box/read-rtc-evidence.ts';

it('requires a recorded result for every issued command even if duplicate or overflow rows fill the gap', async () => {
    const results = [
        '{"agentId":"A","commandId":"stage-a","fullResult":{"ok":true}}',
        '{"agentId":"A","commandId":"start-a","fullResult":{"ok":false}}'
    ];
    const expected = [{ agentId: 'A', commandId: 'stage-a' }, { agentId: 'A', commandId: 'start-a' }];
    expect(await readRtcResultCoverage(results, expected)).toEqual({ missing: 0, overflow: false });
    expect(await readRtcResultCoverage([results[0], results[0]], expected)).toEqual({ missing: 1, overflow: false });
    expect(await readRtcResultCoverage([...results, '{"kind":"control-artifact-overflow"}'], expected))
        .toEqual({ missing: 0, overflow: true });
});
