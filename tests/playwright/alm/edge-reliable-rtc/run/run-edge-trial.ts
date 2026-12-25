import { chromium, type Browser, type CDPSession, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';

import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { runClosedLink, type ClosedLinkPlan, type ClosedLinkRecord } from '../closed-link/run-closed-link.ts';
import { EDGE_TRIAL_GLOBAL, type EdgeTrialArm, type EdgeTrialPageRecord } from '../edge-trial-contract.ts';
import { startEdgeTrialApiServer, type EdgeTrialApiServer } from './edge-trial-api-server.ts';
import { evaluateTrialPage } from './evaluate-trial-page.ts';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '../../../../..');
const PAGE_PORT = 5_199;
const PAGE_ORIGIN = `http://localhost:${PAGE_PORT}`;
const ROOM_READY_TIMEOUT_MS = 60_000;

export interface EdgeTrialRunInput {
    readonly arm: EdgeTrialArm;
    readonly seed: number;
    readonly pageCount: number;
    readonly durationMs: number;
    /**
     * From the last send to the reading of the pages. A receipt gives up after about 8 s, but a message that
     * `today-fallback` handed over stays open to its deadline, 30 s; one still open at the reading keeps its state of then.
     * A page that leaves during the run is read as it leaves.
     */
    readonly drainMs: number;
    /** 0 keeps the room as it formed. */
    readonly churnEveryMs: number;
    readonly sendIntervalMs: number;
    readonly payloadBytes: number;
    readonly ackDelayMs: number;
    readonly lossShare: number;
    readonly cacheForgetShare: number;
    readonly port: number;
    readonly meshMinSize: number;
    /** Undefined for a run that closes no link. */
    readonly closedLink: ClosedLinkPlan | undefined;
    readonly apiLogPath: string;
    /** Where each page that stays to the end leaves a CPU profile of the sending time; undefined for a measured run. */
    readonly profilePathPrefix: string | undefined;
    /** Undefined for the browser Playwright itself installed. */
    readonly chromiumPath: string | undefined;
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
}

export interface EdgeTrialRun {
    readonly input: EdgeTrialRunInput;
    readonly startedAtMs: number;
    readonly stoppedAtMs: number;
    readonly participants: readonly EdgeTrialParticipant[];
    /** The share of the machine's CPU in use while the room was sending; near 1, the run measures the machine. */
    readonly hostBusyShare: number;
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
}

export async function bundleEdgeTrialPage(): Promise<string> {
    const result = await build({
        absWorkingDir: REPOSITORY_ROOT,
        entryPoints: ['tests/playwright/alm/edge-reliable-rtc/page/edge-trial-page.ts'],
        tsconfig: join(REPOSITORY_ROOT, 'tsconfig.json'),
        bundle: true,
        format: 'esm',
        platform: 'browser',
        target: 'es2022',
        write: false,
        logLevel: 'error'
    });
    return result.outputFiles[0]!.text;
}

