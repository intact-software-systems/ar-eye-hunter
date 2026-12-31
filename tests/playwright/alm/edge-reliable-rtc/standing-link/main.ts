import { chromium, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import {
    computeAlmSevereImpairmentTimeline
} from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/compute-alm-severe-impairment-timeline.ts';
import {
    createAlmSevereConditions,
    type AlmSevereCondition
} from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';
import { getAlmSevereEntryLimitOfBuild } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/get-alm-severe-entry-limit-of-build.ts';
import { computeLinkTruth, computeStandingSpells } from './compute-standing-spells.ts';
import { openKernelLink } from './kernel-link.ts';
import { openLaneRelay, openPlainRelay, type LinkNetwork } from './link-network.ts';

/** What a run takes from the poor network, and what carries it. */
interface Arm {
    readonly carrier: 'lane-relay' | 'plain-relay' | 'plain-relay-in-order' | 'kernel';
    readonly delay: boolean;
    readonly loss: boolean;
    readonly stalls: boolean;
}

const ARMS: Readonly<Record<string, Arm>> = {
    'lane poor': { carrier: 'lane-relay', delay: true, loss: true, stalls: true },
    'plain poor': { carrier: 'plain-relay', delay: true, loss: true, stalls: true },
    'plain poor, in order': { carrier: 'plain-relay-in-order', delay: true, loss: true, stalls: true },
    'plain, no stalls': { carrier: 'plain-relay', delay: true, loss: true, stalls: false },
    'plain, no loss': { carrier: 'plain-relay', delay: true, loss: false, stalls: true },
    'plain, in order, no stalls': { carrier: 'plain-relay-in-order', delay: true, loss: true, stalls: false },
    'lane, no delay': { carrier: 'lane-relay', delay: false, loss: true, stalls: true },
    'kernel, no delay': { carrier: 'kernel', delay: false, loss: true, stalls: true }
};

const { values } = parseArgs({
    options: {
        arms: { type: 'string', default: Object.keys(ARMS).join('|') },
        /**
         * `full` keeps the channel at 64 KiB by the browser's own number, as the product's limit does; `beyond` offers
         * 28 kB a second and does not look at that number.
         */
        load: { type: 'string', default: 'full' },
        /** The channel's `bufferedAmountLowThreshold` in bytes; the product's `reliable` lane sets 16,384. */
        'low-mark': { type: 'string', default: '16384' },
        seed: { type: 'string', default: '1' },
        seconds: { type: 'string', default: '90' },
        out: { type: 'string', default: 'tmp/standing-link' },
        chromium: { type: 'string', default: '/opt/pw-browsers/chromium' }
    }
});
const BROWSER_ARGS = ['--disable-features=WebRtcHideLocalIpsWithMdns', '--no-sandbox'];
const durationMs = Number(values.seconds) * 1_000;
const poor = createAlmSevereConditions(getAlmSevereEntryLimitOfBuild()).find(({ name }) => name === 'poor')!;
await mkdir(values.out, { recursive: true });
await Promise.all(values.arms.split('|').map((name, lane) => runArm(name, lane)));

async function runArm(name: string, lane: number): Promise<void> {
    const arm = ARMS[name]!;
    const kernel = arm.carrier === 'kernel' ? openKernelLink(lane, values.chromium, values.out) : undefined;
    const network = kernel?.network ?? await openRelay(arm.carrier);
    const paths = kernel?.executablePaths ?? [values.chromium, values.chromium];
    const browsers = await Promise.all(
        paths.map(async (executablePath) => await chromium.launch({ executablePath, args: BROWSER_ARGS }))
    );
    const [sender, receiver] = await Promise.all(browsers.map(async (browser) => await browser.newPage()));
    // The runner that loads this file names functions through a helper that a page does not have.
    await Promise.all([sender!, receiver!].map((page) => page.evaluate('globalThis.__name = (value) => value;')));
    await connect(sender!, receiver!, network);
    const timeline = computeAlmSevereImpairmentTimeline({
        condition: toCondition(arm),
        runSeed: Number(values.seed),
        badPhaseMs: durationMs
    });
    const startedAtMs = Date.now();
    const timersOfChanges = timeline.filter(({ kind }) => kind !== 'restore').map((change) =>
        setTimeout(() => network.apply(change), change.offsetMs)
    );
    await sender!.evaluate(startLoad, { load: values.load, durationMs, lowMarkBytes: Number(values['low-mark']) });
    timersOfChanges.forEach(clearTimeout);
    const sent = await sender!.evaluate(() => Reflect.get(globalThis, 'linkRecord'));
    const arrived = await receiver!.evaluate(() => Reflect.get(globalThis, 'linkRecord'));
    await Promise.all(browsers.map(async (browser) => await browser.close()));
    await network.close();
    const stalls = timeline.flatMap((change, index) =>
        change.kind === 'stall'
            ? [{ startMs: startedAtMs + change.offsetMs, endMs: startedAtMs + timeline[index + 1]!.offsetMs }]
            : []
    );
    const spells = computeStandingSpells(sent.samples);
    const truth = computeLinkTruth(sent.samples, arrived.arrivals);
    const standingMs = spells.reduce((sum, { startMs, endMs }) => sum + endMs - startMs, 0);
    const run = {
        name,
        arm,
        load: values.load,
        lowMarkBytes: Number(values['low-mark']),
        seed: Number(values.seed),
        startedAtMs,
        stalls,
        spells,
        sent,
        arrived
    };
    const file = `${name.replaceAll(/[ ,]+/g, '-')}-${values.load}-${values['low-mark']}-${values.seed}.json`;
    await writeFile(join(values.out, file), JSON.stringify({ ...run, packets: network.packets }));
    console.log(JSON.stringify({
        name,
        load: values.load,
        seed: run.seed,
        standingShare: standingMs / durationMs,
        spells: spells.length,
        ...truth,
        longestMs: Math.max(0, ...spells.map(({ startMs, endMs }) => endMs - startMs)),
        arrivedBytesPerSecond: Math.round(arrived.arrivals.length * 1_400 / (durationMs / 1_000)),
        offered: sent.offered
    }));
}

async function openRelay(carrier: Arm['carrier']): Promise<LinkNetwork> {
    return carrier === 'lane-relay' ? await openLaneRelay() : await openPlainRelay(carrier === 'plain-relay-in-order');
}

function toCondition({ delay, loss, stalls }: Arm): AlmSevereCondition {
    const none = { origin: 'chosen', why: 'left out in this arm' } as const;
    return {
        ...poor,
        ...(!delay && { delayMs: { ...none, value: { shortest: 0, longest: 0 } } }),
        ...(!loss && { lossRatio: { ...none, value: 0 } }),
        ...(!stalls && { stalls: { ...none, value: 'none' } })
    } as AlmSevereCondition;
}

/** One ordered, reliable data channel, as the product's `reliable` lane; the network is unimpaired until it is open. */
async function connect(sender: Page, receiver: Page, network: LinkNetwork): Promise<void> {
    const offer = await sender.evaluate(openConnection, undefined);
    const answer = await receiver.evaluate(openConnection, await network.toOtherPage(0, offer));
    await sender.evaluate(async (sdp) => {
        const connection: RTCPeerConnection = Reflect.get(globalThis, 'linkConnection');
        const channel: RTCDataChannel = Reflect.get(globalThis, 'linkChannel');
        const opened = new Promise((resolve) => channel.addEventListener('open', resolve));
        await connection.setRemoteDescription({ type: 'answer', sdp });
        await opened;
    }, await network.toOtherPage(1, answer));
}

async function openConnection(offer: string | undefined): Promise<string> {
    const connection = new RTCPeerConnection();
    Reflect.set(globalThis, 'linkConnection', connection);
    // Each page has one interface, so one candidate; the end of the gathering is not always told.
    const gathered = new Promise((resolve) => connection.addEventListener('icecandidate', resolve, { once: true }));
    if (offer === undefined) {
        Reflect.set(globalThis, 'linkChannel', connection.createDataChannel('reliable'));
        await connection.setLocalDescription(await connection.createOffer());
    }
    else {
        const arrivals: { readonly number: number; readonly sentAtMs: number; readonly atMs: number; }[] = [];
        Reflect.set(globalThis, 'linkRecord', { arrivals });
        connection.addEventListener('datachannel', ({ channel }) =>
            channel.addEventListener('message', ({ data }) => {
                const [number, sentAtMs] = String(data).split(' ').map(Number);
                arrivals.push({ number: number!, sentAtMs: sentAtMs!, atMs: Date.now() });
            }));
        await connection.setRemoteDescription({ type: 'offer', sdp: offer });
        await connection.setLocalDescription(await connection.createAnswer());
    }
    await gathered;
    return connection.localDescription!.sdp;
}

async function startLoad(
    { load, durationMs, lowMarkBytes }: {
        readonly load: string;
        readonly durationMs: number;
        readonly lowMarkBytes: number;
    }
): Promise<void> {
    const channel: RTCDataChannel = Reflect.get(globalThis, 'linkChannel');
    channel.bufferedAmountLowThreshold = lowMarkBytes;
    const record = {
        samples: [] as { atMs: number; unsentBytes: number; leftBytes: number; }[],
        offered: 0,
        states: [] as string[]
    };
    Reflect.set(globalThis, 'linkRecord', record);
    channel.addEventListener('close', () => record.states.push('closed'));
    const send = () => {
        const text = `${record.offered} ${Date.now()} `;
        channel.send(text.padEnd(1_400, '.'));
        record.offered += 1;
    };
    const offer = () => {
        if (load === 'beyond') {
            send();
            return;
        }
        while (channel.bufferedAmount + 1_400 <= 65_536) {
            send();
        }
    };
    const offering = setInterval(offer, 50);
    const sampling = setInterval(
        () =>
            record.samples.push({
                atMs: Date.now(),
                unsentBytes: channel.bufferedAmount,
                leftBytes: record.offered * 1_400 - channel.bufferedAmount
            }),
        100
    );
    await new Promise((resolve) => setTimeout(resolve, durationMs));
    clearInterval(offering);
    clearInterval(sampling);
}
