import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus } from 'node:os';
import path from 'node:path';

import { chromium, type Browser, type CDPSession, type Page } from 'playwright';

import {
    createManagedReplicaLinkEnvironment
} from '../../../packages/shared-test/black-box-runner/managed-api/create-managed-replica-link-environment.mts';
import type { Carrier, Stream } from './page.ts';
import {
    closePlayerNetworks,
    cutServerSocket,
    endSilence,
    HOST_ADDRESS,
    openPlayerNetworks,
    readPathBytes,
    restorePath,
    silencePath,
    toNamespace,
    weakenPath
} from './player-networks.ts';
import { readBuildCommit } from './read-build-commit.ts';

/**
 * One run of the full connection trial: players settle on a good network, then the weak ones' whole paths are capped, then freed.
 * Usage: tsx run-full-connection.ts <output file> '<run as JSON>'
 */
export interface TrialRun {
    readonly lane: number;
    readonly players: number;
    /** The players whose whole path is weak in the bad phase. */
    readonly weak: readonly number[];
    readonly bytesPerSecond: number;
    readonly queueMs: number;
    /** The share of the weak player's packets lost each way in the bad phase. */
    readonly lossShare?: number;
    /** Only what the weak player sends is capped; without it both directions are. */
    readonly isUploadOnly?: boolean;
    /** Keeps every packet between the first weak player and the server beside the output, for `read-wire-frames.ts`. */
    readonly isCaptured?: boolean;
    readonly carrier: Carrier;
    readonly streams: readonly Stream[];
    /** The players that send; every player receives. */
    readonly senders: readonly number[];
    readonly settledMs: number;
    readonly badMs: number;
    readonly recoveryMs: number;
    /** The trial's rule, put on every page as `__trial`. */
    readonly rule: Readonly<{ ackTimeoutMs?: number; noSecondCopy?: boolean; }>;
    /** Settings of the server beside the trial's own, for a way or a condition. */
    readonly serverEnvironment?: Readonly<Record<string, string>>;
    readonly label: string;
    /** This often in the bad phase a player's network is silent for `silentMs`, and then its connections end. */
    readonly cutSocket?: Readonly<{ player: number; everyMs: number; silentMs: number; }>;
    /** The cut player's application offers this many `command`s at once whenever its WebSocket opens again. */
    readonly burstOnOpen?: number;
    /** A page whose processor is slowed this many times in the bad phase. */
    readonly slowPage?: Readonly<{ player: number; times: number; }>;
}

const REPOSITORY = path.resolve(import.meta.dirname, '../../..');
/** The commit whose server runs, with a mark when product files differ from it. */
const COMMIT = readBuildCommit(REPOSITORY);
const DIST = process.env.TRIAL_DIST!;
const DATABASE = 'postgresql://app:app@localhost:5432';
const BROWSER = '/opt/pw-browsers/chromium_headless_shell';

const [output, text] = process.argv.slice(2);
const run = JSON.parse(text!) as TrialRun;
const { lane } = run;
const apiPort = 18100 + lane;
const pagePort = 5200 + lane;
const apiBaseUrl = `http://localhost:${apiPort}`;
const pageBaseUrl = `http://localhost:${pagePort}`;
const runId = `${lane}-${Date.now().toString(36)}`;
const databaseName = `trial_${lane}_${Date.now()}`;

