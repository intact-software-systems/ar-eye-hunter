import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus } from 'node:os';
import path from 'node:path';

import { chromium, type Browser, type Page, type WebSocketRoute } from 'playwright';

import type { Carrier, PlayerConfig, Stream } from './page.ts';
import {
    closePlayerNetworks,
    HOST_ADDRESS,
    losePackets,
    openPlayerNetworks,
    readPathBytes,
    resetConnections,
    restorePath,
    silencePath,
    stopLosingPackets,
    toNamespace,
    unsilencePath,
    weakenPath
} from './player-networks.ts';

/**
 * One run of the shed trial: players settle on a good network, then the weak ones' whole paths are capped, then freed.
 * Usage: tsx run-shed-trial.ts <output file> '<run as JSON>'
 */
interface TrialRun {
    readonly lane: number;
    readonly players: number;
    /** The players whose whole path is weak in the bad phase. */
    readonly weak: readonly number[];
    readonly bytesPerSecond: number;
    readonly queueMs: number;
    /** The weak paths lose everything instead, or only what the players send. */
    readonly dead?: 'both' | 'up';
    /** The share of packets the weak paths lose each way; absent, none. */
    readonly lossRatio?: number;
    /** When the weak players' connections to the server are reset, counted from the start of the bad phase. */
    readonly breaksAtMs?: readonly number[];
    /** How often the server's list is read; absent, once a second. */
    readonly rosterEveryMs?: number;
    /** In the bad phase every answer of the server to the weak players takes this much longer. */
    readonly slowAnswersMs?: number;
    readonly groupPresence?: PlayerConfig['groupPresence'];
    /** The messages hold records of a game, which compress well, and not random letters. */
    readonly hasGameText?: boolean;
    readonly carrier: Carrier;
    /** The player who directs the room once all are in it; absent, nobody does. */
    readonly director?: number;
    readonly streams: readonly Stream[];
    /** The players that send; every player receives. */
    readonly senders: readonly number[];
    readonly settledMs: number;
    readonly badMs: number;
    readonly recoveryMs: number;
    readonly label: string;
}

const REPOSITORY = path.resolve(import.meta.dirname, '../../..');
const DIST = process.env.SHED_TRIAL_DIST!;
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
const databaseName = `shed_${lane}_${Date.now()}`;

