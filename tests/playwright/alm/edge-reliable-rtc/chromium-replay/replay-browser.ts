import { chromium, type Browser, type CDPSession, type Page } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';

import type { PageCostReading } from './page-replay.ts';

const BROWSER_OPTIONS = [
    '--no-proxy-server',
    // The neighbours' page is reached by this machine's address, and not by a name that hides it.
    '--disable-features=WebRtcHideLocalIpsWithMdns',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows'
];
/** Of a thread's line in `/proc`, after its name: its own and the kernel's time for it, in ticks of 10 ms. */
const USER_TICKS_FIELD = 11;
const SYSTEM_TICKS_FIELD = 12;
const TICK_MS = 10;
const BUSY_MS = 400;

/** Two pages in one Chromium, each in a process of its own. */
export class ReplayBrowser {
    readonly measuredPage: Page;
    readonly neighboursPage: Page;
    readonly errors: string[] = [];
    readonly consoleLines: Record<string, number> = {};
    private readonly browser: Browser;

    private constructor(browser: Browser, measuredPage: Page, neighboursPage: Page) {
        this.browser = browser;
        this.measuredPage = measuredPage;
        this.neighboursPage = neighboursPage;
        this.watch(measuredPage, 'page');
        this.watch(neighboursPage, 'peer');
    }

    static async launch(executablePath: string | undefined): Promise<ReplayBrowser> {
        const browser = await chromium.launch({ args: BROWSER_OPTIONS, executablePath });
        const openPage = async () => await (await browser.newContext()).newPage();
        return new ReplayBrowser(browser, await openPage(), await openPage());
    }

    getVersion(): string {
        return this.browser.version();
    }

    async close(): Promise<void> {
        await this.browser.close();
    }

    /** Finds the measured page's process: call it once the page is open and before it works. */
    async createCostReader(nowMs: () => number): Promise<PageCostReader> {
        const processId = await this.readMeasuredProcessId();
        const session = await this.measuredPage.context().newCDPSession(this.measuredPage);
        await session.send('Performance.enable');
        return new PageCostReader(session, processId, nowMs);
    }

    private watch(page: Page, who: string): void {
        const note = (text: string) => this.errors.push(`${who} ${text.slice(0, 300)}`);
        page.on('pageerror', (error) => note(String(error)));
        page.on('console', (message) => {
            const type = message.type();
            this.consoleLines[type] = (this.consoleLines[type] ?? 0) + 1;
            if (type === 'error') {
                note(message.text());
            }
        });
    }

    /** No interface names a page's process, so the page is kept busy: its process is the one that then worked most. */
    private async readMeasuredProcessId(): Promise<number> {
        const session = await this.browser.newBrowserCDPSession();
        const readTimes = async () => {
            const { processInfo } = await session.send('SystemInfo.getProcessInfo');
            return new Map(
                processInfo.filter(({ type }) => type === 'renderer').map(({ id, cpuTime }) => [id, cpuTime])
            );
        };
        const before = await readTimes();
        await this.measuredPage.evaluate((busyMs) => {
            const endAtMs = performance.now() + busyMs;
            while (performance.now() < endAtMs);
        }, BUSY_MS);
        const [busiest] = [...await readTimes()]
            .map(([id, cpuTime]) => ({ id, grown: cpuTime - (before.get(id) ?? 0) }))
            .sort((left, right) => right.grown - left.grown);
        return busiest!.id;
    }
}

/** Reads what the measured page's process has used so far. Linux only. */
export class PageCostReader {
    private readonly session: CDPSession;
    private readonly processId: number;
    private readonly nowMs: () => number;

    constructor(session: CDPSession, processId: number, nowMs: () => number) {
        this.session = session;
        this.processId = processId;
        this.nowMs = nowMs;
    }

    async read(): Promise<PageCostReading> {
        const { metrics } = await this.session.send('Performance.getMetrics');
        return {
            atMs: this.nowMs(),
            taskS: metrics.find(({ name }) => name === 'TaskDuration')!.value,
            threads: this.readThreads()
        };
    }

    private readThreads(): Readonly<Record<string, number>> {
        const folder = `/proc/${this.processId}/task`;
        const threads: Record<string, number> = {};
        for (const id of readdirSync(folder)) {
            // The name stands in brackets and may hold any character, so the last bracket ends it.
            const line = readFileSync(`${folder}/${id}/stat`, 'utf8');
            const nameEnd = line.lastIndexOf(')');
            const name = line.slice(line.indexOf('(') + 1, nameEnd).replace(/[/#]?\d+$/, '');
            const fields = line.slice(nameEnd + 2).split(' ');
            const ticks = Number(fields[USER_TICKS_FIELD]) + Number(fields[SYSTEM_TICKS_FIELD]);
            threads[name] = (threads[name] ?? 0) + ticks * TICK_MS;
        }
        return threads;
    }
}
