import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from '@playwright/test';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { cpus } from 'node:os';

import type { AlmSevereConditionName } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    runClosedLink,
    type ClosedLinkPage,
    type ClosedLinkPlan,
    type ClosedLinkRecord
} from '../closed-link/run-closed-link.ts';
import { UdpLinkCut } from '../closed-link/udp-link-cut.ts';
import {
    EDGE_TRIAL_GLOBAL,
    EDGE_TRIAL_PAGE_PORT,
    type EdgeTrialArm,
    type EdgeTrialPageRecord
} from '../edge-trial-contract.ts';
import { resolveEdgeTrialLeaving } from './compute-edge-trial-leaves.ts';
import { startEdgeTrialApiServer, type EdgeTrialApiServer } from './edge-trial-api-server.ts';
import { EdgeTrialNetwork } from './edge-trial-network.ts';
import { evaluateTrialPage } from './evaluate-trial-page.ts';
import { resolveMostReliedPage, type EdgeTrialLinks, type EdgeTrialReliedPage } from './resolve-most-relied-page.ts';
import { runEdgeTrialChurn } from './run-edge-trial-churn.ts';
import type { EdgeTrialNetworkEvidence } from './to-edge-trial-network-evidence.ts';
import { UdpPortBlock } from './udp-port-block.ts';

const PAGE_ORIGIN = `http://localhost:${EDGE_TRIAL_PAGE_PORT}`;
const ROOM_READY_TIMEOUT_MS = 60_000;
const DROP_ORDER: readonly EdgeTrialDropKind[] = ['fading', 'short', 'fading', 'long', 'fading'];
const DROP_MS: Readonly<Record<EdgeTrialDropKind, { readonly beforeSocket: number; readonly socket: number; }>> = {
    fading: { beforeSocket: 9_000, socket: 4_000 },
    short: { beforeSocket: 0, socket: 4_000 },
    long: { beforeSocket: 0, socket: 10_000 }
};
const SERVER_SAMPLE_MS = 1_000;
/** Longer than a room takes to end its sends, leave and be read after the drain, so the network stays bad to the end. */
const CONDITION_MARGIN_MS = 60_000;

export interface EdgeTrialRunInput {
    readonly arm: EdgeTrialArm;
    /** Of the severe-environment profile. */
    readonly condition: AlmSevereConditionName;
    readonly seed: number;
    readonly pageCount: number;
    readonly durationMs: number;
    /**
     * From the last send to the reading of the pages. A receipt gives up after about 8 s, but a message that
     * a fallback arm handed over stays open to its deadline, 30 s; one still open at the reading keeps its state of then.
     * A page that leaves during the run is read as it leaves.
     */
    readonly drainMs: number;
    /** A pair counts only when both ends stayed this long after the send: as long as any arm may still repair it. */
    readonly pairStayMs: number;
    /** 0 keeps the room as it formed. */
    readonly churnEveryMs: number;
    /** `closed-context` closes the leaver's browser context; `tab-and-crash` closes one tab as a user does and crashes the next. */
    readonly leavesAs: 'closed-context' | 'tab-and-crash';
    readonly sendIntervalMs: number;
    readonly payloadBytes: number;
    readonly ackDelayMs: number;
    readonly confirmationTtlMs: number;
    readonly ackTimeoutMs: number;
    readonly maxResends: number;
    readonly gapWaitMs: number;
    readonly lossShare: number;
    readonly cacheForgetShare: number;
    /** The pages reach the API here, through a relay; the API itself listens on the port after it. */
    readonly port: number;
    readonly meshMinSize: number;
    /** Undefined for a run that closes no link. */
    readonly closedLink: ClosedLinkPlan | undefined;
    /** Whether each page notes its layouts, links and frames; a run that closes a link does so anyway. */
    readonly observesLinks: boolean;
    /** The most links the server gives one page; fewer make a deeper tree. Its own default is 5. */
    readonly degreeLimit: number;
    readonly apiLogPath: string;
    /** Where each page that stays to the end leaves a CPU profile of the sending time; undefined for a measured run. */
    readonly profilePathPrefix: string | undefined;
    /** Undefined for the browser Playwright itself installed. */
    readonly chromiumPath: string | undefined;
    readonly writesServerTiming: boolean;
    readonly keepsInOutbox: boolean;
    /** 0 cuts no page off. */
    readonly dropEveryMs: number;
    /** Undefined when every page keeps its speed. */
    readonly slowStretch: EdgeTrialSlowStretch | undefined;
}

