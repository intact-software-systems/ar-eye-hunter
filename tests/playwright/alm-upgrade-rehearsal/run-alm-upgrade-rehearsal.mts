/**
 * The upgrade rule's rehearsal (G5, D1116 Q5): two local builds against one PostgreSQL database. `--previous` is a
 * checkout of a `main` commit that holds #1205; `--new` is a later commit on top of it that also changes
 * `AL_ADMISSION_SCHEMA_ID`, made for the rehearsal and never merged. Each checkout needs its own `npm ci`. The script
 * builds both SPAs, serves the previous API and SPA, opens tabs in each browser, stops both and starts the new build on
 * the same ports and database, then records what the open tabs and a new tab state. Usage:
 * `DATABASE_URL=postgres://app:app@localhost:5432/appdb npm run rehearse:alm-upgrade -- --previous=<dir> --new=<dir>`.
 */
import {
    chromium,
    firefox,
    webkit,
    type Browser,
    type BrowserContext,
    type BrowserType,
    type Page
} from '@playwright/test';
import { build as esbuild } from 'esbuild';
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { createFullStackApiProfileEnvironment } from '../../../apps/rallar-black-box/playwright-full-stack-api-server.ts';
import { withManagedPostgresRunDatabase } from '../../../packages/shared-test/black-box-runner/managed-api/api-v1-managed-postgres-run-database.mts';
import {
    startManagedApiServer,
    stopManagedApiServer,
    type ManagedApiServer
} from '../../../packages/shared-test/black-box-runner/managed-api/api-v1-managed-process-lifecycle.mts';
import { toPageBuildDefine } from '../../../packages/shared-web/browser/page-reload/page-build.ts';
import type { PlatformBuild } from '../../../packages/shared/api/api-config.ts';

import {
    connectRehearsalPage,
    readRehearsalPageLog,
    REHEARSAL_RUNTIME_GLOBAL,
    sendRehearsalNote,
    type RehearsalPageConnection
} from './alm-upgrade-rehearsal-page.ts';
import {
    computeAlmUpgradeRehearsalChecks,
    type AlmUpgradeRehearsalRecord,
    type RehearsalLog,
    type RehearsalTabStep,
    type RehearsalVariant
} from './compute-alm-upgrade-rehearsal-checks.ts';

/** One checkout the rehearsal serves: its root, and the build it states, read from its HEAD commit. */
interface RehearsalBuild {
    readonly root: string;
    readonly id: string;
    readonly committedAtEpochMs: number;
}

const { values: options } = parseArgs({
    options: {
        previous: { type: 'string' },
        new: { type: 'string' },
        'api-port': { type: 'string', default: '19690' },
        'spa-port': { type: 'string', default: '19691' },
        'artifact-dir': { type: 'string', default: 'tmp/alm-upgrade-rehearsal' },
        browsers: { type: 'string', default: 'chromium,webkit' }
    }
});
assert.ok(options.previous && options.new, 'Pass --previous=<checkout> and --new=<checkout>.');
const databaseUrl = process.env.DATABASE_URL;
assert.ok(databaseUrl, 'Export DATABASE_URL, a PostgreSQL server the rehearsal creates its own database on.');

const previous = readBuild(options.previous);
const next = readBuild(options.new);
assert.ok(next.committedAtEpochMs > previous.committedAtEpochMs, 'The new build must be committed after the previous.');
const apiPort = Number(options['api-port']);
const spaPort = Number(options['spa-port']);
const apiBaseUrl = `http://127.0.0.1:${apiPort}`;
const spaBaseUrl = `http://127.0.0.1:${spaPort}`;
const artifactDir = resolve(options['artifact-dir'], new Date().toISOString().replaceAll(':', '-'));
await mkdir(artifactDir, { recursive: true });

function readBuild(root: string): RehearsalBuild {
    const real = realpathSync(root);
    const [id, committedAtSeconds] = execFileSync('git', ['-C', real, 'log', '-1', '--format=%H %ct'], {
        encoding: 'utf8'
    }).trim().split(' ');
    return { root: real, id: id!, committedAtEpochMs: Number(committedAtSeconds) * 1000 };
}

function toBuildEnvironment(build: RehearsalBuild): Record<string, string> {
    return { RALLAR_BUILD_ID: build.id, RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: String(build.committedAtEpochMs) };
}

