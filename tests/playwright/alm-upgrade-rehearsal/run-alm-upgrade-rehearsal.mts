/**
 * The upgrade rule's rehearsal (G5, D1116 Q5): two local builds against one PostgreSQL database. `--previous` is a
 * checkout of a `main` commit that holds #1205; `--new` is a later commit on top of it that also changes
 * `AL_ADMISSION_SCHEMA_ID`, made for the rehearsal and never merged. Each checkout needs its own `npm ci`. The script
 * builds both SPAs, serves the previous API and SPA, opens tabs in each browser, stops both, migrates the database with
 * the new build and starts it on the same ports and database, then records what the open tabs and a new tab state.
 * Usage:
 * `DATABASE_URL=postgres://app:app@localhost:5432/appdb npm run rehearse:alm-upgrade -- --previous=<dir> --new=<dir>`
 * (`--browsers` defaults to `chromium,webkit,firefox`).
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
import { closeSync, existsSync, openSync, realpathSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { createFullStackApiProfileEnvironment } from '../../../apps/rallar-black-box/playwright-full-stack-api-server.ts';
import { waitForManagedApiReady } from '../../../packages/shared-test/black-box-runner/managed-api/api-v1-managed-api-readiness.mts';
import { withManagedPostgresRunDatabase } from '../../../packages/shared-test/black-box-runner/managed-api/api-v1-managed-postgres-run-database.mts';
import {
    startManagedApiServer,
    stopManagedApiServer,
    type ManagedApiServer
} from '../../../packages/shared-test/black-box-runner/managed-api/api-v1-managed-process-lifecycle.mts';
import { createManagedReplicaLinkEnvironment } from '../../../packages/shared-test/black-box-runner/managed-api/create-managed-replica-link-environment.mts';
import { toPageBuildDefine } from '../../../packages/shared-web/browser/page-reload/page-build.ts';
import type { PlatformBuild, ServerTimeResponse } from '../../../packages/shared/api/api-config.ts';

import {
    connectRehearsalPage,
    readRehearsalPageLog,
    REHEARSAL_RUNTIME_GLOBAL,
    sendRehearsalNote,
    type RehearsalPageConnection
} from './alm-upgrade-rehearsal-page.ts';
import {
    computeAlmUpgradeRehearsalChecks,
    REHEARSAL_VARIANTS,
    type AlmUpgradeRehearsalRecord,
    type RehearsalLog,
    type RehearsalOldTabEnd,
    type RehearsalSignal,
    type RehearsalTabStep,
    type RehearsalVariant
} from './compute-alm-upgrade-rehearsal-checks.ts';
import {
    computeRehearsalInterruptStep,
    REHEARSAL_INTERRUPT_EXIT_CODES,
    RehearsalInterrupted,
    toRehearsalInterruptedStart,
    type RehearsalInterruptSignal
} from './rehearsal-interrupt.ts';

/** One checkout the rehearsal serves: its root, and the build it states, read from its HEAD commit. */
/** One string per build of the pair, such as its checkout root or schema id. */
type RehearsalPair = Readonly<{ previous: string; next: string; }>;

interface RehearsalBuild extends PlatformBuild {
    readonly root: string;
}

/** Where the run serves and what it opens, from its arguments and environment. */
interface RehearsalServing {
    readonly databaseUrl: string;
    readonly browsers: readonly string[];
    readonly apiPort: number;
    readonly spaPort: number;
    readonly apiBaseUrl: string;
    readonly spaBaseUrl: string;
    readonly artifactDir: string;
}

/** Both checkouts' builds, their schema ids, and each build's bundled browser runtime. */
interface RehearsalBuilds {
    readonly previous: RehearsalBuild;
    readonly next: RehearsalBuild;
    readonly schemaIds: RehearsalPair;
    readonly runtimes: RehearsalPair;
}

/** Everything one run uses: where it serves and the two builds it serves. */
interface RehearsalRunInput extends RehearsalServing, RehearsalBuilds {}

/**
 * Every process and browser the run started, so a failed step or an interrupt still stops each of them, and the
 * signal that interrupted the run, after which nothing new starts.
 */
