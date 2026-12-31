import { chromium } from '@playwright/test';
import { parseArgs } from 'node:util';

import {
    computeAlmSevereImpairmentTimeline
} from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/compute-alm-severe-impairment-timeline.ts';
import {
    createAlmSevereConditions,
    type AlmSevereConditionName
} from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';
import { getAlmSevereEntryLimitOfBuild } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/get-alm-severe-entry-limit-of-build.ts';
import { openLaneRelay } from './link-network.ts';
import { connect } from './link-pages.ts';

interface Burst {
    readonly limitBytes: number;
    readonly frameBytes: number;
    readonly frames: number;
}

/** How long a burst takes to arrive when each frame asks a full channel again every 50 ms, as the product's do. */
const { values } = parseArgs({
    options: {
        networks: { type: 'string', default: 'good,mobile-like' },
        limits: { type: 'string', default: '65536,16384' },
        seed: { type: 'string', default: '21' }
    }
});
/** What a match's start sends at once, 60 kB in small messages; one frame near the largest; and two long bursts. */
const BURSTS = [
    { frameBytes: 1_400, frames: 43 },
    { frameBytes: 60_000, frames: 1 },
    { frameBytes: 60_000, frames: 40 },
    { frameBytes: 1_400, frames: 1_000 }
] as const;
const LONGEST_MS = 90_000;

for (const network of values.networks.split(',') as AlmSevereConditionName[]) {
    for (const limitBytes of values.limits.split(',').map(Number)) {
        for (const burst of BURSTS) {
            const arrivedAfterMs = await runBurst(network, { ...burst, limitBytes });
            console.log(JSON.stringify({ network, seed: Number(values.seed), limitBytes, ...burst, arrivedAfterMs }));
        }
    }
}

/** Undefined when not every frame came in a minute. */
async function runBurst(condition: AlmSevereConditionName, burst: Burst): Promise<number | undefined> {
    const network = await openLaneRelay();
    const args = ['--disable-features=WebRtcHideLocalIpsWithMdns'];
    // A browser each: the page that is not in front has its timers slowed.
    const browsers = await Promise.all(
        [0, 1].map(() => chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args }))
    );
    const [sender, receiver] = await Promise.all(browsers.map((browser) => browser.newPage()));
    await Promise.all([sender!, receiver!].map((page) => page.evaluate('globalThis.__name = (value) => value;')));
    await connect(sender!, receiver!, network);
    await receiver!.waitForFunction(() => Reflect.has(globalThis, 'linkChannel'));
    const [start] = computeAlmSevereImpairmentTimeline({
        condition: createAlmSevereConditions(getAlmSevereEntryLimitOfBuild()).find(({ name }) => name === condition)!,
        runSeed: Number(values.seed),
        badPhaseMs: LONGEST_MS
    });
    if (start !== undefined) {
        network.apply(start);
    }
    const startedAtMs = Date.now();
    await sender!.evaluate(({ limitBytes, frameBytes, frames }: Burst) => {
        const channel: RTCDataChannel = Reflect.get(globalThis, 'linkChannel');
        for (let frame = 0; frame < frames; frame += 1) {
            const offer = () => {
                if (channel.bufferedAmount >= limitBytes) {
                    setTimeout(offer, 50);
                }
                else {
                    channel.send('x'.repeat(frameBytes));
                }
            };
            offer();
        }
    }, burst);
    const arrivals = await receiver!.waitForFunction(
        (frames) => {
            const { arrivals } = Reflect.get(globalThis, 'linkRecord');
            return arrivals.length >= frames && arrivals[frames - 1].atMs;
        },
        burst.frames,
        { timeout: LONGEST_MS }
    ).then((handle) => handle.jsonValue(), () => undefined);
    await Promise.all(browsers.map((browser) => browser.close()));
    await network.close();
    return arrivals === undefined ? undefined : arrivals - startedAtMs;
}