/**
 * The page the most others rely on, chosen as the stretch begins, runs this many times slower for a while: the browser
 * holds its thread back. For a room that nobody leaves; one page joins half-way, so that the server has signalling to
 * hand on while the room is at its worst.
 */
export interface EdgeTrialSlowStretch {
    readonly timesSlower: number;
    /** From the first send. */
    readonly fromMs: number;
    readonly forMs: number;
}

export interface EdgeTrialServerCpu {
    readonly cpuMs: number;
    readonly measuredMs: number;
    /** The processor time used since the server started, about once a second to the end of the drain. */
    readonly samples: readonly { readonly atMs: number; readonly cpuMs: number; }[];
}

/**
 * How a page loses its connections: `fading` loses RTC first and the WebSocket 9 s later, as a network that fades until
 * the device changes to another one; `short` and `long` lose both at once. All come back together.
 */
export type EdgeTrialDropKind = 'fading' | 'short' | 'long';

/** A page that lost its WebSocket and its RTC packets, and got both back. */
export interface EdgeTrialDrop {
    readonly name: string;
    readonly kind: EdgeTrialDropKind;
    /** When the WebSocket closed; the RTC packets stopped at `fromMs`. */
    readonly socketFromMs: number;
    readonly fromMs: number;
    readonly untilMs: number;
}

export interface EdgeTrialSlowPage extends EdgeTrialReliedPage {
    /** Of the whole room, just before the stretch and just after it. */
    readonly linksBefore: EdgeTrialLinks;
    readonly linksAfter: EdgeTrialLinks;
    readonly slowedAtMs: number;
    readonly freedAtMs: number;
}

/** A `closed-tab` hears `pagehide`; a page that `crashed` hears nothing. The server finds its socket closed either way. */
export type EdgeTrialLeaving = 'closed-context' | 'closed-tab' | 'crashed';

export interface EdgeTrialParticipant extends EdgeTrialPageRecord {
    readonly name: string;
    readonly joinedAtMs: number;
    /** Undefined when the page stayed to the end. */
    readonly leftAtMs: number | undefined;
    /** Undefined when the page stayed, and in a run recorded before the trial noted it. */
    readonly leftBy: EdgeTrialLeaving | undefined;
    /** Main-thread time of the page while the room was sending. */
    readonly taskMs: number;
    readonly measuredMs: number;
    readonly consoleErrors: readonly string[];
    /** Every host and port the page sent a request or opened a WebSocket to. */
    readonly contactedHosts: readonly string[];
}

export interface EdgeTrialRun {
    readonly input: EdgeTrialRunInput;
    readonly startedAtMs: number;
    readonly stoppedAtMs: number;
    readonly participants: readonly EdgeTrialParticipant[];
    /** Why each page that could not join the running room did not. */
    readonly failedJoins: readonly string[];
    readonly network: EdgeTrialNetworkEvidence;
    /** The share of the machine's CPU in use while the room was sending; near 1, the run measures the machine. */
    readonly hostBusyShare: number;
    /** What the server process used while the room was sending; undefined in a run recorded before the trial read it. */
    readonly server: EdgeTrialServerCpu | undefined;
    /** Undefined when no page was slowed. */
    readonly slowPage: EdgeTrialSlowPage | undefined;
    readonly drops: readonly EdgeTrialDrop[];
    /** Undefined in a run that closed no link. */
    readonly closedLink: ClosedLinkRecord | undefined;
}

interface OpenParticipant {
    readonly name: string;
    readonly sessionId: string;
    readonly page: Page;
    readonly cdp: CDPSession;
    readonly joinedAtMs: number;
    readonly measuredFromMs: number;
    readonly taskMsAtStart: number;
    readonly consoleErrors: readonly string[];
    readonly contactedHosts: ReadonlySet<string>;
}

