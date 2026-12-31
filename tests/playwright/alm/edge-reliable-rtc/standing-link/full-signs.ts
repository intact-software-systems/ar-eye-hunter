import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import {
    computeAlmSevereImpairmentTimeline
} from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/compute-alm-severe-impairment-timeline.ts';
import {
    createAlmSevereConditions,
    type AlmSevereConditionName
} from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';
import { getAlmSevereEntryLimitOfBuild } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/get-alm-severe-entry-limit-of-build.ts';
import { computeSignFigures } from './compute-sign-figures.ts';
import { openLaneRelay } from './link-network.ts';
import { connect } from './link-pages.ts';

/** What a sender goes by when it calls its channel full. */
type FullSign = 'told-16' | 'told-64' | 'told-256' | 'confirmed-16' | 'confirmed-64' | 'transport-64';

interface SignLoad {
    readonly sign: FullSign;
    readonly messageBytes: number;
    readonly durationMs: number;
}

const { values } = parseArgs({
    options: {
        networks: { type: 'string', default: 'good,poor,narrow' },
        signs: { type: 'string', default: 'told-64,told-256,confirmed-64,transport-64' },
        seed: { type: 'string', default: '11' },
        seconds: { type: 'string', default: '60' },
        out: { type: 'string', default: 'tmp/full-signs' },
        chromium: { type: 'string', default: '/opt/pw-browsers/chromium' }
    }
});
const durationMs = Number(values.seconds) * 1_000;
await mkdir(values.out, { recursive: true });
// Four at a time: the ways of one network share the machine alike.
for (const network of values.networks.split(',')) {
    await Promise.all(
        values.signs.split(',').map((sign) => runSign(network as AlmSevereConditionName, sign as FullSign))
    );
}

async function runSign(condition: AlmSevereConditionName, sign: FullSign): Promise<void> {
    const network = await openLaneRelay();
    const args = ['--disable-features=WebRtcHideLocalIpsWithMdns'];
    const browsers = await Promise.all([0, 1].map(() => chromium.launch({ executablePath: values.chromium, args })));
    const [sender, receiver] = await Promise.all(browsers.map((browser) => browser.newPage()));
    await Promise.all([sender!, receiver!].map((page) => page.evaluate('globalThis.__name = (value) => value;')));
    await connect(sender!, receiver!, network);
    await receiver!.waitForFunction(() => Reflect.has(globalThis, 'linkChannel'));
    await receiver!.evaluate(confirmReceivedBytes);
    const timeline = computeAlmSevereImpairmentTimeline({
        condition: createAlmSevereConditions(getAlmSevereEntryLimitOfBuild()).find(({ name }) => name === condition)!,
        runSeed: Number(values.seed),
        badPhaseMs: durationMs
    });
    const changes = timeline.filter(({ kind }) => kind !== 'restore').map((change) =>
        setTimeout(() => network.apply(change), change.offsetMs)
    );
    const messageBytes = condition === 'narrow' ? 5_000 : 1_400;
    const load: SignLoad = { sign, messageBytes, durationMs };
    const sent = await sender!.evaluate(offerMessages, load);
    changes.forEach(clearTimeout);
    // What is still on its way may arrive; a command counts until 3 s after its making.
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    const { received } = await receiver!.evaluate(() => Reflect.get(globalThis, 'signRecord'));
    await Promise.all(browsers.map((browser) => browser.close()));
    await network.close();
    const run = { condition, sign, seed: Number(values.seed), messageBytes, sent, received };
    await writeFile(join(values.out, `${condition}-${sign}-${run.seed}.json`), JSON.stringify(run));
    console.log(JSON.stringify({ condition, sign, seed: run.seed, ...computeSignFigures(sent, received) }));
}

/** Notes each message that comes out, and tells the sender every 100 ms how many bytes have. */
function confirmReceivedBytes(): void {
    const received: { readonly name: string; readonly atMs: number; }[] = [];
    Reflect.set(globalThis, 'signRecord', { received });
    const channel: RTCDataChannel = Reflect.get(globalThis, 'linkChannel');
    let bytes = 0;
    channel.addEventListener('message', ({ data }) => {
        bytes += data.length;
        received.push({ name: String(data).split(' ')[0]!, atMs: Date.now() });
    });
    setInterval(() => channel.readyState === 'open' && channel.send(String(bytes)), 100);
}

/** Offers what a player's page does, and asks its sign before each hand-over to the channel. */
async function offerMessages({ sign, messageBytes, durationMs }: SignLoad) {
    const connection: RTCPeerConnection = Reflect.get(globalThis, 'linkConnection');
    const channel: RTCDataChannel = Reflect.get(globalThis, 'linkChannel');
    channel.bufferedAmountLowThreshold = 16_384;
    const made: { readonly name: string; readonly atMs: number; }[] = [];
    const handedOver: { readonly name: string; readonly atMs: number; }[] = [];
    const looks: { readonly atMs: number; readonly isFull: boolean; readonly toldBytes: number; }[] = [];
    let givenBytes = 0;
    let confirmedBytes = 0;
    let transportBytes = 0;
    let transportBytesAtStart: number | undefined;
    channel.addEventListener('message', ({ data }) => {
        confirmedBytes = Number(data);
    });
    const readTransport = async () => {
        const reports = [...(await connection.getStats()).values()];
        const { bytesSent } = reports.find(({ type }) => type === 'transport') ?? { bytesSent: 0 };
        transportBytesAtStart ??= bytesSent;
        transportBytes = bytesSent - transportBytesAtStart!;
    };
    await readTransport();
    const isFull = (): boolean => {
        switch (sign) {
            case 'told-16':
                return channel.bufferedAmount >= 16_384;
            case 'told-64':
                return channel.bufferedAmount >= 65_536;
            case 'told-256':
                return channel.bufferedAmount >= 262_144;
            case 'confirmed-16':
                return givenBytes - confirmedBytes >= 16_384;
            case 'confirmed-64':
                return givenBytes - confirmedBytes >= 65_536;
            case 'transport-64':
                return givenBytes - transportBytes >= 65_536;
        }
    };
    let live: { readonly name: string; readonly atMs: number; } | undefined;
    const commands: { readonly name: string; readonly atMs: number; }[] = [];
    const handOver = (message: { readonly name: string; }) => {
        channel.send(`${message.name} `.padEnd(messageBytes, '.'));
        givenBytes += messageBytes;
        handedOver.push({ name: message.name, atMs: Date.now() });
    };
    const letLeave = () => {
        while (commands.length > 0 && !isFull()) {
            handOver(commands.shift()!);
        }
        if (live !== undefined && Date.now() - live.atMs >= 1_000) {
            live = undefined;
        }
        if (live !== undefined && !isFull()) {
            handOver(live);
            live = undefined;
        }
    };
    const make = (kind: 'live' | 'command') => {
        const message = { name: `${kind}-${made.length}`, atMs: Date.now() };
        made.push(message);
        if (kind === 'live') {
            live = message;
        }
        else {
            commands.push(message);
        }
        letLeave();
    };
    const timers = [
        setInterval(() => make('live'), 125),
        setInterval(() => make('command'), 1_000),
        setInterval(letLeave, 50),
        setInterval(() => looks.push({ atMs: Date.now(), isFull: isFull(), toldBytes: channel.bufferedAmount }), 100),
        setInterval(() => void readTransport(), 100)
    ];
    await new Promise((resolve) => setTimeout(resolve, durationMs));
    timers.forEach(clearInterval);
    return { made, handedOver, looks };
}
