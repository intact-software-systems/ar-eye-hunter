import { mkdir, writeFile } from 'node:fs/promises';
import { Session } from 'node:inspector/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import type { RoomBenchInput } from '../room-bench/run-room-bench.ts';
import { bundleSimulatedPage, SIMULATED_PAGE_FILENAME } from '../room-bench/simulated-page.ts';
import { computeRelayLoadFigures } from './compute-relay-load-figures.ts';
import { computeRelayWorkSamples, toBundleModules } from './compute-relay-work-shares.ts';
import { runRelayLoad } from './run-relay-load.ts';

/** One run in this process: how one relay page keeps up with `--rate` messages a second in a room of `--pages`. */
const { values } = parseArgs({
    options: {
        round: { type: 'string', default: '0' },
        pages: { type: 'string', default: '30' },
        senders: { type: 'string', default: '5' },
        rate: { type: 'string', default: '10' },
        seconds: { type: 'string', default: '20' },
        drain: { type: 'string', default: '35' },
        /** Says where the page's work goes; the profile itself slows it, so such a run gives no rate. */
        profile: { type: 'boolean', default: false },
        out: { type: 'string', default: 'tmp/edge/relay-load' }
    }
});
const SAMPLE_EVERY_US = 250;
const PROFILE_ROWS = 400;

await mkdir(values.out, { recursive: true });
const room: RoomBenchInput = {
    arm: 'today-fallback',
    condition: 'good',
    seed: 1_000 + Number(values.round),
    pageCount: Number(values.pages),
    durationMs: Number(values.seconds) * 1_000,
    drainMs: Number(values.drain) * 1_000,
    pairStayMs: 9_000,
    churnEveryMs: 0,
    sendIntervalMs: 1_000,
    payloadBytes: 200,
    ackDelayMs: 50,
    confirmationTtlMs: 30_000,
    ackTimeoutMs: 2_000,
    maxResends: 3,
    gapWaitMs: 300,
    degreeLimit: 5,
    meshMinSize: 16,
    senders: 'every-page',
    closedLink: undefined,
    observesLinks: false,
    recordsConfirmations: false,
    peerTimes: { descriptionMs: 2, handshakeMs: 255, remoteCloseMs: 3 },
    tabCloseMs: 68,
    serverStatementMs: 0.87,
    bundleDirectory: join(values.out, `server-${process.pid}`)
};
const session = new Session();
let profile: Awaited<ReturnType<typeof stopProfile>> | undefined;
const { record, relayName, neighbourCount } = await runRelayLoad(
    { room, senderCount: Number(values.senders), messagesPerSecond: Number(values.rate) },
    {
        start: async () => {
            if (values.profile) {
                session.connect();
                await session.post('Profiler.enable');
                await session.post('Profiler.setSamplingInterval', { interval: SAMPLE_EVERY_US });
                await session.post('Profiler.start');
            }
        },
        stop: async () => {
            profile = values.profile ? await stopProfile() : undefined;
        }
    }
);
const name = `${values.pages}p-${values.senders}s-${values.rate}ps-${values.round}${values.profile ? '-profile' : ''}`;
console.log(name, JSON.stringify({ relayName, neighbourCount, ...computeRelayLoadFigures(record) }));
if (profile !== undefined) {
    const samples = computeRelayWorkSamples({
        profile,
        tasks: record.tasks,
        modules: toBundleModules(await bundleSimulatedPage()),
        pageFilename: SIMULATED_PAGE_FILENAME,
        profileAheadMs: Number(process.hrtime.bigint()) / 1e6 - performance.now()
    });
    const rows = [...samples].sort(([, left], [, right]) => right - left).slice(0, PROFILE_ROWS);
    await writeFile(join(values.out, `${name}.json`), JSON.stringify(rows));
}
process.exit(0);

async function stopProfile() {
    return (await session.post('Profiler.stop')).profile;
}