export async function runEdgeTrial(input: EdgeTrialRunInput, script: string): Promise<EdgeTrialRun> {
    const pageServer = await startPageServer(script);
    try {
        const apiListenPort = input.port + 1;
        const api = await startEdgeTrialApiServer({
            listenPort: apiListenPort,
            advertisedBaseUrl: toAdvertisedBaseUrl(input),
            pageOrigin: PAGE_ORIGIN,
            meshMinSize: input.meshMinSize,
            degreeLimit: input.degreeLimit,
            logPath: input.apiLogPath,
            writesTiming: input.writesServerTiming,
            keepsInOutbox: input.keepsInOutbox
        });
        try {
            const { port: advertisedPort, condition, seed } = input;
            const network = await EdgeTrialNetwork.open({ advertisedPort, apiListenPort, condition, seed });
            try {
                return await runInBrowser(input, network, api);
            }
            finally {
                await network.close();
            }
        }
        finally {
            await api.stop();
        }
    }
    finally {
        pageServer.close();
        pageServer.closeAllConnections();
    }
}

function toAdvertisedBaseUrl({ port }: EdgeTrialRunInput): string {
    return `http://localhost:${port}`;
}

async function runInBrowser(
    input: EdgeTrialRunInput,
    network: EdgeTrialNetwork,
    api: EdgeTrialApiServer
): Promise<EdgeTrialRun> {
    const browser = await chromium.launch({ executablePath: input.chromiumPath });
    try {
        return await new EdgeTrialRoom({ input, network, browser, api }).run();
    }
    finally {
        await browser.close();
    }
}

/** A real server, since Chromium refuses the loopback API to a page that request interception answered. */
async function startPageServer(script: string): Promise<Server> {
    const server = createServer((request, response) => {
        const isScript = request.url === '/page.js';
        response.setHeader('content-type', isScript ? 'text/javascript' : 'text/html');
        response.end(isScript ? script : '<!doctype html><script type="module" src="/page.js"></script>');
    });
    server.listen(EDGE_TRIAL_PAGE_PORT, 'localhost');
    await once(server, 'listening');
    return server;
}

interface EdgeTrialRoomInput {
    readonly input: EdgeTrialRunInput;
    readonly network: EdgeTrialNetwork;
    readonly browser: Browser;
    readonly api: EdgeTrialApiServer;
}

class EdgeTrialRoom {
    private readonly input: EdgeTrialRunInput;
    private readonly network: EdgeTrialNetwork;
    private readonly browser: Browser;
    private readonly api: EdgeTrialApiServer;
    private readonly random: () => number;
    private readonly ended: EdgeTrialParticipant[] = [];
    private readonly failedJoins: string[] = [];
    private readonly drops: EdgeTrialDrop[] = [];
    private present: OpenParticipant[] = [];
    private opened = 0;
    private leaveCount = 0;
    private slowPage: EdgeTrialSlowPage | undefined;
    /** Sessions that no churn closes. */
    private keptSessionIds: readonly string[] = [];

    constructor({ input, network, browser, api }: EdgeTrialRoomInput) {
        this.input = input;
        this.network = network;
        this.browser = browser;
        this.api = api;
        this.random = createSeededRandom(input.seed);
    }