interface RehearsalProcesses {
    readonly apis: ManagedApiServer[];
    readonly spas: ChildProcess[];
    readonly browsers: Browser[];
    interruptedBy: RehearsalInterruptSignal | null;
}

const BROWSER_TYPES: ReadonlyMap<string, BrowserType> = new Map([
    ['chromium', chromium],
    ['webkit', webkit],
    ['firefox', firefox]
]);
const PASSWORD = 'rehearsal-secret';
/** How long the script waits for each signal before it records its absence; a bound of the script, not of ALM. */
const SIGNAL_WAIT_MS = 90_000;
const RECLAIM_SIGNAL_WAIT_MS = 10_000;
/** How long the script keeps listening after storage-reclaimed, so a second one would be recorded. */
const RECLAIM_SETTLE_MS = 1_000;
const START_TIMEOUT_MS = 60_000;
const SPA_STOP_BOUND_MS = 5_000;
const SPA_PROBE_BOUND_MS = 2_000;

function readBuild(root: string): RehearsalBuild {
    const real = realpathSync(root);
    const [id, committedAtSeconds] = execFileSync('git', ['-C', real, 'log', '-1', '--format=%H %ct'], {
        encoding: 'utf8'
    }).trim().split(' ');
    return { root: real, id: id!, committedAtEpochMs: Number(committedAtSeconds) * 1000 };
}

function toBrowserNames(value: string): readonly string[] {
    const names = value.split(',').map((name) => name.trim()).filter((name) => name !== '');
    const unsupported = names.filter((name) => !BROWSER_TYPES.has(name));
    assert.ok(names.length > 0, 'Pass at least one browser in --browsers.');
    assert.ok(
        unsupported.length === 0,
        `Unsupported --browsers ${unsupported.join(', ')}; choose from ${[...BROWSER_TYPES.keys()].join(', ')}.`
    );
    assert.equal(new Set(names).size, names.length, 'Name each browser in --browsers once.');
    return names;
}

function toBuildEnvironment(build: RehearsalBuild): Record<string, string> {
    return { RALLAR_BUILD_ID: build.id, RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: String(build.committedAtEpochMs) };
}

function readBaseEnvironment(): Record<string, string> {
    return Object.fromEntries(
        ['PATH', 'HOME', 'TMPDIR', 'LANG'].flatMap((name) =>
            process.env[name] === undefined ? [] : [[name, process.env[name]!]]
        )
    );
}

function writeDatabaseMigrations(build: RehearsalBuild, url: string): void {
    execFileSync('npm', ['run', 'db:migrate'], {
        cwd: build.root,
        env: { ...readBaseEnvironment(), DATABASE_URL: url },
        stdio: ['ignore', 'ignore', 'inherit']
    });
}

/** Registers the API with the run before it waits on its readiness, which rejects if the API dies first. */
async function startApi(
    input: RehearsalRunInput,
    processes: RehearsalProcesses,
    serving: Readonly<{ build: RehearsalBuild; url: string; label: string; }>
): Promise<ManagedApiServer> {
    refuseStartWhenInterrupted(processes, `the ${serving.label} API`);
    const logPath = join(input.artifactDir, `api-${serving.label}.log`);
    const api = startManagedApiServer(['bun', '--no-env-file', 'run', 'apps/api-v1/src/main.ts'], {
        port: input.apiPort,
        logPath,
        env: {
            ...readBaseEnvironment(),
            ...createFullStackApiProfileEnvironment(),
            ...toBuildEnvironment(serving.build),
            DATABASE_URL: serving.url,
            RALLAR_SQL_BACKEND: 'postgres',
            RALLAR_PGLITE_SCHEMA_INIT: 'disabled',
            RALLAR_DB_PUBSUB: 'postgres',
            ...createManagedReplicaLinkEnvironment(input.artifactDir, process.env)(input.apiPort),
            CORS_ORIGINS: input.spaBaseUrl,
            PORT: String(input.apiPort),
            RALLAR_API_BASE_URL: input.apiBaseUrl,
            RALLAR_WS_BASE_URL: input.apiBaseUrl.replace(/^http/, 'ws')
        }
    }, serving.build.root);
    processes.apis.push(api);
    await waitForManagedApiReady({
        baseUrl: input.apiBaseUrl,
        logPath,
        childStatus: api.child.status,
        startup: api.startup,
        streamsDrained: api.streamsDrained,
        timeoutMs: START_TIMEOUT_MS
    });
    return api;
}

