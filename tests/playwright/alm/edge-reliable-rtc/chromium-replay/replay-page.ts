import type { EdgeTrialPageInput } from '../edge-trial-contract.ts';
import { toPathWithinPage } from '../room-bench/to-call-path.ts';
import { evaluateTrialPage } from '../run/evaluate-trial-page.ts';
import { bundleReplayScripts } from './bundle-replay-scripts.ts';
import { computeNeighbourLinks } from './compute-neighbour-links.ts';
import { computeServerRooms } from './compute-server-rooms.ts';
import {
    computeNeededLinks,
    computeRecordedWindow,
    readPageRecording,
    toNotesOf,
    type PageRecording,
    type RecordedWindow
} from './page-recording.ts';
import type { PageCostReading, PageReplay } from './page-replay.ts';
import { RecordedApi } from './recorded-api.ts';
import { ReplayBrowser, type PageCostReader } from './replay-browser.ts';
import { ReplayClock } from './replay-clock.ts';
import {
    evaluateMeasuredPage,
    evaluateNeighbours,
    MEASURED_PAGE_GIVEN_GLOBAL,
    type MeasuredPageGiven,
    type RecordedCall
} from './replay-pages-contract.ts';
import { ReplayServer } from './replay-server.ts';

/** From both pages being ready to the measured one's opening. */
const LEAD_MS = 1_000;
const COST_EVERY_MS = 10_000;

export interface PageReplayInput {
    /** The folder of the bench run, and the page in it. */
    readonly folder: string;
    readonly name: string;
    /** How long after the last message the page may go on confirming. */
    readonly drainMs: number;
    /** After the page's opening; `Infinity` replays all of the recording. */
    readonly stopMs: number;
    /** Way EB alone: the page counts what its joining holds as unsent, whatever the recorded page did. */
    readonly joiningCountsHeld: boolean;
    /** Undefined: the browser that Playwright installed. */
    readonly chromiumPath: string | undefined;
}

/** One recorded page of the bench, for real in Chromium: the code of this checkout with real links, signatures and sockets. */
export async function replayPage(input: PageReplayInput): Promise<PageReplay> {
    const recording = await readPageRecording(input.folder, input.name);
    const scripts = await bundleReplayScripts();
    const clock = new ReplayClock();
    const { rooms, check: roomCheck } = computeServerRooms(recording);
    const api = new RecordedApi(recording, rooms, clock);
    const browser = await ReplayBrowser.launch(input.chromiumPath);
    const server = new ReplayServer({
        recording,
        api,
        clock,
        scripts,
        shakeHands: async (step, handshake) => await evaluateNeighbours(browser.neighboursPage, step, handshake)
    });
    try {
        await server.listen();
        const costReader = await openPages({ recording, browser, server, clock, shim: scripts.measuredPageShim });
        const window = computeRecordedWindow(recording, input.stopMs);
        await startPages(browser, clock, toServedCalls(recording, server, input.joiningCountsHeld));
        const costs = await followWindow({ recording, window, browser, clock, costReader, stopMs: input.stopMs });
        await clock.waitUntil(Math.min(window.endMs, window.lastMs + input.drainMs));
        return {
            folder: input.folder,
            name: input.name,
            ...window,
            epochMs: recording.epochMs,
            costs,
            roomCheck,
            ...await readPages(browser),
            socketFrames: { ...server.socketCounts },
            odd: [...server.failedHandshakes, ...api.unrecorded],
            asked: api.asked,
            unasked: api.readUnasked()
        };
    }
    finally {
        await browser.close();
        server.close();
    }
}