    async run(): Promise<EdgeTrialRun> {
        await this.join(false);
        while (this.present.length < this.input.pageCount) {
            const wave = Math.min(5, this.input.pageCount - this.present.length);
            await Promise.all(Array.from({ length: wave }, () => this.join(false)));
        }
        await this.waitUntilRoomFormed();
        const { durationMs, drainMs } = this.input;
        const condition = this.network.startCondition(durationMs + drainMs + CONDITION_MARGIN_MS);
        const startedAtMs = Date.now();
        const hostAtStart = readHostCpuTimes();
        const serverAtStartMs = await this.api.readCpuMs();
        const serverSamples: EdgeTrialServerCpu['samples'][number][] = [];
        const sampling = setInterval(() => {
            void this.api.readCpuMs().then((cpuMs) => serverSamples.push({ atMs: Date.now(), cpuMs }));
        }, SERVER_SAMPLE_MS);
        this.present = await Promise.all(this.present.map(async (participant) => ({
            ...participant,
            measuredFromMs: startedAtMs,
            taskMsAtStart: await readTaskMs(participant.cdp)
        })));
        if (this.input.profilePathPrefix !== undefined) {
            await Promise.all(this.present.map(({ cdp }) => startProfile(cdp)));
        }
        await Promise.all(this.present.map((participant) => this.startSending(participant)));
        const [closedLink] = await Promise.all([
            this.closeLink(startedAtMs),
            this.churnUntil(startedAtMs + durationMs),
            this.slowDown(startedAtMs),
            this.dropUntil(startedAtMs + durationMs)
        ]);
        await Promise.all(this.present.map(({ page }) => evaluateTrialPage(page, 'stopSending')));
        if (closedLink !== undefined) {
            await evaluateTrialPage(this.readPage(closedLink.probePair.from), 'stopProbe');
        }
        const stoppedAtMs = Date.now();
        const hostAtStop = readHostCpuTimes();
        const serverCpuMs = await this.api.readCpuMs() - serverAtStartMs;
        const taskMs = await Promise.all(this.present.map(({ cdp }) => readTaskMs(cdp)));
        await this.writeProfiles();
        await delay(drainMs);
        clearInterval(sampling);
        const network = await this.network.endCondition(condition);
        await Promise.all(this.present.map(async (participant, index) => {
            this.ended.push(
                await toEnded(participant, {
                    leftAtMs: undefined,
                    leftBy: undefined,
                    endedAtMs: stoppedAtMs,
                    taskMs: taskMs[index]!
                })
            );
        }));
        return {
            input: this.input,
            startedAtMs,
            stoppedAtMs,
            participants: this.ended,
            failedJoins: this.failedJoins,
            network,
            hostBusyShare: (hostAtStop.busy - hostAtStart.busy) / (hostAtStop.total - hostAtStart.total),
            server: { cpuMs: serverCpuMs, measuredMs: stoppedAtMs - startedAtMs, samples: serverSamples },
            slowPage: this.slowPage,
            drops: this.drops,
            closedLink
        };
    }

    private async readLinks(): Promise<EdgeTrialLinks> {
        const read = await Promise.all(this.present.map(async ({ name, page }) => ({
            name,
            sessionId: await evaluateTrialPage(page, 'readSessionId'),
            neighbourIds: await evaluateTrialPage(page, 'readNeighbourIds')
        })));
        const nameById = new Map(read.map(({ sessionId, name }) => [sessionId, name]));
        return Object.fromEntries(
            read.map(({ name, neighbourIds }) => [name, neighbourIds.flatMap((id) => nameById.get(id) ?? [])])
        );
    }