async function stopApi(api: ManagedApiServer): Promise<void> {
    await stopManagedApiServer(api.child, 'graceful');
    await api.streamsDrained;
}

/** The SPA as a deploy builds it: `vite build` with the build's two values, served from its output. */
function buildSpa(build: RehearsalBuild): void {
    execFileSync('npx', ['vite', 'build', '--logLevel', 'warn'], {
        cwd: join(build.root, 'apps/rallar-black-box'),
        env: { ...readBaseEnvironment(), ...toBuildEnvironment(build) },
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
        alias: await readPageBundleAlias(build),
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

/** What the build's own pages replace; a build from before D1364 replaces nothing. */
async function readPageBundleAlias(build: RehearsalBuild): Promise<Record<string, string>> {
    const aliasFile = join(build.root, 'packages/shared-web/page-bundle/page-bundle-alias.ts');
    if (!existsSync(aliasFile)) {
        return {};
    }
    const owner: typeof import('../../../packages/shared-web/page-bundle/page-bundle-alias.ts') = await import(
        aliasFile
    );
    return { ...owner.pageBundleAlias };
}

/** `vite preview` in its own process group, logged to `spa-<label>.log`, registered with the run before it waits. */
async function startSpa(
    input: RehearsalRunInput,
    processes: RehearsalProcesses,
    serving: Readonly<{ build: RehearsalBuild; label: string; }>
): Promise<ChildProcess> {
    refuseStartWhenInterrupted(processes, `the ${serving.label} SPA`);
    const log = openSync(join(input.artifactDir, `spa-${serving.label}.log`), 'a');
    const args = ['vite', 'preview', '--host', '127.0.0.1', '--port', String(input.spaPort), '--strictPort'];
    const child = spawn('npx', args, {
        cwd: join(serving.build.root, 'apps/rallar-black-box'),
        env: readBaseEnvironment(),
        stdio: ['ignore', log, log],
        detached: true
    });
    closeSync(log);
    processes.spas.push(child);
    await waitForSpa(child, `${input.spaBaseUrl}/`);
    return child;
}

function isExited(child: ChildProcess): boolean {
    return child.exitCode !== null || child.signalCode !== null;
}

/** Stops the SPA's process group; a child that already exited, or a group already gone, needs nothing. */
async function stopSpa(child: ChildProcess): Promise<void> {
    if (child.pid === undefined || isExited(child)) {
        return;
    }
    const exited = new Promise<void>((resolveExit) => child.once('exit', () => resolveExit()));
    if (!signalSpaGroup(child.pid, 'SIGTERM')) {
        return;
    }
    const bound = Promise.withResolvers<boolean>();
    const timer = setTimeout(() => bound.resolve(false), SPA_STOP_BOUND_MS);
    const stopped = await Promise.race([exited.then(() => true), bound.promise]);
    clearTimeout(timer);
    if (!stopped && signalSpaGroup(child.pid, 'SIGKILL')) {
        await exited;
    }
}

/** False when the group no longer exists. */
function signalSpaGroup(pid: number, signal: NodeJS.Signals): boolean {
    try {
        process.kill(-pid, signal);
        return true;
    }
    catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ESRCH') {
            return false;
        }
        throw error;
    }
}

async function waitForSpa(child: ChildProcess, url: string): Promise<void> {
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
        assert.ok(!isExited(child), `vite preview exited before ${url} answered; see its spa-*.log.`);
        try {
            if ((await fetch(url, { signal: AbortSignal.timeout(SPA_PROBE_BOUND_MS) })).ok) {
                return;
            }
        }
        catch {
            // Not listening yet, or no answer within the probe's bound.
        }
        await sleep(250);
    }
    throw new Error(`${url} did not answer within ${START_TIMEOUT_MS} ms.`);
}

