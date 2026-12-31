import { defineConfig, type PlaywrightTestConfig } from '@playwright/test';
import path from 'node:path';

import { createDefaultFullStackApiV1WebServer } from '../../../apps/rallar-black-box/playwright-full-stack-api-server.ts';
import { createFullStackControlWebServer } from '../../../apps/rallar-black-box/playwright-full-stack-control-server.ts';
import { createFullStackPageServer } from '../../../apps/rallar-black-box/playwright-full-stack-page-server.ts';
import { IDLE_ROOM_WORKLOAD, TOWN_WORKLOAD } from '../../../packages/shared-test/wire-meter/wire-budgets.ts';
import {
    BROWSER_ARGUMENTS,
    IDLE_ROOM_API,
    IDLE_ROOM_API_BASE_URL,
    IDLE_ROOM_PAGE_ORIGIN,
    readBudgetWorkload,
    ROOM_API,
    ROOM_ENVIRONMENT,
    toApiBaseUrl,
    TOWN_API,
    TOWN_PAGE_ORIGIN
} from './wire-meter-services.ts';

Object.assign(process.env, ROOM_ENVIRONMENT);

const root = path.resolve(import.meta.dirname, '../../..');
const blackBoxDirectory = path.join(root, 'apps/rallar-black-box');
const roomApiBaseUrl = toApiBaseUrl(ROOM_API);
const townApiBaseUrl = toApiBaseUrl(TOWN_API);

const roomServers = [
    {
        ...createDefaultFullStackApiV1WebServer({
            mode: 'memory',
            apiBaseUrl: roomApiBaseUrl,
            apiListenPort: ROOM_API.listenPort,
            spaBaseUrl: ROOM_ENVIRONMENT.VITE_RALLAR_SPA_BASE_URL
        }),
        cwd: blackBoxDirectory
    },
    {
        ...createFullStackControlWebServer({
            baseUrl: ROOM_ENVIRONMENT.RALLAR_BLACK_BOX_CONTROL_BASE_URL,
            reuseExistingServer: false
        }),
        cwd: blackBoxDirectory
    },
    {
        ...createFullStackPageServer({
            workspace: 'rallar-black-box',
            build: 'development',
            spaBaseUrl: ROOM_ENVIRONMENT.VITE_RALLAR_SPA_BASE_URL,
            apiBaseUrl: roomApiBaseUrl,
            reuseExistingServer: false
        }),
        cwd: blackBoxDirectory
    }
];

type WebServers = Extract<PlaywrightTestConfig['webServer'], readonly unknown[]>;

interface MeasuredWorkloads {
    readonly testMatch: string[];
    readonly webServer: WebServers;
}

const townServers: WebServers = [
    {
        command: 'npm --workspace grumpy-town run start:rallar',
        cwd: root,
        url: `http://localhost:${TOWN_API.listenPort}/api/config`,
        env: {
            GRUMPY_TOWN_RALLAR_PORT: String(TOWN_API.listenPort),
            GRUMPY_TOWN_RALLAR_PUBLIC_URL: townApiBaseUrl
        },
        timeout: 60_000
    },
    {
        command: 'npm run build -- --mode coarse-picture --outDir dist-coarse-picture && ' +
            'npm exec -- vite preview --outDir dist-coarse-picture --host 127.0.0.1 --port 5182 --strictPort',
        cwd: path.join(root, 'apps/grumpy-town'),
        url: TOWN_PAGE_ORIGIN,
        env: { VITE_RALLAR_API_BASE_URL: townApiBaseUrl },
        timeout: 120_000
    }
];

/** The test starts Caddy itself: Playwright would stop the `docker` command and leave the container running. */
const idleRoomServers = [{
    ...createDefaultFullStackApiV1WebServer({
        mode: 'memory',
        apiBaseUrl: IDLE_ROOM_API_BASE_URL,
        apiListenPort: IDLE_ROOM_API.listenPort,
        spaBaseUrl: IDLE_ROOM_PAGE_ORIGIN
    }),
    // The API itself answers without TLS.
    url: `http://localhost:${IDLE_ROOM_API.listenPort}/api/config`,
    cwd: blackBoxDirectory
}];

/** The report's workloads reach their API without Caddy and TLS. Only a budget needs the idle room behind them. */
const REPORT: MeasuredWorkloads = {
    testMatch: ['room-notes-wire.spec.ts', 'grumpy-town-wire.spec.ts'],
    webServer: [...roomServers, ...townServers]
};
const BUDGETS = new Map<string, MeasuredWorkloads>([
    [TOWN_WORKLOAD, { testMatch: ['grumpy-town-wire.spec.ts'], webServer: townServers }],
    [IDLE_ROOM_WORKLOAD, { testMatch: ['idle-room/idle-room-wire.spec.ts'], webServer: idleRoomServers }]
]);

const budgetWorkload = readBudgetWorkload();
const measured = budgetWorkload === undefined ? REPORT : BUDGETS.get(budgetWorkload);
if (measured === undefined) {
    throw new Error(`No budget has the workload "${budgetWorkload}".`);
}

/** A measurement: one worker, so no other page competes for the CPU it measures. */
export default defineConfig({
    testDir: '.',
    testMatch: measured.testMatch,
    outputDir: path.join(root, 'tmp/perf/wire-meter-playwright'),
    timeout: 6 * 60_000,
    workers: 1,
    fullyParallel: false,
    retries: 0,
    reporter: [['list']],
    use: {
        browserName: 'chromium',
        launchOptions: {
            // Unset, Playwright starts the browser it installed.
            executablePath: process.env.WIRE_METER_CHROMIUM,
            args: BROWSER_ARGUMENTS
        }
    },
    webServer: measured.webServer
});
