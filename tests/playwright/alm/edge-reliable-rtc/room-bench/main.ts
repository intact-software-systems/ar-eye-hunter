import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import type { AlmSevereConditionName } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';
import { toClosedLinkPlan } from '../closed-link/run-closed-link.ts';
import { computeEdgeTrialFigures } from '../run/compute-edge-trial-figures.ts';
import { resolveEdgeTrialArm } from '../run/resolve-edge-trial-arm.ts';
import { EDGE_TRIAL_REPAIR_OPTIONS, toEdgeTrialRepair } from '../run/to-edge-trial-repair.ts';
import { runRoomBench } from './run-room-bench.ts';

/** One run in this process. The options and their defaults are those of the browser runs, `../run/main.ts`. */
const { values } = parseArgs({
    options: {
        arm: { type: 'string', default: 'today-fallback' },
        /** As the browser runs number them: the seed is a thousand more. */
        round: { type: 'string', default: '0' },
        pages: { type: 'string', default: '7' },
        seconds: { type: 'string', default: '90' },
        drain: { type: 'string', default: '32' },
        churn: { type: 'string', default: '6500' },
        'ack-delay': { type: 'string', default: '50' },
        'ack-timeout': { type: 'string', default: '2000' },
        resends: { type: 'string', default: '3' },
        ...EDGE_TRIAL_REPAIR_OPTIONS,
        'gap-wait': { type: 'string', default: '300' },
        condition: { type: 'string', default: 'good' },
        'pair-stay': { type: 'string', default: '9000' },
        'confirmation-ttl': { type: 'string', default: '30000' },
        degree: { type: 'string', default: '5' },
        mesh: { type: 'string', default: '16' },
        interval: { type: 'string', default: '1000' },
        senders: { type: 'string', default: 'every-page' },
        /** Notes the layouts, links and frames of each page. */
        observe: { type: 'boolean', default: false },
        /** The pages to record, as `p5,p6`: each gets a file beside the run's, for `../chromium-replay/`. */
        record: { type: 'string' },
        /** `closed` or `silent`: the fault that one link of the layout gets; left out, no link is closed. */
        fault: { type: 'string' },
        'close-choice': { type: 'string', default: 'dead-end' },
        'close-after': { type: 'string', default: '15' },
        'close-for': { type: 'string', default: '60' },
        probe: { type: 'string', default: '100' },
        /** What a browser and its server need beside the network, as measured; the handshake is set to come near a measured time. */
        'description-ms': { type: 'string', default: '2' },
        'handshake-ms': { type: 'string', default: '255' },
        'remote-close-ms': { type: 'string', default: '3' },
        'tab-close-ms': { type: 'string', default: '68' },
        'server-statement-ms': { type: 'string', default: '0.87' },
        out: { type: 'string', default: 'tmp/edge/bench' }
    }
});

const { senders } = values;
if (senders !== 'every-page' && senders !== 'first-page') {
    throw new Error(`--senders is every-page or first-page, and not ${senders}`);
}
const arm = resolveEdgeTrialArm('--arm', values.arm);
await mkdir(values.out, { recursive: true });
const recordedNames = values.record?.split(',') ?? [];
const { run, cost, serverLog } = await runRoomBench({
    arm,
    closedLink: values.fault === undefined ? undefined : toClosedLinkPlan({
        fault: values.fault,
        choice: values['close-choice'],
        closeAfterSeconds: values['close-after'],
        closeForSeconds: values['close-for'],
        probeIntervalMs: values.probe
    }),
    observesLinks: values.observe,
    condition: values.condition as AlmSevereConditionName,
    seed: 1_000 + Number(values.round),
    pageCount: Number(values.pages),
    durationMs: Number(values.seconds) * 1_000,
    drainMs: Number(values.drain) * 1_000,
    pairStayMs: Number(values['pair-stay']),
    churnEveryMs: Number(values.churn),
    sendIntervalMs: Number(values.interval),
    payloadBytes: 200,
    ackDelayMs: Number(values['ack-delay']),
    confirmationTtlMs: Number(values['confirmation-ttl']),
    ackTimeoutMs: Number(values['ack-timeout']),
    maxResends: Number(values.resends),
    repair: toEdgeTrialRepair(values),
    gapWaitMs: Number(values['gap-wait']),
    degreeLimit: Number(values.degree),
    meshMinSize: Number(values.mesh),
    senders,
    peerTimes: {
        descriptionMs: Number(values['description-ms']),
        handshakeMs: Number(values['handshake-ms']),
        remoteCloseMs: Number(values['remote-close-ms'])
    },
    tabCloseMs: Number(values['tab-close-ms']),
    serverStatementMs: Number(values['server-statement-ms']),
    bundleDirectory: join(values.out, `server-${process.pid}`),
    recording: recordedNames.length === 0 ? undefined : { pageNames: recordedNames, folder: values.out }
});
const cell = `${values.condition}-${values.pages}p-${values.interval}ms-${values.round}-${arm}`;
const name = [
    cell,
    ...(senders === 'first-page' ? ['one-sender'] : []),
    ...(values.fault === undefined ? [] : [values.fault])
]
    .join('-');
await writeFile(join(values.out, `${name}.json`), JSON.stringify(run));
// Line by line: of a room of 200 the log is longer than one string can be.
await writeFile(join(values.out, `${name}.api.log`), serverLog.map((line) => `${line}\n`));
console.log(name, JSON.stringify(computeEdgeTrialFigures(run)), JSON.stringify(cost));
const neverOpened = recordedNames.filter((page) => !run.participants.some(({ name }) => name === page));
if (neverOpened.length > 0) {
    console.error(`Never opened, so not recorded: ${neverOpened.join(', ')}`);
}
// The server's workers would run on for ever.
process.exit(neverOpened.length > 0 ? 1 : 0);