/** Stops each browser, SPA and API on its own, so one failed stop does not leave the others running. */
async function stopRehearsalProcesses(processes: RehearsalProcesses): Promise<void> {
    const results = await Promise.allSettled([
        ...processes.browsers.map((browser) => browser.close()),
        ...processes.spas.map((spa) => stopSpa(spa)),
        ...processes.apis.map((api) => stopApi(api))
    ]);
    for (const result of results) {
        if (result.status === 'rejected') {
            console.error(`A rehearsal process did not stop cleanly: ${String(result.reason)}`);
        }
    }
}

/**
 * A detached `vite preview` survives the script's own interrupt, so the first signal marks the run interrupted and
 * stops what it started; the main flow then refuses each new start and unwinds through its finally blocks, so the
 * run's database is dropped. A second signal kills what is left, and the run still unwinds and drops its database.
 */
function initInterruptStop(processes: RehearsalProcesses): void {
    for (const signal of Object.keys(REHEARSAL_INTERRUPT_EXIT_CODES) as RehearsalInterruptSignal[]) {
        process.on(signal, () => {
            const { interruptedBy, step } = computeRehearsalInterruptStep(processes.interruptedBy, signal);
            processes.interruptedBy = interruptedBy;
            if (step === 'stop') {
                console.error(`${signal}: stopping what the rehearsal started; send it again to kill what is left.`);
                void stopRehearsalProcesses(processes);
                return;
            }
            console.error(`${signal}: killing what the rehearsal started; the run database is still dropped.`);
            killRehearsalProcesses(processes);
        });
    }
}

/**
 * A second interrupt: kills every SPA group and API at once, so the run unwinds without waiting on a stop bound.
 * Browsers are left to the first stop's `close()`.
 */
function killRehearsalProcesses(processes: RehearsalProcesses): void {
    for (const spa of processes.spas) {
        if (spa.pid !== undefined && !isExited(spa)) {
            signalSpaGroup(spa.pid, 'SIGKILL');
        }
    }
    for (const api of processes.apis) {
        api.child.kill('SIGKILL');
    }
}

function refuseStartWhenInterrupted(processes: RehearsalProcesses, what: string): void {
    const refusal = toRehearsalInterruptedStart(processes.interruptedBy, what);
    if (refusal !== null) {
        throw refusal;
    }
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolveWait) => setTimeout(resolveWait, ms));
}

/** One browser's open tab of the previous build, and the context whose origin storage it shares. */
interface OldTab {
    readonly browser: string;
    readonly variant: RehearsalVariant;
    readonly context: BrowserContext;
    readonly page: Page;
    readonly connection: RehearsalPageConnection;
    readonly errors: PageErrors;
}

/**
 * The page's console errors and uncaught errors, counted, with the first line of the first of each, and when each of
 * its page loads fired (a reload is one; a same-document navigation is none).
 */
interface PageErrors {
    consoleErrors: number;
    firstConsoleError: string | null;
    uncaught: number;
    firstUncaught: string | null;
    loadsAtMs: number[];
}