    private async slowDown(startedAtMs: number): Promise<void> {
        const { slowStretch } = this.input;
        if (slowStretch === undefined) {
            return;
        }
        await delay(startedAtMs + slowStretch.fromMs - Date.now());
        const linksBefore = await this.readLinks();
        const relied = resolveMostReliedPage(linksBefore);
        const { cdp } = this.present.find(({ name }) => name === relied.name)!;
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowStretch.timesSlower });
        const slowedAtMs = Date.now();
        await delay(slowStretch.forMs / 2);
        const joined = this.joinRunningRoom();
        await delay(slowedAtMs + slowStretch.forMs - Date.now());
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
        const freedAtMs = Date.now();
        await joined;
        this.slowPage = { ...relied, linksBefore, linksAfter: await this.readLinks(), slowedAtMs, freedAtMs };
    }

    private async closeLink(startedAtMs: number): Promise<ClosedLinkRecord | undefined> {
        const plan = this.input.closedLink;
        return plan && await runClosedLink({
            plan,
            startedAtMs,
            nowMs: () => Date.now(),
            waitUntil: async (atMs) => await delay(atMs - Date.now()),
            getPage: (sessionId) => toClosedLinkPage(this.readPage(sessionId)),
            readLayout: async () => await evaluateTrialPage(this.present[0]!.page, 'readLayout'),
            prepareCut: async ({ from, to }) =>
                new UdpLinkCut(await evaluateTrialPage(this.readPage(from), 'readLinkPorts', to)),
            keepPresent: (sessionIds) => this.keptSessionIds = sessionIds
        });
    }

    private readPage(sessionId: string): Page {
        return this.present.find((participant) => participant.sessionId === sessionId)!.page;
    }

    private async writeProfiles(): Promise<void> {
        const prefix = this.input.profilePathPrefix;
        if (prefix === undefined) {
            return;
        }
        await Promise.all(this.present.map(async ({ name, cdp }) => {
            const { profile } = await cdp.send('Profiler.stop');
            await writeFile(`${prefix}.${name}.cpuprofile`, JSON.stringify(profile));
        }));
    }

    private async churnUntil(endAtMs: number): Promise<void> {
        await runEdgeTrialChurn({
            churnEveryMs: this.input.churnEveryMs,
            endAtMs,
            random: this.random,
            nowMs: Date.now,
            waitUntil: async (atMs) => await delay(atMs - Date.now()),
            // Any but the first, whose player owns the room.
            getLeavers: () => this.present.slice(1).filter(({ sessionId }) => !this.keptSessionIds.includes(sessionId)),
            leave: async (participant) => await this.leave(participant),
            join: async () => await this.joinRunningRoom()
        });
    }

    /** One page at a time, any but the first; the last comes back in time for its messages to end. */
    private async dropUntil(endAtMs: number): Promise<void> {
        const { dropEveryMs } = this.input;
        for (let count = 0; dropEveryMs > 0 && Date.now() + dropEveryMs < endAtMs; count += 1) {
            const nextAtMs = Date.now() + dropEveryMs;
            const participant = this.present[1 + Math.floor(this.random() * (this.present.length - 1))]!;
            this.drops.push(await dropConnections(participant, DROP_ORDER[count % DROP_ORDER.length]!));
            await delay(nextAtMs - Date.now());
        }
    }

    private async leave(participant: OpenParticipant): Promise<void> {
        this.present = this.present.filter((stayer) => stayer !== participant);
        const leftBy = resolveEdgeTrialLeaving({ ...this.input, leaveCount: this.leaveCount });
        this.leaveCount += 1;
        const leftAtMs = Date.now();
        this.ended.push(
            await toEnded(participant, {
                leftAtMs,
                leftBy,
                endedAtMs: leftAtMs,
                taskMs: await readTaskMs(participant.cdp)
            })
        );
        await endPage(participant.page, leftBy);
    }

    /** On a bad network a page may fail to connect; the room then goes on without it. */
    private async joinRunningRoom(): Promise<void> {
        await this.join(true).catch((error) => this.failedJoins.push(toError(error).message));
    }

    private async join(sends: boolean): Promise<void> {
        this.opened += 1;
        const name = `p${this.opened}`;
        const context = await this.browser.newContext();
        const participant = await this.openPage(context, name).catch(async (error) => {
            await context.close();
            throw error;
        });
        this.present.push(participant);
        if (sends) {
            await this.startSending(participant);
        }
    }

    /** Opens the player's page and enters the room, which the first one creates. */
    private async openPage(context: BrowserContext, name: string): Promise<OpenParticipant> {
        await this.network.relayContext(context, name);
        const page = await context.newPage();
        const consoleErrors: string[] = [];
        page.on('console', (message) => {
            if (message.type() === 'error') {
                consoleErrors.push(message.text().slice(0, 300));
            }
        });
        page.on('pageerror', ({ message }) => consoleErrors.push(message.slice(0, 300)));
        const contactedHosts = new Set<string>();
        page.on('request', (request) => contactedHosts.add(new URL(request.url()).host));
        page.on('websocket', (socket) => contactedHosts.add(new URL(socket.url()).host));
        await page.goto(PAGE_ORIGIN);
        await page.waitForFunction((key) => Reflect.has(globalThis, key), EDGE_TRIAL_GLOBAL);
        const {
            arm,
            ackDelayMs,
            confirmationTtlMs,
            ackTimeoutMs,
            maxResends,
            gapWaitMs,
            lossShare,
            cacheForgetShare
        } = this.input;
        const sessionId = await evaluateTrialPage(page, 'enter', {
            arm,
            ackDelayMs,
            confirmationTtlMs,
            ackTimeoutMs,
            maxResends,
            gapWaitMs,
            lossShare,
            cacheForgetShare,
            observesLinks: this.input.observesLinks || this.input.closedLink !== undefined,
            closesLinks: this.input.closedLink !== undefined,
            apiBaseUrl: toAdvertisedBaseUrl(this.input),
            pageName: name,
            roomId: 'trial',
            createsRoom: name === 'p1'
        });
        const cdp = await context.newCDPSession(page);
        await cdp.send('Performance.enable');
        return {
            name,
            sessionId,
            page,
            cdp,
            joinedAtMs: Date.now(),
            measuredFromMs: Date.now(),
            taskMsAtStart: await readTaskMs(cdp),
            consoleErrors,
            contactedHosts
        };
    }

    private async startSending({ page }: OpenParticipant): Promise<void> {
        const { sendIntervalMs, payloadBytes } = this.input;
        const delayMs = this.random() * sendIntervalMs;
        await evaluateTrialPage(page, 'startSending', { delayMs, intervalMs: sendIntervalMs, payloadBytes });
    }

    private async waitUntilRoomFormed(): Promise<void> {
        const deadlineAtMs = Date.now() + ROOM_READY_TIMEOUT_MS;
        for (;;) {
            const counts = await Promise.all(
                this.present.map(({ page }) => evaluateTrialPage(page, 'readActiveSessionCount'))
            );
            if (counts.every((count) => count === this.input.pageCount)) {
                // The layout follows the last join; the links it names need a moment to open.
                await delay(5_000);
                return;
            }
            if (Date.now() > deadlineAtMs) {
                throw new Error(`The room did not form: ${counts.join(', ')} of ${this.input.pageCount}`);
            }
            await delay(250);
        }
    }
}