mkdirSync(path.dirname(output!), { recursive: true });
psql(`create database ${databaseName} template trial_template`);
openPlayerNetworks(lane, run.players);
const pageServer = servePages();
const api = startApi();
const capture = run.isCaptured ? startCapture() : undefined;
const browsers: Browser[] = [];
let slowSession: CDPSession | undefined;
try {
    await waitForApi();
    const pages: Page[] = [];
    for (let player = 0; player < run.players; player += 1) {
        const page = await openPlayer(player);
        pages.push(page);
    }
    const sessions: { sessionId: string; clientId: string; accessToken: string; }[] = [];
    const groupId = `trial-${runId}`;
    for (const [player, page] of pages.entries()) {
        sessions.push(
            await page.evaluate((input) => window.trial.join(input), {
                apiBaseUrl,
                name: `p${player}-${runId}`,
                groupId,
                role: player === 0 ? 'owner' as const : 'member' as const,
                carrier: run.carrier
            })
        );
    }
    await Promise.all(pages.map((page) => page.evaluate(() => window.trial.openRoom())));
    await sleep(4000);
    const readyPeers = await Promise.all(pages.map((page) => page.evaluate(() => window.trial.readyPeers())));

    const startAt = Date.now() + 1000;
    const badAt = startAt + run.settledMs;
    const goodAt = badAt + run.badMs;
    const endAt = goodAt + run.recoveryMs;
    await Promise.all(
        pages.map((page, player) =>
            page.evaluate((plan) => window.trial.stream(plan), {
                streams: run.senders.includes(player) ? run.streams : [],
                burstOnOpen: run.cutSocket?.player === player ? run.burstOnOpen ?? 0 : 0,
                startAt,
                endAt
            })
        )
    );
    const observer = [...pages.keys()].find((player) => !run.weak.includes(player)) ?? 0;
    const readings = startRosterReadings(groupId, sessions[observer]!);
    await sleepUntil(badAt);
    const weakPath = {
        bytesPerSecond: run.bytesPerSecond,
        queueMs: run.queueMs,
        lossShare: run.lossShare ?? 0,
        isUploadOnly: run.isUploadOnly ?? false
    };
    run.weak.forEach((player) => weakenPath(toNamespace(lane, player), weakPath));
    const bytesBefore = pages.map((_, player) => readPathBytes(toNamespace(lane, player)));
    const badStartedAt = Date.now();
    const processorBefore = readProcessor();
    await slowPage(run.slowPage?.times ?? 1);
    const cuts = startSocketCuts();
    await sleepUntil(goodAt);
    clearInterval(cuts);
    const bytesAfter = pages.map((_, player) => readPathBytes(toNamespace(lane, player)));
    const badEndedAt = Date.now();
    const processorAfter = readProcessor();
    await slowPage(1);
    run.weak.forEach((player) => restorePath(toNamespace(lane, player)));
    // The last commands get their time to end.
    await sleepUntil(endAt + 5000);
    const logs = await Promise.all(pages.map((page) => page.evaluate(() => window.trial.read())));
    writeFileSync(
        output!,
        JSON.stringify({
            run,
            commit: COMMIT,
            startAt,
            badStartedAt,
            badEndedAt,
            endAt,
            readyPeers,
            names: pages.map((_, player) => `p${player}-${runId}`),
            sessionIds: sessions.map(({ sessionId }) => sessionId),
            roster: readings.stop(),
            bytes: bytesAfter.map((after, player) => ({
                up: after.up - bytesBefore[player]!.up,
                down: after.down - bytesBefore[player]!.down
            })),
            processorBusy: 1 -
                (processorAfter.idle - processorBefore.idle) / (processorAfter.total - processorBefore.total),
            logs
        })
    );
    console.log(`recorded ${output} peers=${readyPeers}`);
}
finally {
    await Promise.allSettled(browsers.map((browser) => browser.close()));
    capture?.kill('SIGINT');
    api.kill('SIGTERM');
    pageServer.close();
    await new Promise((resolve) => api.exitCode === null ? api.once('exit', resolve) : resolve(undefined));
    closePlayerNetworks(lane, run.players);
    psql(`drop database ${databaseName} with (force)`);
}
process.exit(process.exitCode ?? 0);

/** On the host's end of the path, where a packet to the player has left the shaped queue and one from it too. */
function startCapture(): ChildProcess {
    return spawn('tcpdump', [
        '-i',
        `${toNamespace(lane, run.weak[0]!)}h`,
        '-B',
        '65536',
        '-w',
        `${output}.pcap`,
        `tcp port ${apiPort}`
    ], { stdio: ['ignore', 'ignore', openSync(`${output}.pcap.log`, 'w')] });
}

function startSocketCuts(): NodeJS.Timeout | undefined {
    const { cutSocket } = run;
    return cutSocket === undefined ? undefined : setInterval(
        async () => {
            const namespace = toNamespace(lane, cutSocket.player);
            silencePath(namespace);
            await sleep(cutSocket.silentMs);
            endSilence(namespace);
            cutServerSocket(namespace, HOST_ADDRESS, apiPort);
        },
        cutSocket.everyMs
    );
}

async function slowPage(times: number): Promise<void> {
    if (run.slowPage !== undefined) {
        const page = browsers[run.slowPage.player]!.contexts()[0]!.pages()[0]!;
        slowSession ??= await page.context().newCDPSession(page);
        await slowSession.send('Emulation.setCPUThrottlingRate', { rate: times });
    }
}

async function openPlayer(player: number): Promise<Page> {
    const { HTTPS_PROXY: _a, HTTP_PROXY: _b, https_proxy: _c, http_proxy: _d, ...environment } = process.env;
    const browser = await chromium.launch({
        executablePath: path.join(import.meta.dirname, 'in-namespace.sh'),
        env: {
            ...environment as Record<string, string>,
            TRIAL_NAMESPACE: toNamespace(lane, player),
            TRIAL_BROWSER: BROWSER
        },
        args: [
            // `localhost` is a secure context by its name, and reaches the host through the player's own path.
            `--host-resolver-rules=MAP localhost ${HOST_ADDRESS}`,
            '--proxy-server=direct://',
            '--no-sandbox',
            '--disable-features=WebRtcHideLocalIpsWithMdns',
            '--disable-background-timer-throttling',
            '--disable-renderer-backgrounding'
        ]
    });
    browsers.push(browser);
    const page = await browser.newPage();
    page.on('pageerror', (error) => console.log(`p${player} error: ${error.message}`));
    await page.addInitScript((rule) => {
        (globalThis as { __trial?: unknown; }).__trial = rule;
    }, run.rule);
    await page.goto(`${pageBaseUrl}/index.html`);
    await page.waitForFunction(() => 'trial' in window);
    const builtFrom = await page.evaluate(() => window.trial.builtFrom);
    if (builtFrom !== COMMIT) {
        throw new Error(`The page was built from ${builtFrom}, not from ${COMMIT}`);
    }
    return page;
}