function toBaseEnvironment(): Record<string, string> {
    return Object.fromEntries(
        ['PATH', 'HOME', 'TMPDIR', 'LANG'].flatMap((name) =>
            process.env[name] === undefined ? [] : [[name, process.env[name]!]]
        )
    );
}

async function migrate(build: RehearsalBuild, url: string): Promise<void> {
    execFileSync('npm', ['run', 'db:migrate'], {
        cwd: build.root,
        env: { ...toBaseEnvironment(), DATABASE_URL: url },
        stdio: ['ignore', 'ignore', 'inherit']
    });
}

function startApi(build: RehearsalBuild, url: string, label: string): ManagedApiServer {
    return startManagedApiServer(['bun', '--no-env-file', 'run', 'apps/api-v1/src/main.ts'], {
        port: apiPort,
        logPath: join(artifactDir, `api-${label}.log`),
        env: {
            ...toBaseEnvironment(),
            ...createFullStackApiProfileEnvironment(),
            ...toBuildEnvironment(build),
            DATABASE_URL: url,
            RALLAR_SQL_BACKEND: 'postgres',
            RALLAR_PGLITE_SCHEMA_INIT: 'disabled',
            RALLAR_DB_PUBSUB: 'postgres',
            CORS_ORIGINS: spaBaseUrl,
            PORT: String(apiPort),
            RALLAR_API_BASE_URL: apiBaseUrl,
            RALLAR_WS_BASE_URL: apiBaseUrl.replace(/^http/, 'ws')
        }
    }, build.root);
}

/** The SPA as a deploy builds it: `vite build` with the build's two values, served from its output. */
function buildSpa(build: RehearsalBuild): void {
    execFileSync('npx', ['vite', 'build', '--logLevel', 'warn'], {
        cwd: join(build.root, 'apps/rallar-black-box'),
        env: { ...toBaseEnvironment(), ...toBuildEnvironment(build) },
        stdio: ['ignore', 'ignore', 'inherit']
    });
}

/**
 * The build's browser runtime from its own checkout, with the page build its SPA bakes in, so a tab of the SPA runs
 * that build's ALM against the API. The SPA's own bundle exposes no handle to its facade.
 */
async function bundleRehearsalRuntime(build: RehearsalBuild): Promise<string> {
    const result = await esbuild({
        absWorkingDir: build.root,
        stdin: {
            contents: [
                `export { rallar } from './packages/shared-web/browser/rallar.ts';`,
                `export { getPageBuild } from './packages/shared-web/browser/page-reload/page-build.ts';`
            ].join('\n'),
            resolveDir: build.root,
            loader: 'ts'
        },
        tsconfig: join(build.root, 'tsconfig.json'),
        define: toPageBuildDefine(toBuildEnvironment(build)),
        bundle: true,
        format: 'iife',
        globalName: REHEARSAL_RUNTIME_GLOBAL,
        platform: 'browser',
        target: 'es2022',
        write: false,
        logLevel: 'silent'
    });
    return result.outputFiles[0]!.text;
}

async function startSpa(build: RehearsalBuild): Promise<ChildProcess> {
    const child = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(spaPort), '--strictPort'], {
        cwd: join(build.root, 'apps/rallar-black-box'),
        env: toBaseEnvironment(),
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true
    });
    await waitFor(`${spaBaseUrl}/`, 60_000);
    return child;
}

async function stopSpa(child: ChildProcess): Promise<void> {
    const exited = new Promise((resolveExit) => child.once('exit', resolveExit));
    process.kill(-child.pid!, 'SIGTERM');
    await exited;
}

async function waitFor(url: string, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            if ((await fetch(url)).ok) {
                return;
            }
        }
        catch {
            // Not listening yet.
        }
        await new Promise((resolveWait) => setTimeout(resolveWait, 250));
    }
    throw new Error(`${url} did not answer within ${timeoutMs} ms.`);
}

const BROWSER_TYPES: Readonly<Record<string, BrowserType>> = { chromium, webkit, firefox };
const PASSWORD = 'rehearsal-secret';

/** One browser's open tab of the previous build, and the context whose origin storage it shares. */
interface OldTab {
    readonly browser: string;
    readonly variant: RehearsalVariant;
    readonly context: BrowserContext;
    readonly page: Page;
    readonly connection: RehearsalPageConnection;
    readonly errors: PageErrors;
}

