import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import type { AlmSevereConditionName } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';

import { toClosedLinkPlan } from '../closed-link/run-closed-link.ts';
import type { EdgeTrialArm } from '../edge-trial-contract.ts';
import { bundleEdgeTrialPage } from './bundle-edge-trial-page.ts';
import { computeEdgeTrialFigures } from './compute-edge-trial-figures.ts';
import { resolveEdgeTrialArm } from './resolve-edge-trial-arm.ts';
import { runEdgeTrial } from './run-edge-trial.ts';
import { EDGE_TRIAL_REPAIR_OPTIONS, toEdgeTrialRepair, toOptionalMs } from './to-edge-trial-repair.ts';
import { writeWholeFile } from './write-whole-file.ts';

const { values } = parseArgs({
    options: {
        arms: { type: 'string', default: 'today,ends-only,ends-and-cache' },
        rounds: { type: 'string', default: '1' },
        'first-round': { type: 'string', default: '0' },
        pages: { type: 'string', default: '7' },
        seconds: { type: 'string', default: '60' },
        drain: { type: 'string', default: '11' },
        churn: { type: 'string', default: '6500' },
        'ack-delay': { type: 'string', default: '250' },
        /** Today's schedule for an at-least-once RTC send: resent at 2, 4 and 6 s, given up at 8 s. */
        'ack-timeout': { type: 'string', default: '2000' },
        resends: { type: 'string', default: '3' },
        ...EDGE_TRIAL_REPAIR_OPTIONS,
        'narrow-ends-after': { type: 'string', default: 'off' },
        'gap-wait': { type: 'string', default: '300' },
        /** A condition of the severe-environment profile. */
        condition: { type: 'string', default: 'good' },
        'pair-stay': { type: 'string', default: '9000' },
        'confirmation-ttl': { type: 'string', default: '5000' },
        loss: { type: 'string', default: '0' },
        forget: { type: 'string', default: '0' },
        degree: { type: 'string', default: '5' },
        mesh: { type: 'string', default: '16' },
        interval: { type: 'string', default: '1000' },
        payload: { type: 'string', default: '200' },
        /** How many messages a page sends in one task, each interval. */
        burst: { type: 'string', default: '1' },
        /** Half of the leavers close their tab and half crash; otherwise the browser context closes. */
        'tab-and-crash': { type: 'boolean', default: false },
        /** Notes the rows that the server's database inserts, changes and deletes. */
        'count-rows': { type: 'boolean', default: false },
        /** What a copy waits, in ms, before it asks a full channel again; left out, the product's own wait. */
        'full-channel-retry': { type: 'string' },
        /** From how many unsent bytes on a channel counts as full; left out, the product's own limit. */
        'channel-limit': { type: 'string' },
        /** Notes the layouts, links and frames of each page. */
        observe: { type: 'boolean', default: false },
        /** `closed` or `silent`: the fault that one link of the layout gets; left out, no link is closed. */
        fault: { type: 'string' },
        'close-choice': { type: 'string', default: 'dead-end' },
        'close-after': { type: 'string', default: '15' },
        'close-for': { type: 'string', default: '60' },
        probe: { type: 'string', default: '100' },
        out: { type: 'string', default: 'tmp/edge-reliable-rtc' },
        profile: { type: 'boolean', default: false },
        /** How many times slower the page most others rely on runs during its stretch; 1 slows none. */
        slow: { type: 'string', default: '1' },
        'slow-from': { type: 'string', default: '15' },
        'slow-seconds': { type: 'string', default: '30' },
        chromium: { type: 'string' },
        port: { type: 'string', default: '18091' }
    }
});

const closedLink = values.fault === undefined ? undefined : toClosedLinkPlan({
    fault: values.fault,
    choice: values['close-choice'],
    closeAfterSeconds: values['close-after'],
    closeForSeconds: values['close-for'],
    probeIntervalMs: values.probe
});
await mkdir(values.out, { recursive: true });
const arms = values.arms.split(',').map((name) => resolveEdgeTrialArm('--arms', name));
const narrowEndsAfterMs = toOptionalMs(values['narrow-ends-after']);
const scriptByArm = new Map<EdgeTrialArm, string>();
for (const arm of arms) {
    const script = await bundleEdgeTrialPage({ arm, narrowEndsAfterMs });
    scriptByArm.set(arm, script);
    if (values.profile) {
        // The profiles name functions by their line in this file.
        await writeFile(join(values.out, `page-${arm}.js`), script);
    }
}
const firstRound = Number(values['first-round']);
for (let round = firstRound; round < firstRound + Number(values.rounds); round += 1) {
    // The order turns from round to round, so no arm always runs first.
    const order = arms.map((_, index) => arms[(index + round) % arms.length]!);
    for (const arm of order) {
        const name = `${values.condition}-${values.pages}p-${values.interval}ms-${round}-${arm}`;
        const run = await runEdgeTrial({
            arm,
            condition: values.condition as AlmSevereConditionName,
            seed: 1_000 + round,
            pageCount: Number(values.pages),
            durationMs: Number(values.seconds) * 1_000,
            drainMs: Number(values.drain) * 1_000,
            pairStayMs: Number(values['pair-stay']),
            churnEveryMs: Number(values.churn),
            sendIntervalMs: Number(values.interval),
            payloadBytes: Number(values.payload),
            messagesAtOnce: Number(values.burst),
            ackDelayMs: Number(values['ack-delay']),
            confirmationTtlMs: Number(values['confirmation-ttl']),
            ackTimeoutMs: Number(values['ack-timeout']),
            maxResends: Number(values.resends),
            repair: toEdgeTrialRepair(values),
            narrowEndsAfterMs,
            gapWaitMs: Number(values['gap-wait']),
            lossShare: Number(values.loss),
            cacheForgetShare: Number(values.forget),
            degreeLimit: Number(values.degree),
            meshMinSize: Number(values.mesh),
            leavesAs: values['tab-and-crash'] ? 'tab-and-crash' : 'closed-context',
            rowsPath: values['count-rows'] ? join(values.out, `${name}.rows.jsonl`) : undefined,
            closedLink,
            observesLinks: values.observe,
            fullChannelRetryMs: values['full-channel-retry'] === undefined
                ? undefined
                : Number(values['full-channel-retry']),
            channelLimitBytes: values['channel-limit'] === undefined ? undefined : Number(values['channel-limit']),
            port: Number(values.port),
            apiLogPath: join(values.out, `${name}.api.log`),
            profilePathPrefix: values.profile ? join(values.out, name) : undefined,
            chromiumPath: values.chromium,
            slowStretch: Number(values.slow) === 1 ? undefined : {
                timesSlower: Number(values.slow),
                fromMs: Number(values['slow-from']) * 1_000,
                forMs: Number(values['slow-seconds']) * 1_000
            }
        }, scriptByArm.get(arm)!);
        await writeWholeFile(join(values.out, `${name}.json`), JSON.stringify(run));
        // Not printed, since nobody looks at the marks of a trial before its last round.
        await writeFile(join(values.out, `${name}.figures.json`), JSON.stringify(computeEdgeTrialFigures(run)));
        console.log(name);
    }
}
