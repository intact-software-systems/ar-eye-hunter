import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, openSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus, tmpdir } from 'node:os';
import path from 'node:path';

import { chromium, type Browser, type CDPSession, type Page } from 'playwright';

import { createManagedReplicaLinkEnvironment } from '../../../packages/shared-test/black-box-runner/managed-api/create-managed-replica-link-environment.mts';
import type { ALPublicationPolicy } from '../../../packages/shared/al-contracts/publication/al-publication-policy.ts';
import type { Carrier, Stream } from './page.ts';
import {
    closePlayerNetworks,
    HOST_ADDRESS,
    openPlayerNetworks,
    readPathBytes,
    restorePath,
    startPathDelay,
    stopPathDelay,
    toNamespace,
    weakenPath,
    type WeakPath
} from './player-networks.ts';
import { resolveRoles } from './resolve-roles.ts';

/**
 * One run of the live pace trial: players settle on a good network, then the weak ones' paths are capped or lossy, then
 * free again. LIVE_PACE_DIST is the built page of the way under test.
 * Usage: tsx run-live-pace.ts <output file> '<run as JSON>'
 */
export interface TrialRun {
    readonly lane: number;
    readonly players: number;
    readonly paths: readonly WeakPath[];
    /** Held once on each way between two players and between a player and the server, for the whole run. */
    readonly delayMs: number;
    readonly carrier: Carrier;
    readonly streams: readonly Stream[];
    readonly publication: ALPublicationPolicy;
    /** The players that send; every player receives. */
    readonly senders: readonly number[];
    readonly settledMs: number;
    readonly badMs: number;
    readonly recoveryMs: number;
    /**
     * `relay`: once the room has formed, the paths go to the player with the most neighbours, and it sends together with
     * two players who are not its neighbours where there are any.
     */
    readonly weakRole?: 'relay';
    readonly label: string;
    /** How long a layout stands before a changed round-trip time may replace it; the product default is 15000. */
    readonly replanAgeMs?: number;
    /** A page whose processor is slowed this many times in the bad phase. */
    readonly slowPage?: Readonly<{ player: number; times: number; }>;
}

const REPOSITORY = path.resolve(import.meta.dirname, '../../..');
const DIST = process.env.LIVE_PACE_DIST!;
const DATABASE = 'postgresql://app:app@localhost:5432';
const BROWSER = '/opt/pw-browsers/chromium_headless_shell';

const [output, text] = process.argv.slice(2);
let run = JSON.parse(text!) as TrialRun;
const { lane } = run;
const apiPort = 18100 + lane;
const pagePort = 5200 + lane;
const apiBaseUrl = `http://localhost:${apiPort}`;
const pageBaseUrl = `http://localhost:${pagePort}`;
const runId = `${lane}-${Date.now().toString(36)}`;
const databaseName = `pace_${lane}_${Date.now()}`;