/** The page's console errors and uncaught errors, counted, with the first line of the first of each. */
interface PageErrors {
    consoleErrors: number;
    firstConsoleError: string | null;
    uncaught: number;
    firstUncaught: string | null;
    navigationsAtMs: number[];
}

function observePageErrors(page: Page): PageErrors {
    const errors: PageErrors = {
        consoleErrors: 0,
        firstConsoleError: null,
        uncaught: 0,
        firstUncaught: null,
        navigationsAtMs: []
    };
    page.on('console', (message) => {
        if (message.type() === 'error') {
            errors.consoleErrors += 1;
            errors.firstConsoleError ??= message.text().split('\n')[0]!.slice(0, 300);
        }
    });
    page.on('pageerror', (error) => {
        errors.uncaught += 1;
        errors.firstUncaught ??= String(error).split('\n')[0]!.slice(0, 300);
    });
    page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) {
            errors.navigationsAtMs.push(Date.now());
        }
    });
    return errors;
}

/** The schema id the checkout's own ALM opener stamps, read from its module. */
async function readSchemaId(build: RehearsalBuild): Promise<string> {
    const opener: typeof import('../../../packages/shared/alm/open-indexed-db-admission-database.ts') = await import(
        join(build.root, 'packages/shared/alm/open-indexed-db-admission-database.ts')
    );
    return opener.AL_ADMISSION_SCHEMA_ID;
}

async function readServerBuild(): Promise<PlatformBuild | null> {
    return (await (await fetch(`${apiBaseUrl}/api/time`)).json()).build;
}

async function waitForSignal(page: Page, reason: string, timeoutMs: number): Promise<RehearsalLog> {
    const deadline = Date.now() + timeoutMs;
    let log = await readRehearsalPageLog(page);
    while (!log.signals.some((signal) => (signal as { reason: string; }).reason === reason) && Date.now() < deadline) {
        await new Promise((resolveWait) => setTimeout(resolveWait, 250));
        log = await readRehearsalPageLog(page);
    }
    return log;
}

async function openOldTabs(browser: Browser, name: string, runtime: string): Promise<OldTab[]> {
    const tabs: OldTab[] = [];
    for (const variant of ['other-login', 'same-login'] as const) {
        const context = await browser.newContext();
        const page = await context.newPage();
        const errors = observePageErrors(page);
        await page.goto(`${spaBaseUrl}/`);
        const connection = await connectRehearsalPage(page, {
            runtime,
            apiBaseUrl,
            login: { username: `rehearsal-${name}-${variant}-${crypto.randomUUID().slice(0, 8)}`, password: PASSWORD },
            roomId: undefined
        });
        tabs.push({ browser: name, variant, context, page, connection, errors });
    }
    return tabs;
}

/** A new tab of the new build on the old tab's origin, joining its room: its first open reclaims the database. */
async function openNewTab(tab: OldTab, runtime: string): Promise<RehearsalTabStep> {
    const page = await tab.context.newPage();
    await page.goto(`${spaBaseUrl}/`);
    const login = tab.variant === 'same-login'
        ? 'stored' as const
        : { username: `rehearsal-${tab.browser}-new-${crypto.randomUUID().slice(0, 8)}`, password: PASSWORD };
    await connectRehearsalPage(page, { runtime, apiBaseUrl, login, roomId: tab.connection.roomId });
    const send = await sendRehearsalNote(page, 'new-tab');
    return { browser: tab.browser, variant: tab.variant, send, log: await readRehearsalPageLog(page) };
}

interface RehearsalRun {
    readonly record: AlmUpgradeRehearsalRecord;
    readonly pageErrors: readonly Readonly<{ browser: string; variant: RehearsalVariant; errors: PageErrors; }>[];
}