function startApi(): ChildProcess {
    const logFile = openSync(`${output}.api.log`, 'w');
    return spawn('bun', [
        '--no-env-file',
        'run',
        '--preload',
        path.join(import.meta.dirname, 'tap-server-writes.ts'),
        'apps/api-v1/src/main.ts'
    ], {
        cwd: REPOSITORY,
        stdio: ['ignore', logFile, logFile],
        env: {
            ...process.env,
            PORT: String(apiPort),
            RALLAR_TIMING_LOGS: 'false',
            TRIAL_TAP_FILE: `${output}.server.jsonl`,
            DATABASE_URL: `${DATABASE}/${databaseName}`,
            CORS_ORIGINS: pageBaseUrl,
            RALLAR_API_BASE_URL: apiBaseUrl,
            RALLAR_WS_BASE_URL: apiBaseUrl.replace('http', 'ws'),
            RALLAR_API_CONFIGURATION_PROFILE: 'prod-in-memory',
            RALLAR_SQL_BACKEND: 'postgres',
            RALLAR_PGLITE_SCHEMA_INIT: 'disabled',
            RALLAR_DB_PUBSUB: 'postgres',
            ...createManagedReplicaLinkEnvironment(REPOSITORY, process.env)(apiPort),
            RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: '[]',
            RALLAR_LOGIN_USER_RATE_LIMIT: '1000',
            RALLAR_REGISTRATION_IP_RATE_LIMIT: '1000',
            RALLAR_LOGIN_IP_RATE_LIMIT: '1000',
            RALLAR_ICE_RATE_LIMIT_REQUESTS: '1000',
            RALLAR_AUTH_CREDENTIAL_SECRET: 'local-trial-auth-credential-secret-v1',
            RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: 'local-trial-operator-secret-v1',
            ...run.serverEnvironment
        }
    });
}

async function waitForApi(): Promise<void> {
    for (let attempt = 0; attempt < 120 && api.exitCode === null; attempt += 1) {
        const ready = await fetch(`http://127.0.0.1:${apiPort}/api/config`).then((answer) => answer.ok, () => false);
        if (ready) {
            return;
        }
        await sleep(250);
    }
    throw new Error(`The API did not answer; see ${output}.api.log`);
}

function servePages() {
    const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript' };
    return createServer((request, response) => {
        const file = path.join(DIST, path.normalize(new URL(request.url!, pageBaseUrl).pathname));
        if (!file.startsWith(DIST) || !existsSync(file)) {
            response.writeHead(404).end();
            return;
        }
        response.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
        createReadStream(file).pipe(response);
    }).listen(pagePort, '0.0.0.0');
}

/** The server's list of the room's sessions, read once a second past every weak path. */
function startRosterReadings(groupId: string, session: { clientId: string; accessToken: string; }) {
    const readings: [number, readonly string[] | null][] = [];
    const url = `http://127.0.0.1:${apiPort}/api/state/apps/full-connection/workspaces/default/groups/${groupId}`;
    const headers = { authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId };
    const timer = setInterval(async () => {
        const at = Date.now();
        const listed = await fetch(url, { headers, signal: AbortSignal.timeout(1000) })
            .then(async (answer) =>
                answer.ok ? await answer.json() as { activeSessions: { sessionId: string; }[]; } : null
            )
            .catch(() => null);
        readings.push([at, listed?.activeSessions.map(({ sessionId }) => sessionId) ?? null]);
    }, 1000);
    return {
        stop: () => {
            clearInterval(timer);
            return readings;
        }
    };
}

function readProcessor(): { idle: number; total: number; } {
    return cpus().reduce((sum, { times }) => ({
        idle: sum.idle + times.idle,
        total: sum.total + times.idle + times.user + times.sys + times.nice + times.irq
    }), { idle: 0, total: 0 });
}

function psql(statement: string): void {
    execFileSync('psql', [`${DATABASE}/appdb`, '-qc', statement], { stdio: ['ignore', 'ignore', 'inherit'] });
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function sleepUntil(epochMs: number): Promise<void> {
    return sleep(Math.max(0, epochMs - Date.now()));
}