async function openPages({ recording, browser, server, clock, shim }: {
    readonly recording: PageRecording;
    readonly browser: ReplayBrowser;
    readonly server: ReplayServer;
    readonly clock: ReplayClock;
    readonly shim: string;
}): Promise<PageCostReader> {
    const { measuredPage, neighboursPage } = browser;
    // In one script: two would have no set order.
    const given = `globalThis.${MEASURED_PAGE_GIVEN_GLOBAL} = ${JSON.stringify(toMeasuredPageGiven(recording))};`;
    await measuredPage.addInitScript(`${given}\n${shim}`);
    await measuredPage.goto(`${server.getOrigin()}/`);
    const costReader = await browser.createCostReader(() => clock.nowMs());
    await neighboursPage.goto(`${server.getOrigin()}/neighbours`);
    await evaluateNeighbours(neighboursPage, 'load', computeNeighbourLinks(recording));
    return costReader;
}

function toMeasuredPageGiven(recording: PageRecording): MeasuredPageGiven {
    const idsByPath = Map.groupBy(toNotesOf(recording, 'id'), ({ path }) => toPathWithinPage(path));
    const { privateKey, publicKey } = toNotesOf(recording, 'key').find(({ algorithm }) => algorithm.name === 'ECDSA')!;
    return {
        epochMs: recording.epochMs,
        idsByPath: Object.fromEntries([...idsByPath].map(([path, notes]) => [path, notes.map(({ id }) => id)])),
        signingKey: { privateKey, publicKey }
    };
}

function toServedCalls(
    recording: PageRecording,
    server: ReplayServer,
    joiningCountsHeld: boolean
): readonly RecordedCall[] {
    const calls = JSON.parse(
        server.toServedText(JSON.stringify(toNotesOf(recording, 'call')))
    ) as readonly RecordedCall[];
    return calls.map((call) => {
        if (call.name !== 'enter' || !joiningCountsHeld) {
            return call;
        }
        const enter = call.input[0] as EdgeTrialPageInput;
        return { ...call, input: [{ ...enter, repair: { ...enter.repair, joiningCountsHeld } }] };
    });
}

async function startPages(
    { measuredPage, neighboursPage }: ReplayBrowser,
    clock: ReplayClock,
    calls: readonly RecordedCall[]
): Promise<void> {
    const startedAtMs = Date.now() + LEAD_MS;
    clock.start(startedAtMs);
    await evaluateNeighbours(neighboursPage, 'start', startedAtMs);
    await evaluateMeasuredPage(measuredPage, 'start', calls, startedAtMs);
}

/** Reads the page's cost from just before the first message to just after the last. */
async function followWindow({ recording, window, browser, clock, costReader, stopMs }: {
    readonly recording: PageRecording;
    readonly window: RecordedWindow;
    readonly browser: ReplayBrowser;
    readonly clock: ReplayClock;
    readonly costReader: PageCostReader;
    readonly stopMs: number;
}): Promise<readonly PageCostReading[]> {
    const { firstMs, lastMs } = window;
    const costs: PageCostReading[] = [];
    await clock.waitUntil(firstMs - 500);
    const opened = new Set(await evaluateNeighbours(browser.neighboursPage, 'readOpenedLinks'));
    const missing = computeNeededLinks(recording, window).difference(opened);
    if (missing.size > 0) {
        throw new Error(
            `The replay is none: links that the recorded page had did not open: ${[...missing].join(', ')}`
        );
    }
    costs.push(await costReader.read());
    for (let atMs = firstMs - 500 + COST_EVERY_MS; atMs < lastMs; atMs += COST_EVERY_MS) {
        await clock.waitUntil(atMs);
        costs.push(await costReader.read());
    }
    await clock.waitUntil(Math.min(lastMs + 1_000, stopMs));
    costs.push(await costReader.read());
    return costs;
}

async function readPages(
    browser: ReplayBrowser
): Promise<Pick<PageReplay, 'chromium' | 'record' | 'seen' | 'peer' | 'got' | 'errors' | 'consoleLines'>> {
    const [record, seen, { notes, got }] = await Promise.all([
        evaluateTrialPage(browser.measuredPage, 'readRecord'),
        evaluateMeasuredPage(browser.measuredPage, 'readCounts'),
        evaluateNeighbours(browser.neighboursPage, 'read')
    ]);
    const { errors, consoleLines } = browser;
    return { chromium: browser.getVersion(), record, seen, peer: notes, got, errors, consoleLines };
}