function observePageErrors(page: Page): PageErrors {
    const errors: PageErrors = {
        consoleErrors: 0,
        firstConsoleError: null,
        uncaught: 0,
        firstUncaught: null,
        loadsAtMs: []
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
    page.on('load', () => {
        errors.loadsAtMs.push(Date.now());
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

async function readServerBuild(apiBaseUrl: string): Promise<PlatformBuild | null> {
    const reply: ServerTimeResponse = await (await fetch(`${apiBaseUrl}/api/time`)).json();
    return reply.build;
}

/** The page's log once it holds the signal, or at the deadline without it; null once the page lost its probe. */
async function waitForSignal(
    page: Page,
    reason: RehearsalSignal['reason'],
    timeoutMs: number
): Promise<RehearsalLog | null> {
    const deadline = Date.now() + timeoutMs;
    let log = await readRehearsalPageLog(page);
    while (log !== null && !log.signals.some((signal) => signal.reason === reason) && Date.now() < deadline) {
        await sleep(250);
        log = await readRehearsalPageLog(page);
    }
    return log;
}

async function openOldTabs(input: RehearsalRunInput, browser: Browser, name: string): Promise<OldTab[]> {
    const tabs: OldTab[] = [];
    for (const variant of REHEARSAL_VARIANTS) {
        const context = await browser.newContext();
        const page = await context.newPage();
        const errors = observePageErrors(page);
        await page.goto(`${input.spaBaseUrl}/`);
        const connection = await connectRehearsalPage(page, {
            runtime: input.runtimes.previous,
            apiBaseUrl: input.apiBaseUrl,
            login: { username: `rehearsal-${name}-${variant}-${crypto.randomUUID().slice(0, 8)}`, password: PASSWORD },
            roomId: undefined
        });
        tabs.push({ browser: name, variant, context, page, connection, errors });
    }
    return tabs;
}

/** A new tab of the new build on the old tab's origin, joining its room: its first open reclaims the database. */
async function openNewTab(input: RehearsalRunInput, tab: OldTab): Promise<RehearsalTabStep> {
    const page = await tab.context.newPage();
    await page.goto(`${input.spaBaseUrl}/`);
    const login = tab.variant === 'same-login'
        ? 'stored'
        : { username: `rehearsal-${tab.browser}-new-${crypto.randomUUID().slice(0, 8)}`, password: PASSWORD };
    await connectRehearsalPage(page, {
        runtime: input.runtimes.next,
        apiBaseUrl: input.apiBaseUrl,
        login,
        roomId: tab.connection.roomId
    });
    const send = await sendRehearsalNote(page, 'new-tab');
    return { browser: tab.browser, variant: tab.variant, send, log: await readRehearsalPageLog(page) };
}

interface RehearsalRun {
    readonly record: AlmUpgradeRehearsalRecord;
    readonly pageErrors: readonly Readonly<{ browser: string; variant: RehearsalVariant; errors: PageErrors; }>[];
}

/** Phase one: each browser's two tabs of the previous build, and the note each sends before the deploy. */
async function openTabsAndSend(
    input: RehearsalRunInput,
    processes: RehearsalProcesses
): Promise<Readonly<{ tabs: readonly OldTab[]; beforeDeploy: readonly RehearsalTabStep[]; }>> {
    const tabs: OldTab[] = [];
    for (const name of input.browsers) {
        refuseStartWhenInterrupted(processes, name);
        // The script's own interrupt stop closes each browser; Playwright's own handlers would race it.
        const browser = await BROWSER_TYPES.get(name)!.launch({
            handleSIGINT: false,
            handleSIGTERM: false,
            handleSIGHUP: false
        });
        processes.browsers.push(browser);
        tabs.push(...await openOldTabs(input, browser, name));
    }
    const beforeDeploy = await Promise.all(tabs.map(async (tab) => ({
        browser: tab.browser,
        variant: tab.variant,
        send: await sendRehearsalNote(tab.page, 'before-deploy'),
        log: await readRehearsalPageLog(tab.page)
    })));
    return { tabs, beforeDeploy };
}

/**
 * Phase two, the deploy: stop the previous SPA and API, migrate the database with the new build, then start the new
 * build on the same ports and database.
 */
async function deployNext(
    input: RehearsalRunInput,
    processes: RehearsalProcesses,
    serving: Readonly<{ url: string; api: ManagedApiServer; spa: ChildProcess; }>
): Promise<AlmUpgradeRehearsalRecord['deploy']> {
    const stopStartedAtMs = Date.now();
    await stopSpa(serving.spa);
    await stopApi(serving.api);
    writeDatabaseMigrations(input.next, serving.url);
    await startApi(input, processes, { build: input.next, url: serving.url, label: 'new' });
    await startSpa(input, processes, { build: input.next, label: 'new' });
    const newBuildServingAtMs = Date.now();
    return { stopStartedAtMs, newBuildServingAtMs, downMs: newBuildServingAtMs - stopStartedAtMs };
}

/** Phase three: what the open tabs state after the deploy, what a new tab states, and what the old tabs state then. */
async function observeAfterDeploy(
    input: RehearsalRunInput,
    tabs: readonly OldTab[],
    stopStartedAtMs: number
): Promise<Pick<AlmUpgradeRehearsalRecord, 'afterDeploy' | 'newTabs' | 'oldTabsAfterReclaim'>> {
    const afterDeploy = await Promise.all(tabs.map(async (tab) => {
        const log = await waitForSignal(tab.page, 'server-build-newer', SIGNAL_WAIT_MS);
        const send = await sendRehearsalNote(tab.page, 'after-deploy-before-new-tab');
        return { browser: tab.browser, variant: tab.variant, log, send };
    }));
    const newTabs: RehearsalTabStep[] = [];
    for (const tab of tabs) {
        newTabs.push(await openNewTab(input, tab));
    }
    const oldTabsAfterReclaim = await Promise.all(tabs.map((tab) => observeOldTabAfterReclaim(tab, stopStartedAtMs)));
    return { afterDeploy, newTabs, oldTabsAfterReclaim };
}

/** Reads the log once more after a settle, so a second storage-reclaimed signal is in the record. */
async function observeOldTabAfterReclaim(tab: OldTab, stopStartedAtMs: number): Promise<RehearsalOldTabEnd> {
    const send = await sendRehearsalNote(tab.page, 'old-tab-after-reclaim');
    await waitForSignal(tab.page, 'storage-reclaimed', RECLAIM_SIGNAL_WAIT_MS);
    await sleep(RECLAIM_SETTLE_MS);
    const log = await readRehearsalPageLog(tab.page);
    const loadsAfterDeploy = tab.errors.loadsAtMs.filter((at) => at >= stopStartedAtMs).length;
    return { browser: tab.browser, variant: tab.variant, send, log, loadsAfterDeploy };
}

async function runRehearsal(
    input: RehearsalRunInput,
    processes: RehearsalProcesses,
    url: string
): Promise<RehearsalRun> {
    try {
        const api = await startApi(input, processes, { build: input.previous, url, label: 'previous' });
        const spa = await startSpa(input, processes, { build: input.previous, label: 'previous' });
        const previousServerBuild = await readServerBuild(input.apiBaseUrl);
        const { tabs, beforeDeploy } = await openTabsAndSend(input, processes);
        const deploy = await deployNext(input, processes, { url, api, spa });
        const newServerBuild = await readServerBuild(input.apiBaseUrl);
        const observed = await observeAfterDeploy(input, tabs, deploy.stopStartedAtMs);
        return {
            record: {
                browsers: input.browsers,
                previous: { id: input.previous.id, committedAtEpochMs: input.previous.committedAtEpochMs },
                next: { id: input.next.id, committedAtEpochMs: input.next.committedAtEpochMs },
                previousSchemaId: input.schemaIds.previous,
                nextSchemaId: input.schemaIds.next,
                previousServerBuild,
                newServerBuild,
                deploy,
                beforeDeploy,
                ...observed
            },
            pageErrors: tabs.map((tab) => ({ browser: tab.browser, variant: tab.variant, errors: tab.errors }))
        };
    }
    finally {
        await stopRehearsalProcesses(processes);
    }
}

/**
 * The run's serving and the two checkout roots from its arguments and environment, refused before anything is built
 * or started when it cannot run.
 */
/**
 * `--same-schema` runs a deploy that keeps `AL_ADMISSION_SCHEMA_ID`, as a real release mostly does: the record then
 * shows what the new build does with the previous build's stored rows, and the reclaim checks fail by design.
 */
function readRunOptions(): Readonly<{ serving: RehearsalServing; roots: RehearsalPair; sameSchema: boolean; }> {
    const { values: options } = parseArgs({
        options: {
            previous: { type: 'string' },
            new: { type: 'string' },
            'api-port': { type: 'string', default: '19690' },
            'spa-port': { type: 'string', default: '19691' },
            'artifact-dir': { type: 'string', default: 'tmp/alm-upgrade-rehearsal' },
            browsers: { type: 'string', default: 'chromium,webkit,firefox' },
            'same-schema': { type: 'boolean', default: false }
        }
    });
    assert.ok(options.previous && options.new, 'Pass --previous=<checkout> and --new=<checkout>.');
    const browsers = toBrowserNames(options.browsers);
    const databaseUrl = process.env.DATABASE_URL;
    assert.ok(databaseUrl, 'Export DATABASE_URL, a PostgreSQL server the rehearsal creates its own database on.');
    const apiPort = Number(options['api-port']);
    const spaPort = Number(options['spa-port']);
    const artifactDir = resolve(options['artifact-dir'], new Date().toISOString().replaceAll(':', '-'));
    return {
        serving: {
            databaseUrl,
            browsers,
            apiPort,
            spaPort,
            apiBaseUrl: `http://127.0.0.1:${apiPort}`,
            spaBaseUrl: `http://127.0.0.1:${spaPort}`,
            artifactDir
        },
        roots: { previous: options.previous, next: options.new },
        sameSchema: options['same-schema']
    };
}

/**
 * Both checkouts' builds and schema ids, refused before any build when the new build is not later or keeps the schema
 * id; then each SPA built and each browser runtime bundled.
 */
async function createRehearsalBuilds(roots: RehearsalPair, sameSchema: boolean): Promise<RehearsalBuilds> {
    const previous = readBuild(roots.previous);
    const next = readBuild(roots.next);
    assert.ok(
        next.committedAtEpochMs > previous.committedAtEpochMs,
        'The new build must be committed after the previous.'
    );
    const schemaIds = { previous: await readSchemaId(previous), next: await readSchemaId(next) };
    if (sameSchema) {
        assert.equal(schemaIds.previous, schemaIds.next, 'With --same-schema both builds keep AL_ADMISSION_SCHEMA_ID.');
    }
    else {
        assert.notEqual(schemaIds.previous, schemaIds.next, 'The new build must bump AL_ADMISSION_SCHEMA_ID.');
    }
    buildSpa(previous);
    buildSpa(next);
    const runtimes = { previous: await bundleRehearsalRuntime(previous), next: await bundleRehearsalRuntime(next) };
    return { previous, next, schemaIds, runtimes };
}

/** Writes the record and its checks, prints each check, and sets the exit code from them. */
async function writeRehearsalRecord(input: RehearsalRunInput, run: RehearsalRun): Promise<void> {
    const checks = computeAlmUpgradeRehearsalChecks(run.record);
    const recordPath = join(input.artifactDir, 'rehearsal.json');
    await writeFile(recordPath, JSON.stringify({ ...run, checks }, null, 2));
    for (const check of checks) {
        const failures = check.failures.length ? `: ${check.failures.join(', ')}` : '';
        console.log(`${check.passed ? 'PASS' : 'FAIL'} ${check.id}${failures}`);
    }
    console.log(
        `${checks.filter((check) => check.passed).length} of ${checks.length} checks passed; record: ${recordPath}`
    );
    process.exitCode = checks.every((check) => check.passed) ? 0 : 1;
}

const options = readRunOptions();
const input: RehearsalRunInput = {
    ...options.serving,
    ...await createRehearsalBuilds(options.roots, options.sameSchema)
};
await mkdir(input.artifactDir, { recursive: true });
const processes: RehearsalProcesses = { apis: [], spas: [], browsers: [], interruptedBy: null };
initInterruptStop(processes);
try {
    const run = await withManagedPostgresRunDatabase(input.databaseUrl, 'alm-upgrade-rehearsal', async (url) => {
        refuseStartWhenInterrupted(processes, 'the previous migration');
        writeDatabaseMigrations(input.previous, url);
        return await runRehearsal(input, processes, url);
    });
    if (processes.interruptedBy === null) {
        await writeRehearsalRecord(input, run);
    }
}
catch (error) {
    if (processes.interruptedBy === null) {
        throw error;
    }
    if (!(error instanceof RehearsalInterrupted)) {
        console.error(`Failure while interrupted: ${String(error)}`);
    }
}
if (processes.interruptedBy !== null) {
    console.error(`Interrupted by ${processes.interruptedBy}; no record written. Logs: ${input.artifactDir}`);
    process.exitCode = REHEARSAL_INTERRUPT_EXIT_CODES[processes.interruptedBy];
}