async function dropConnections({ name, page }: OpenParticipant, kind: EdgeTrialDropKind): Promise<EdgeTrialDrop> {
    const { beforeSocket, socket } = DROP_MS[kind];
    const block = await UdpPortBlock.open(await evaluateTrialPage(page, 'readPeerPorts'));
    const fromMs = Date.now();
    try {
        await delay(beforeSocket);
        await evaluateTrialPage(page, 'cutConnection');
        const socketFromMs = Date.now();
        await delay(socket);
        await evaluateTrialPage(page, 'restoreConnection');
        return { name, kind, fromMs, socketFromMs, untilMs: Date.now() };
    }
    finally {
        await block.lift();
    }
}

function toClosedLinkPage(page: Page): ClosedLinkPage {
    return {
        holdLink: async (peerId) => await evaluateTrialPage(page, 'holdLink', peerId),
        disconnectLink: async (peerId) => await evaluateTrialPage(page, 'disconnectLink', peerId),
        releaseLink: async (peerId) => await evaluateTrialPage(page, 'releaseLink', peerId),
        startProbe: async (input) => await evaluateTrialPage(page, 'startProbe', input),
        stopProbe: async () => await evaluateTrialPage(page, 'stopProbe')
    };
}

function readHostCpuTimes(): { readonly busy: number; readonly total: number; } {
    const times = cpus().map((cpu) => cpu.times);
    const idle = times.reduce((sum, time) => sum + time.idle, 0);
    const total = times.reduce((sum, time) => sum + time.user + time.nice + time.sys + time.idle + time.irq, 0);
    return { busy: total - idle, total };
}

async function toEnded(
    participant: OpenParticipant,
    end: Pick<EdgeTrialParticipant, 'leftAtMs' | 'leftBy' | 'taskMs'> & { readonly endedAtMs: number; }
): Promise<EdgeTrialParticipant> {
    const { name, page, joinedAtMs, measuredFromMs, taskMsAtStart, consoleErrors, contactedHosts } = participant;
    const record = await evaluateTrialPage(page, 'readRecord');
    return {
        ...record,
        name,
        joinedAtMs,
        leftAtMs: end.leftAtMs,
        leftBy: end.leftBy,
        taskMs: end.taskMs - taskMsAtStart,
        measuredMs: end.endedAtMs - measuredFromMs,
        consoleErrors,
        contactedHosts: [...contactedHosts]
    };
}

async function endPage(page: Page, leavesBy: EdgeTrialLeaving): Promise<void> {
    if (leavesBy === 'closed-tab') {
        await Promise.all([page.waitForEvent('close'), page.close({ runBeforeUnload: true })]);
    }
    if (leavesBy === 'crashed') {
        const crashed = page.waitForEvent('crash');
        // The navigation itself never ends well: the page it was to replace is gone.
        void page.goto('chrome://crash').catch(() => undefined);
        await crashed;
    }
    await page.context().close();
}

async function startProfile(cdp: CDPSession): Promise<void> {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 1_000 });
    await cdp.send('Profiler.start');
}

async function readTaskMs(cdp: CDPSession): Promise<number> {
    const { metrics } = await cdp.send('Performance.getMetrics');
    return metrics.find(({ name }) => name === 'TaskDuration')!.value * 1_000;
}

async function delay(milliseconds: number): Promise<void> {
    await new Promise((settle) => setTimeout(settle, Math.max(0, milliseconds)));
}