/** The deploy: stop the previous SPA and API, then start the new build on the same ports and database. */
async function runRehearsal(
    url: string,
    runtimes: Readonly<{ previous: string; next: string; }>
): Promise<RehearsalRun> {
    let api = startApi(previous, url, 'previous');
    await api.startup;
    let spa = await startSpa(previous);
    const browsers: Browser[] = [];
    try {
        const previousServerBuild = await readServerBuild();
        const tabs: OldTab[] = [];
        for (const name of options.browsers!.split(',')) {
            const browser = await BROWSER_TYPES[name]!.launch();
            browsers.push(browser);
            tabs.push(...await openOldTabs(browser, name, runtimes.previous));
        }
        const beforeDeploy = await Promise.all(tabs.map(async (tab) => ({
            browser: tab.browser,
            variant: tab.variant,
            send: await sendRehearsalNote(tab.page, 'before-deploy'),
            log: await readRehearsalPageLog(tab.page)
        })));

        const stopStartedAtMs = Date.now();
        await stopSpa(spa);
        await stopManagedApiServer(api.child, 'graceful');
        await api.streamsDrained;
        api = startApi(next, url, 'new');
        await api.startup;
        spa = await startSpa(next);
        const newBuildServingAtMs = Date.now();
        const newServerBuild = await readServerBuild();

        const afterDeploy = await Promise.all(tabs.map(async (tab) => {
            const log = await waitForSignal(tab.page, 'server-build-newer', SIGNAL_WAIT_MS);
            const send = await sendRehearsalNote(tab.page, 'after-deploy-before-new-tab');
            return { browser: tab.browser, variant: tab.variant, log, send };
        }));
        const newTabs: RehearsalTabStep[] = [];
        for (const tab of tabs) {
            newTabs.push(await openNewTab(tab, runtimes.next));
        }
        const oldTabsAfterReclaim = await Promise.all(tabs.map(async (tab) => {
            const send = await sendRehearsalNote(tab.page, 'old-tab-after-reclaim');
            const log = await waitForSignal(tab.page, 'storage-reclaimed', RECLAIM_SIGNAL_WAIT_MS);
            const navigationsAfterDeploy = tab.errors.navigationsAtMs.filter((at) => at >= stopStartedAtMs).length;
            return { browser: tab.browser, variant: tab.variant, send, log, navigationsAfterDeploy };
        }));
        return {
            record: {
                previous: { id: previous.id, committedAtEpochMs: previous.committedAtEpochMs },
                next: { id: next.id, committedAtEpochMs: next.committedAtEpochMs },
                previousSchemaId: schemaIds.previous,
                nextSchemaId: schemaIds.next,
                previousServerBuild,
                newServerBuild,
                deploy: { stopStartedAtMs, newBuildServingAtMs, downMs: newBuildServingAtMs - stopStartedAtMs },
                beforeDeploy,
                afterDeploy,
                newTabs,
                oldTabsAfterReclaim
            },
            pageErrors: tabs.map((tab) => ({ browser: tab.browser, variant: tab.variant, errors: tab.errors }))
        };
    }
    finally {
        await Promise.allSettled(browsers.map((browser) => browser.close()));
        await stopSpa(spa);
        await stopManagedApiServer(api.child, 'graceful');
        await api.streamsDrained;
    }
}

/** How long the script waits for each signal before it records its absence; a bound of the script, not of ALM. */
const SIGNAL_WAIT_MS = 90_000;
const RECLAIM_SIGNAL_WAIT_MS = 10_000;

const schemaIds = { previous: await readSchemaId(previous), next: await readSchemaId(next) };
assert.notEqual(schemaIds.previous, schemaIds.next, 'The new build must bump AL_ADMISSION_SCHEMA_ID.');
buildSpa(previous);
buildSpa(next);
const runtimes = { previous: await bundleRehearsalRuntime(previous), next: await bundleRehearsalRuntime(next) };
const run = await withManagedPostgresRunDatabase(databaseUrl, 'alm-upgrade-rehearsal', async (url) => {
    await migrate(previous, url);
    return await runRehearsal(url, runtimes);
});
const checks = computeAlmUpgradeRehearsalChecks(run.record);
const recordPath = join(artifactDir, 'rehearsal.json');
await writeFile(recordPath, JSON.stringify({ ...run, checks }, null, 2));
for (const check of checks) {
    console.log(
        `${check.passed ? 'PASS' : 'FAIL'} ${check.id}${check.failures.length ? `: ${check.failures.join(', ')}` : ''}`
    );
}
console.log(
    `${checks.filter((check) => check.passed).length} of ${checks.length} checks passed; record: ${recordPath}`
);
process.exitCode = checks.every((check) => check.passed) ? 0 : 1;