mkdirSync(path.dirname(output!), { recursive: true });
psql(`create database ${databaseName} template shed_template`);
openPlayerNetworks(lane, run.players);
const pageServer = servePages();
const api = startApi();
const browsers: Browser[] = [];
const answers = { delayMs: 0 };
/** What the weak pages warned of, and how each of their HTTP requests ended. */
const notes: [number, string][] = [];
try {
    await waitForApi();
    const pages: Page[] = [];
    for (let player = 0; player < run.players; player += 1) {
        const page = await openPlayer(player);
        pages.push(page);
    }
    const sessions: { sessionId: string; clientId: string; accessToken: string; }[] = [];
    const groupId = `shed-${runId}`;
    for (const [player, page] of pages.entries()) {
        sessions.push(
            await page.evaluate((input) => window.trial.join(input), {
                apiBaseUrl,
                name: `p${player}-${runId}`,
                groupId,
                role: player === 0 ? 'owner' as const : 'member' as const,
                carrier: run.carrier,
                groupPresence: run.groupPresence,
                hasGameText: run.hasGameText
            })
        );
    }
    await Promise.all(pages.map((page) => page.evaluate(() => window.trial.openRoom())));
    await sleep(4000);
    const readyPeers = await Promise.all(pages.map((page) => page.evaluate(() => window.trial.readyPeers())));

    if (run.director !== undefined) {
        await pages[run.director]!.evaluate(() => window.trial.direct());
    }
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
    const observer = [...pages.keys()].find((player) => !run.weak.includes(player)) ?? 0;
    const readings = startRosterReadings(groupId, sessions[observer]!);
    const processorBefore = readProcessor();
    await sleepUntil(badAt);
    const weakPath = { bytesPerSecond: run.bytesPerSecond, queueMs: run.queueMs };
    run.weak.forEach((player) =>
        run.dead ? silencePath(toNamespace(lane, player), run.dead) : weakenPath(toNamespace(lane, player), weakPath)
    );
    if (run.lossRatio) {
        run.weak.forEach((player) => losePackets(toNamespace(lane, player), run.lossRatio!));
    }
    const bytesBefore = pages.map((_, player) => readPathBytes(toNamespace(lane, player)));
    answers.delayMs = run.slowAnswersMs ?? 0;
    const badStartedAt = Date.now();
    const breaks: number[] = [];
    for (const atMs of run.breaksAtMs ?? []) {
        await sleepUntil(badAt + atMs);
        breaks.push(Date.now());
        run.weak.forEach((player) => resetConnections(toNamespace(lane, player), apiPort, true));
        await sleep(300);
        run.weak.forEach((player) => resetConnections(toNamespace(lane, player), apiPort, false));
    }
    await sleepUntil(goodAt);
    const bytesAfter = pages.map((_, player) => readPathBytes(toNamespace(lane, player)));
    const badEndedAt = Date.now();
    answers.delayMs = 0;
    run.weak.forEach((player) =>
        run.dead ? unsilencePath(toNamespace(lane, player), run.dead) : restorePath(toNamespace(lane, player))
    );
    if (run.lossRatio) {
        run.weak.forEach((player) => stopLosingPackets(toNamespace(lane, player)));
    }
    // The last commands get their time to end.
    await sleepUntil(endAt + 5000);
    const processorAfter = readProcessor();
    const logs = await Promise.all(pages.map((page) => page.evaluate(() => window.trial.read())));
    writeFileSync(
        output!,
        JSON.stringify({
            run,
            commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPOSITORY, encoding: 'utf8' }).trim(),
            startAt,
            badStartedAt,
            breaks,
            notes,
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
    api.kill('SIGTERM');
    pageServer.close();
    await new Promise((resolve) => api.exitCode === null ? api.once('exit', resolve) : resolve(undefined));
    closePlayerNetworks(lane, run.players);
    psql(`drop database ${databaseName} with (force)`);
}
process.exit(process.exitCode ?? 0);

async function openPlayer(player: number): Promise<Page> {
    const { HTTPS_PROXY: _a, HTTP_PROXY: _b, https_proxy: _c, http_proxy: _d, ...environment } = process.env;
    const browser = await chromium.launch({
        executablePath: path.join(import.meta.dirname, 'in-namespace.sh'),
        env: {
            ...environment as Record<string, string>,
            SHED_NAMESPACE: toNamespace(lane, player),
            SHED_BROWSER: BROWSER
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
    if (run.slowAnswersMs && run.weak.includes(player)) {
        await slowAnswers(page);
    }
    // The full connection trial (D1483) turns its page side on by this; other builds do not read it.
    await page.addInitScript((noSecondCopy) => {
        Object.assign(window, { __trial: { noSecondCopy } });
    }, process.env.TRIAL_NO_SECOND_COPY === '1');
    await page.goto(`${pageBaseUrl}/index.html`);
    await page.waitForFunction(() => 'trial' in window);
    return page;
}

async function slowAnswers(page: Page): Promise<void> {
    const later = (send: () => void) => answers.delayMs === 0 ? send() : void setTimeout(send, answers.delayMs / 2);
    await page.routeWebSocket(/\/api\/ws\//, (socket: WebSocketRoute) => {
        const server = socket.connectToServer();
        socket.onMessage((data) => later(() => server.send(data)));
        server.onMessage((data) => later(() => socket.send(data)));
    });
    await page.route('**/api/**', async (route) => {
        await sleep(answers.delayMs);
        await route.continue().catch(() => undefined);
    });
    const note = (text: string) => notes.push([Date.now(), text.slice(0, 200)]);
    page.on('console', (message) => message.type() === 'warning' && note(message.text()));
    page.on('requestfinished', (request) => note(`${request.method()} ${new URL(request.url()).pathname} answered`));
    page.on('requestfailed', (request) => note(`${request.method()} ${new URL(request.url()).pathname} cut off`));
}

function startApi(): ChildProcess {
    const logFile = openSync(`${output}.api.log`, 'w');
    return spawn('bun', ['--no-env-file', 'run', 'apps/api-v1/src/main.ts'], {
        cwd: REPOSITORY,
        stdio: ['ignore', logFile, logFile],
        env: {
            ...process.env,
            PORT: String(apiPort),
            DATABASE_URL: `${DATABASE}/${databaseName}`,
            CORS_ORIGINS: pageBaseUrl,
            RALLAR_API_BASE_URL: apiBaseUrl,
            RALLAR_WS_BASE_URL: apiBaseUrl.replace('http', 'ws'),
            RALLAR_API_CONFIGURATION_PROFILE: 'prod-in-memory',
            RALLAR_SQL_BACKEND: 'postgres',
            RALLAR_PGLITE_SCHEMA_INIT: 'disabled',
            RALLAR_DB_PUBSUB: 'disabled',
            RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: '[]',
            RALLAR_LOGIN_USER_RATE_LIMIT: '1000',
            RALLAR_REGISTRATION_IP_RATE_LIMIT: '1000',
            RALLAR_LOGIN_IP_RATE_LIMIT: '1000',
            RALLAR_ICE_RATE_LIMIT_REQUESTS: '1000',
            RALLAR_AUTH_CREDENTIAL_SECRET: 'local-shed-trial-auth-credential-secret-v1',
            RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: 'local-shed-trial-operator-secret-v1',
            RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS: '120000'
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
    const url = `http://127.0.0.1:${apiPort}/api/state/apps/shed-trial/workspaces/default/groups/${groupId}`;
    const headers = { authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId };
    const timer = setInterval(async () => {
        const at = Date.now();
        const listed = await fetch(url, { headers, signal: AbortSignal.timeout(1000) })
            .then(async (answer) =>
                answer.ok ? await answer.json() as { activeSessions: { sessionId: string; }[]; } : null
            )
            .catch(() => null);
        readings.push([at, listed?.activeSessions.map(({ sessionId }) => sessionId) ?? null]);
    }, run.rosterEveryMs ?? 1000);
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