export async function runEdgeTrial(input: EdgeTrialRunInput, script: string): Promise<EdgeTrialRun> {
    const pageServer = await startPageServer(script);
    try {
        const api = await startEdgeTrialApiServer({
            port: input.port,
            pageOrigin: PAGE_ORIGIN,
            meshMinSize: input.meshMinSize,
            logPath: input.apiLogPath
        });
        try {
            return await runInBrowser(input, api);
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

async function runInBrowser(input: EdgeTrialRunInput, api: EdgeTrialApiServer): Promise<EdgeTrialRun> {
    const browser = await chromium.launch({ executablePath: input.chromiumPath });
    try {
        return await new EdgeTrialRoom(input, api, browser).run();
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

class EdgeTrialRoom {
    private readonly input: EdgeTrialRunInput;
    private readonly api: EdgeTrialApiServer;
    private readonly browser: Browser;
    private readonly random: () => number;
    private readonly ended: EdgeTrialParticipant[] = [];
    private present: OpenParticipant[] = [];
    private opened = 0;
    /** Sessions that no churn closes. */
    private keptSessionIds: readonly string[] = [];

    constructor(input: EdgeTrialRunInput, api: EdgeTrialApiServer, browser: Browser) {
        this.input = input;
        this.api = api;
        this.browser = browser;
        this.random = createSeededRandom(input.seed);
    }

    async run(): Promise<EdgeTrialRun> {
        await this.join(false);
        while (this.present.length < this.input.pageCount) {
            const wave = Math.min(5, this.input.pageCount - this.present.length);
            await Promise.all(Array.from({ length: wave }, () => this.join(false)));
        }
        await this.waitUntilRoomFormed();
        const startedAtMs = Date.now();
        const hostAtStart = readHostCpuTimes();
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
            this.churnUntil(startedAtMs + this.input.durationMs)
        ]);
        await Promise.all(this.present.map(({ page }) => evaluateTrialPage(page, 'stopSending')));
        if (closedLink !== undefined) {
            await evaluateTrialPage(this.readPage(closedLink.probePair.from), 'stopProbe');
        }
        const stoppedAtMs = Date.now();
        const hostAtStop = readHostCpuTimes();
        const taskMs = await Promise.all(this.present.map(({ cdp }) => readTaskMs(cdp)));
        await this.writeProfiles();
        await delay(this.input.drainMs);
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
            hostBusyShare: (hostAtStop.busy - hostAtStart.busy) / (hostAtStop.total - hostAtStart.total),
            closedLink
        };
    }

    private async closeLink(startedAtMs: number): Promise<ClosedLinkRecord | undefined> {
        const plan = this.input.closedLink;
        return plan && await runClosedLink({
            plan,
            startedAtMs,
            readPage: (sessionId) => this.readPage(sessionId),
            readLayout: async () => await evaluateTrialPage(this.present[0]!.page, 'readLayout'),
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
        let leaves = true;
        while (this.input.churnEveryMs > 0 && Date.now() + this.input.churnEveryMs < endAtMs) {
            const nextAtMs = Date.now() + this.input.churnEveryMs;
            await (leaves ? this.leave() : this.join(true));
            leaves = !leaves;
            await delay(nextAtMs - Date.now());
        }
        await delay(endAtMs - Date.now());
    }

    /** Closes a random tab but the first, whose player owns the room. */
    private async leave(): Promise<void> {
        const leavers = this.present.slice(1).filter(({ sessionId }) => !this.keptSessionIds.includes(sessionId));
        const participant = leavers[Math.floor(this.random() * leavers.length)]!;
        this.present = this.present.filter((stayer) => stayer !== participant);
        const leftAtMs = Date.now();
        this.ended.push(
            await toEnded(participant, { leftAtMs, endedAtMs: leftAtMs, taskMs: await readTaskMs(participant.cdp) })
        );
        await participant.page.context().close();
    }

    private async join(sends: boolean): Promise<void> {
        this.opened += 1;
        const createsRoom = this.opened === 1;
        const name = `p${this.opened}`;
        const context = await this.browser.newContext();
        const page = await context.newPage();
        const consoleErrors: string[] = [];
        page.on('console', (message) => {
            if (message.type() === 'error') {
                consoleErrors.push(message.text().slice(0, 300));
            }
        });
        await page.goto(PAGE_ORIGIN);
        await page.waitForFunction((key) => Reflect.has(globalThis, key), EDGE_TRIAL_GLOBAL);
        const { arm, ackDelayMs, lossShare, cacheForgetShare } = this.input;
        const sessionId = await evaluateTrialPage(page, 'enter', {
            arm,
            ackDelayMs,
            lossShare,
            cacheForgetShare,
            observesLinks: this.input.closedLink !== undefined,
            apiBaseUrl: this.api.baseUrl,
            pageName: name,
            roomId: 'trial',
            createsRoom
        });
        const participant = {
            name,
            sessionId,
            page,
            cdp: await context.newCDPSession(page),
            joinedAtMs: Date.now(),
            measuredFromMs: Date.now(),
            taskMsAtStart: 0,
            consoleErrors
        };
        await participant.cdp.send('Performance.enable');
        this.present.push({ ...participant, taskMsAtStart: await readTaskMs(participant.cdp) });
        if (sends) {
            await this.startSending(participant);
        }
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
    const { name, page, joinedAtMs, measuredFromMs, taskMsAtStart, consoleErrors } = participant;
    const record = await evaluateTrialPage(page, 'readRecord');
    return {
        ...record,
        name,
        joinedAtMs,
        leftAtMs: end.leftAtMs,
        taskMs: end.taskMs - taskMsAtStart,
        measuredMs: end.endedAtMs - measuredFromMs,
        consoleErrors
    };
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
