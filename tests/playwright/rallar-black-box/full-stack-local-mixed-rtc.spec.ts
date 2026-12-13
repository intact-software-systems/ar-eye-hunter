import { expect, test } from '@playwright/test';

import { computeIceSummary } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-ice-summary.ts';
import { computeMixedRtcReceipts } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';
import { mixedRtcRoster } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';

import { runLocalMixedRtc } from './distributed-recipes/run-local-mixed-rtc.ts';

test.skip(() => test.info().project.metadata.localMixedRtc !== true, 'Requires the validated local mixed RTC stack.');
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('local mixed RTC pair delivers both controls and measures a selected ICE route', async ({ browser, request }) => {
    const { runId, rows, samples } = await runLocalMixedRtc({ browser, request }, mixedRtcRoster);
    const { githubToCloudflare, cloudflareToGithub, passed, observations } = computeMixedRtcReceipts(
        runId,
        rows,
        samples
    );
    const routes = computeIceSummary(observations);
    console.log(JSON.stringify({ githubToCloudflare, cloudflareToGithub, passed, routes }));

    expect(passed, 'Both correlated receipts and both successful recipes are required').toBe(true);
    expect(routes.some((route) => route.route !== 'unknown' && route.measured > 0), 'Measured ICE path').toBe(true);
});
