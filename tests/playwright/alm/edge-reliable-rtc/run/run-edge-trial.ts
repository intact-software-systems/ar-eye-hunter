import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';

import type { AlmSevereConditionName } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    EDGE_TRIAL_GLOBAL,
    type EdgeTrialArm,
    type EdgeTrialPage,
    type EdgeTrialPageRecord
} from '../edge-trial-contract.ts';
import { startEdgeTrialApiServer, type EdgeTrialApiServer } from './edge-trial-api-server.ts';
import { EdgeTrialNetwork, type EdgeTrialNetworkEvidence } from './edge-trial-network.ts';
import { createFallbackArmPlugin, resolveFallbackArm } from './fallback-arm-plugin.ts';
import { resolveMostReliedPage, type EdgeTrialLinks, type EdgeTrialReliedPage } from './resolve-most-relied-page.ts';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '../../../../..');
const PAGE_PORT = 5_199;
const PAGE_ORIGIN = `http://localhost:${PAGE_PORT}`;
const ROOM_READY_TIMEOUT_MS = 60_000;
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
    /** The most links the server gives one page; fewer make a deeper tree. Its own default is 5. */
    readonly degreeLimit: number;
    readonly apiLogPath: string;
    /** Where each page that stays to the end leaves a CPU profile of the sending time; undefined for a measured run. */
    readonly profilePathPrefix: string | undefined;
    /** Undefined for the browser Playwright itself installed. */
    readonly chromiumPath: string | undefined;
    readonly writesServerTiming: boolean;
    /** Undefined when every page keeps its speed. */
    readonly slowStretch: EdgeTrialSlowStretch | undefined;
}

/**
 * The page the most others rely on runs this many times slower for a while. The browser holds the page's thread back,
 * so the slow page costs the machine less, not more. It never leaves.
 */
export interface EdgeTrialSlowStretch {
    readonly timesSlower: number;
    /** From the first send. */
    readonly fromMs: number;
    readonly forMs: number;
}

export interface EdgeTrialSlowPage extends EdgeTrialReliedPage {
    readonly links: EdgeTrialLinks;
}

export interface EdgeTrialParticipant extends EdgeTrialPageRecord {
    readonly name: string;
    readonly joinedAtMs: number;
    /** Undefined when the page stayed to the end. */
    readonly leftAtMs: number | undefined;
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
    readonly server: { readonly cpuMs: number; readonly measuredMs: number; } | undefined;
    /** The page that was slowed, and the room's links just before; undefined when none was. */
    readonly slowPage: EdgeTrialSlowPage | undefined;
}

interface OpenParticipant {
    readonly name: string;
    readonly page: Page;
    readonly cdp: CDPSession;
    readonly joinedAtMs: number;
    readonly measuredFromMs: number;
    readonly taskMsAtStart: number;
    readonly consoleErrors: readonly string[];
    readonly contactedHosts: ReadonlySet<string>;
}