mkdirSync(path.dirname(output!), { recursive: true });
psql(`create database ${databaseName} template pace_template`);
openPlayerNetworks(lane, run.players);
const delay = await startPathDelay(lane, run.players, run.delayMs);
const pageServer = servePages();
const api = startApi();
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
    const groupId = `pace-${runId}`;
    for (const [player, page] of pages.entries()) {
        sessions.push(
            await page.evaluate((input) => window.trial.join(input), {
                apiBaseUrl,
                name: `p${player}-${runId}`,
                groupId,
                role: player === 0 ? 'owner' as const : 'member' as const,
                carrier: run.carrier,
                publication: run.publication
            })
        );
    }
    await Promise.all(pages.map((page) => page.evaluate(() => window.trial.openRoom())));
    await sleep(4000);
    const readyPeers = await Promise.all(pages.map((page) => page.evaluate(() => window.trial.readyPeers())));

    const neighbours = await Promise.all(pages.map((page) => page.evaluate(() => window.trial.peerIds())));
    run = resolveRoles(
        run,
        neighbours.map((ids) => ids.map((id) => sessions.findIndex(({ sessionId }) => sessionId === id)))
    );

    const startAt = Date.now() + 1000;
    const badAt = startAt + run.settledMs;
    const goodAt = badAt + run.badMs;
    const endAt = goodAt + run.recoveryMs;
    await Promise.all(
        pages.map((page, player) =>
            page.evaluate(({ streams, startAt, endAt }) => window.trial.stream(streams, startAt, endAt), {
                streams: run.senders.includes(player) ? run.streams : [],
                startAt,
                endAt
            })
        )
    );
    const observer = [...pages.keys()].find((player) => !run.paths.some((weak) => weak.player === player)) ?? 0;
    const readings = startRosterReadings(groupId, sessions[observer]!);
    const processor = startProcessorReadings();
    await sleepUntil(badAt);
    run.paths.forEach((weak) => weakenPath(toNamespace(lane, weak.player), weak));
    const bytesBefore = pages.map((_, player) => readPathBytes(toNamespace(lane, player)));
    const badStartedAt = Date.now();
    await slowPage(run.slowPage?.times ?? 1);
    await sleepUntil(goodAt);
    const bytesAfter = pages.map((_, player) => readPathBytes(toNamespace(lane, player)));
    const badEndedAt = Date.now();
    await slowPage(1);
    run.paths.forEach((weak) => restorePath(toNamespace(lane, weak.player), weak));
    // The last commands get their time to end.
    await sleepUntil(endAt + 5000);
    const logs = await Promise.all(pages.map((page) => page.evaluate(() => window.trial.read())));
    writeFileSync(
        output!,
        JSON.stringify({
            run,
            commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPOSITORY, encoding: 'utf8' }).trim(),
            startAt,
            badStartedAt,
            badEndedAt,
            endAt,
            readyPeers,
            neighbours,
            names: pages.map((_, player) => `p${player}-${runId}`),
            sessionIds: sessions.map(({ sessionId }) => sessionId),
            roster: readings.stop(),
            bytes: bytesAfter.map((after, player) => ({
                up: after.up - bytesBefore[player]!.up,
                down: after.down - bytesBefore[player]!.down
            })),
            dist: DIST,
            processorBusy: processor.stop(),
            logs
        })
    );
    console.log(`recorded ${output} peers=${readyPeers}`);
}
finally {
    await Promise.allSettled(browsers.map((browser) => browser.close()));
    api.kill('SIGTERM');
    pageServer.close();
    await new Promise((resolve) => api.exitCode === null ? api.once('exit', resolve) : resolve(undefined));
    stopPathDelay(lane, run.players, delay);
    closePlayerNetworks(lane, run.players);
    psql(`drop database ${databaseName} with (force)`);
}
process.exit(process.exitCode ?? 0);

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
            PACE_NAMESPACE: toNamespace(lane, player),
            PACE_BROWSER: BROWSER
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
    await page.goto(`${pageBaseUrl}/index.html`);
    await page.waitForFunction(() => 'trial' in window);
    return page;
}

function startApi(): ChildProcess {
    const logFile = openSync(`${output}.api.log`, 'w');
    return spawn('bun', ['--no-env-file', 'run', 'apps/api-v1/src/main.ts'], {
        cwd: REPOSITORY,
        stdio: ['ignore', logFile, logFile],
        env: {
            ...process.env,
            ...createManagedReplicaLinkEnvironment(mkdtempSync(`${tmpdir()}/live-pace-links-`), {})(apiPort),
            PORT: String(apiPort),
            RALLAR_TIMING_LOGS: 'false',
            DATABASE_URL: `${DATABASE}/${databaseName}`,
            CORS_ORIGINS: pageBaseUrl,
            RALLAR_API_BASE_URL: apiBaseUrl,
            RALLAR_WS_BASE_URL: apiBaseUrl.replace('http', 'ws'),
            RALLAR_API_CONFIGURATION_PROFILE: 'prod-in-memory',
            RALLAR_SQL_BACKEND: 'postgres',
            RALLAR_PGLITE_SCHEMA_INIT: 'disabled',
            RALLAR_DB_PUBSUB: 'postgres',
            RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: '[]',
            RALLAR_LOGIN_USER_RATE_LIMIT: '1000',
            RALLAR_REGISTRATION_IP_RATE_LIMIT: '1000',
            RALLAR_LOGIN_IP_RATE_LIMIT: '1000',
            RALLAR_ICE_RATE_LIMIT_REQUESTS: '1000',
            RALLAR_AUTH_CREDENTIAL_SECRET: 'local-live-pace-auth-credential-secret-v1',
            RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: 'local-live-pace-operator-secret-v1',
            RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS: String(run.replanAgeMs ?? 120_000)
        }
    });
}

async function waitForApi(): Promise<void> {
    for (let attempt = 0; attempt < 120; attempt += 1) {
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
    const url = `http://127.0.0.1:${apiPort}/api/state/apps/live-pace/workspaces/default/groups/${groupId}`;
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

/** The share of the machine that was busy in each second of the run. */
function startProcessorReadings() {
    const readings: [number, number][] = [];
    let before = readProcessor();
    const timer = setInterval(() => {
        const after = readProcessor();
        readings.push([Date.now(), 1 - (after.idle - before.idle) / Math.max(1, after.total - before.total)]);
        before = after;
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
