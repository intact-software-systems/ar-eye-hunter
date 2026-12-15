import { test } from '@playwright/test';
import { existsSync } from 'node:fs';

import { computeEnduranceFleet } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';

import { runEndurance } from '../../../scripts/hosted-rallar/mixed-rtc/endurance/run-endurance.ts';
import { LocalMembershipSchedule } from './distributed-recipes/local-membership-schedule.ts';
import { LocalMixedRtcBrowsers } from './distributed-recipes/run-local-mixed-rtc.ts';

test.skip(
    () =>
        test.info().project.metadata.localMixedRtc !== true ||
        process.env.RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_ENDURANCE !== '1',
    'Requires the isolated local mixed RTC stack and explicit endurance opt-in.'
);
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.describe.configure({ retries: 0 });

test('local mixed RTC endurance observes until the operator stops the run', async ({ browser, request }) => {
    const {
        RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_GITHUB: github,
        RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_CLOUDFLARE: cloudflare,
        RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_OUTPUT: output,
        RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_ACTIVATION: activation = 'passive',
        RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_STAGGER: stagger,
        RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_DURATION_MS: duration
    } = process.env;
    if (activation !== 'active' && activation !== 'passive') {
        throw new Error('Expected active or passive endurance activation.');
    }
    const fleet = github && cloudflare && computeEnduranceFleet(github, cloudflare);
    if (!fleet || !output || existsSync(output) || existsSync(output + '.stop')) {
        throw new Error('Provide a supported local roster and fresh endurance output and stop paths.');
    }
    if (duration !== undefined && (!/^[1-9]\d*$/.test(duration) || Number(duration) > 2_147_483_647)) {
        throw new Error('Expected a positive operator budget in milliseconds within the system timer range.');
    }

    test.setTimeout(0);
    const runId = 'local-' + crypto.randomUUID();
    const schedule = stagger === '1' ? new LocalMembershipSchedule('staggered', runId, fleet.total) : undefined;
    const browsers = new LocalMixedRtcBrowsers(undefined, schedule);
    const operator = new AbortController();
    const watch = setInterval(() => {
        if (existsSync(output + '.stop')) {
            operator.abort();
        }
    }, 250);
    let phase = 'bootstrap';
    try {
        const agents = await browsers.startEndurance({ browser, request }, {
            runId,
            roster: fleet.roster,
            activation,
            signal: operator.signal
        });
        phase = 'observation';
        const signal = duration === undefined
            ? operator.signal
            : AbortSignal.any([operator.signal, AbortSignal.timeout(Number(duration))]);
        await runEndurance({ runId, agents, signal, output, activation });
    }
    catch (error) {
        // Setup failures can include agent tickets. Do not forward raw controller errors.
        if (error !== operator.signal.reason || !operator.signal.aborted) {
            throw new Error('Local mixed RTC endurance failed during ' + phase);
        }
    }
    finally {
        clearInterval(watch);
        if (schedule) {
            console.log(JSON.stringify({ joins: schedule.computeTiming() }));
        }
        await browsers.close();
    }
});