export async function bundleEdgeTrialPage(arm: EdgeTrialArm): Promise<string> {
    const fallbackArm = resolveFallbackArm(arm);
    const result = await build({
        absWorkingDir: REPOSITORY_ROOT,
        entryPoints: ['tests/playwright/alm/edge-reliable-rtc/page/edge-trial-page.ts'],
        tsconfig: join(REPOSITORY_ROOT, 'tsconfig.json'),
        bundle: true,
        format: 'esm',
        platform: 'browser',
        target: 'es2022',
        write: false,
        plugins: fallbackArm === undefined ? [] : [createFallbackArmPlugin(fallbackArm)],
        logLevel: 'error'
    });
    return result.outputFiles[0]!.text;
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
            writesTiming: input.writesServerTiming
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
    server.listen(PAGE_PORT, 'localhost');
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
    private present: OpenParticipant[] = [];
    private opened = 0;
    private slowPage: EdgeTrialSlowPage | undefined;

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
        this.slowPage = await this.readSlowPage();
        const condition = this.network.startCondition(durationMs + drainMs + CONDITION_MARGIN_MS);
        const startedAtMs = Date.now();
        const hostAtStart = readHostCpuTimes();
        const serverAtStartMs = await this.api.readCpuMs();
        this.present = await Promise.all(this.present.map(async (participant) => ({
            ...participant,
            measuredFromMs: startedAtMs,
            taskMsAtStart: await readTaskMs(participant.cdp)
        })));
        if (this.input.profilePathPrefix !== undefined) {
            await Promise.all(this.present.map(({ cdp }) => startProfile(cdp)));
        }
        await Promise.all(this.present.map((participant) => this.startSending(participant)));
        const slowed = this.slowDown(startedAtMs);
        await this.churnUntil(startedAtMs + durationMs);
        await slowed;
        await Promise.all(this.present.map(({ page }) => evaluateTrialPage(page, 'stopSending')));
        const stoppedAtMs = Date.now();
        const hostAtStop = readHostCpuTimes();
        const serverCpuMs = await this.api.readCpuMs() - serverAtStartMs;
        const taskMs = await Promise.all(this.present.map(({ cdp }) => readTaskMs(cdp)));
        await this.writeProfiles();
        await delay(drainMs);
        const network = await this.network.endCondition(condition);
        await Promise.all(this.present.map(async (participant, index) => {
            this.ended.push(
                await toEnded(participant, { leftAtMs: undefined, endedAtMs: stoppedAtMs, taskMs: taskMs[index]! })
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
            server: { cpuMs: serverCpuMs, measuredMs: stoppedAtMs - startedAtMs },
            slowPage: this.slowPage
        };
    }

    private async readSlowPage(): Promise<EdgeTrialSlowPage | undefined> {
        if (this.input.slowStretch === undefined) {
            return undefined;
        }
        const read = await Promise.all(this.present.map(async ({ name, page }) => ({
            name,
            sessionId: await evaluateTrialPage(page, 'readSessionId'),
            neighbourIds: await evaluateTrialPage(page, 'readNeighbourIds')
        })));
        const nameById = new Map(read.map(({ sessionId, name }) => [sessionId, name]));
        const links = Object.fromEntries(
            read.map(({ name, neighbourIds }) => [name, neighbourIds.flatMap((id) => nameById.get(id) ?? [])])
        );
        return { ...resolveMostReliedPage(links), links };
    }

    private async slowDown(startedAtMs: number): Promise<void> {
        const { slowStretch } = this.input;
        const slowed = this.present.find(({ name }) => name === this.slowPage?.name);
        if (slowStretch === undefined || slowed === undefined) {
            return;
        }
        await delay(startedAtMs + slowStretch.fromMs - Date.now());
        await slowed.cdp.send('Emulation.setCPUThrottlingRate', { rate: slowStretch.timesSlower });
        await delay(slowStretch.forMs);
        await slowed.cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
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
        let leaves = true;
        while (this.input.churnEveryMs > 0 && Date.now() + this.input.churnEveryMs < endAtMs) {
            const nextAtMs = Date.now() + this.input.churnEveryMs;
            await (leaves ? this.leave() : this.joinRunningRoom());
            leaves = !leaves;
            await delay(nextAtMs - Date.now());
        }
        await delay(endAtMs - Date.now());
    }

    /** Closes a random tab but the first, whose player owns the room, and the slow one. */
    private async leave(): Promise<void> {
        const leavers = this.present.slice(1).filter(({ name }) => name !== this.slowPage?.name);
        const participant = leavers[Math.floor(this.random() * leavers.length)];
        this.present = this.present.filter((each) => each !== participant);
        const leftAtMs = Date.now();
        this.ended.push(
            await toEnded(participant!, { leftAtMs, endedAtMs: leftAtMs, taskMs: await readTaskMs(participant!.cdp) })
        );
        await participant!.page.context().close();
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
        await evaluateTrialPage(page, 'enter', {
            arm,
            ackDelayMs,
            confirmationTtlMs,
            ackTimeoutMs,
            maxResends,
            gapWaitMs,
            lossShare,
            cacheForgetShare,
            apiBaseUrl: toAdvertisedBaseUrl(this.input),
            pageName: name,
            roomId: 'trial',
            createsRoom: name === 'p1'
        });
        const cdp = await context.newCDPSession(page);
        await cdp.send('Performance.enable');
        return {
            name,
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

function readHostCpuTimes(): { readonly busy: number; readonly total: number; } {
    const times = cpus().map((cpu) => cpu.times);
    const idle = times.reduce((sum, time) => sum + time.idle, 0);
    const total = times.reduce((sum, time) => sum + time.user + time.nice + time.sys + time.idle + time.irq, 0);
    return { busy: total - idle, total };
}

async function toEnded(
    participant: OpenParticipant,
    end: { readonly leftAtMs: number | undefined; readonly endedAtMs: number; readonly taskMs: number; }
): Promise<EdgeTrialParticipant> {
    const { name, page, joinedAtMs, measuredFromMs, taskMsAtStart, consoleErrors, contactedHosts } = participant;
    const record = await evaluateTrialPage(page, 'readRecord');
    return {
        ...record,
        name,
        joinedAtMs,
        leftAtMs: end.leftAtMs,
        taskMs: end.taskMs - taskMsAtStart,
        measuredMs: end.endedAtMs - measuredFromMs,
        consoleErrors,
        contactedHosts: [...contactedHosts]
    };
}

async function evaluateTrialPage<TKey extends keyof EdgeTrialPage>(
    page: Page,
    operation: TKey,
    ...input: Parameters<EdgeTrialPage[TKey]>
): Promise<Awaited<ReturnType<EdgeTrialPage[TKey]>>> {
    return await page.evaluate(async ({ key, name, args }) => {
        const trialPage = Reflect.get(globalThis, key);
        return await trialPage[name](...args);
    }, { key: EDGE_TRIAL_GLOBAL, name: operation as string, args: [...input] });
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
