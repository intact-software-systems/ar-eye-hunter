import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus } from 'node:os';
import path from 'node:path';

import { chromium, type Browser, type Page } from 'playwright';

import type { Carrier, Stream } from './page.ts';
import {
    closePlayerNetworks,
    HOST_ADDRESS,
    losePackets,
    openPlayerNetworks,
    readPathBytes,
    restorePath,
    toNamespace,
    weakenPath,
    type PathBytes
} from './player-networks.ts';
import { toLayoutForm, toPlayersByPlace, toRoomLayout, type RoomLayout } from './room-layout.ts';

/**
 * One run of a room of any size on real pages: players settle on a good network, then the weak ones' whole paths are
 * capped, lossy or stalled, then freed. Taken from #1415's harness without its switches.
 * Usage: ROOM_DIST=<built page> tsx run-room.ts <output file> '<run as JSON>'
 */
interface RoomRun {
    readonly lane: number;
    readonly players: number;
    /** The players whose whole path is weak in the bad phase. */
    readonly weak: readonly number[];
    readonly bytesPerSecond: number;
    readonly queueMs: number;
    readonly lossPercent: number;
    /** The start in the bad phase and the length of each time in which the weak paths pass nothing. */
    readonly stallsMs: readonly (readonly [number, number])[];
    readonly carrier: Carrier;
    readonly streams: readonly Stream[];
    /** The players that send; every player receives. */
    readonly senders: readonly number[];
    readonly settledMs: number;
    readonly badMs: number;
    readonly recoveryMs: number;
    /** The receipt wait each `command` and `notification` asks for; the product's default without it. */
    readonly ackTimeoutMs?: number;
    readonly label: string;
    /** How long a layout stands before a changed round-trip time may replace it; the product default is 15000. */
    readonly replanAgeMs?: number;
    /** `weak` and `senders` name places in this form of layout, not the order of joining. Another form is refused. */
    readonly layoutForm?: string;
}

const REPOSITORY = path.resolve(import.meta.dirname, '../../../..');
const DIST = process.env.ROOM_DIST!;
const COMMAND_LIFETIME_MS = 30_000;
const DATABASE = 'postgresql://app:app@127.0.0.1:55432';
const BROWSER = '/opt/pw-browsers/chromium_headless_shell';

const [output, text] = process.argv.slice(2);
const asked = JSON.parse(text!) as RoomRun;
const { lane } = asked;
const apiPort = 18100 + lane;
const pagePort = 5200 + lane;
const apiBaseUrl = `http://localhost:${apiPort}`;
const pageBaseUrl = `http://localhost:${pagePort}`;
const runId = `${lane}-${Date.now().toString(36)}`;
const databaseName = `room_${lane}_${Date.now()}`;

mkdirSync(path.dirname(output!), { recursive: true });
psql(`create database ${databaseName} template room_template`);
openPlayerNetworks(lane, asked.players);
const pageServer = servePages();
const api = startApi();
const browsers: Browser[] = [];
try {
    await waitForApi();
    const pages: Page[] = [];
    for (let player = 0; player < asked.players; player += 1) {
        const page = await openPlayer(player);
        pages.push(page);
    }
    const sessions: { sessionId: string; clientId: string; accessToken: string; }[] = [];
    const groupId = `room-${runId}`;
    for (const [player, page] of pages.entries()) {
        sessions.push(
            await page.evaluate((input) => window.trial.join(input), {
                apiBaseUrl,
                name: `p${player}-${runId}`,
                groupId,
                role: player === 0 ? 'owner' as const : 'member' as const,
                carrier: asked.carrier
            })
        );
    }
    await Promise.all(pages.map((page) => page.evaluate(() => window.trial.openRoom())));
    await sleep(12_000);
    const readyPeers = await Promise.all(pages.map((page) => page.evaluate(() => window.trial.readyPeers())));

    const room = startRoomReadings(groupId, sessions, sessions[0]!);
    const layout = await room.firstLayout;
    const run = toPlacedRun(asked, layout);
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
    const processorBefore = readProcessor();
    await sleepUntil(badAt);
    const weakPath = { bytesPerSecond: run.bytesPerSecond, queueMs: run.queueMs, lossPercent: run.lossPercent };
    run.weak.forEach((player) => weakenPath(toNamespace(lane, player), weakPath));
    const bytesBefore = pages.map((_, player) => readPathBytes(toNamespace(lane, player)));
    const badStartedAt = Date.now();
    for (const [startMs, lengthMs] of run.stallsMs) {
        await sleepUntil(badAt + startMs);
        run.weak.forEach((player) => losePackets(toNamespace(lane, player), 100));
        await sleepUntil(badAt + startMs + lengthMs);
        run.weak.forEach((player) => losePackets(toNamespace(lane, player), run.lossPercent));
    }
    await sleepUntil(goodAt);
    const bytesAfter = pages.map((_, player) => readPathBytes(toNamespace(lane, player)));
    const badEndedAt = Date.now();
    run.weak.forEach((player) => restorePath(toNamespace(lane, player)));
    const lastDeadlineAt = badEndedAt + COMMAND_LIFETIME_MS;
    await sleepUntil(lastDeadlineAt);
    const bytesAtLastDeadline = pages.map((_, player) => readPathBytes(toNamespace(lane, player)));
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
            badEndedAt,
            endAt,
            readyPeers,
            names: pages.map((_, player) => `p${player}-${runId}`),
            sessionIds: sessions.map(({ sessionId }) => sessionId),
            ...room.stop(),
            bytes: toBytesSince(bytesBefore, bytesAfter),
            bytesToLastDeadline: toBytesSince(bytesBefore, bytesAtLastDeadline),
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
    closePlayerNetworks(lane, asked.players);
    psql(`drop database ${databaseName} with (force)`);
}
process.exit(process.exitCode ?? 0);

async function openPlayer(player: number): Promise<Page> {
    const { HTTPS_PROXY: _a, HTTP_PROXY: _b, https_proxy: _c, http_proxy: _d, ...environment } = process.env;
    const browser = await chromium.launch({
        executablePath: path.join(import.meta.dirname, 'in-namespace.sh'),
        env: {
            ...environment as Record<string, string>,
            ROOM_NAMESPACE: toNamespace(lane, player),
            ROOM_BROWSER: BROWSER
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
    await page.addInitScript((ackTimeoutMs) => {
        (globalThis as { roomAckTimeoutMs?: number; }).roomAckTimeoutMs = ackTimeoutMs;
    }, asked.ackTimeoutMs);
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
            PORT: String(apiPort),
            RALLAR_TIMING_LOGS: 'false',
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
            RALLAR_AUTH_CREDENTIAL_SECRET: 'local-command-room-auth-credential-secret-v1',
            RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: 'local-command-room-operator-secret-v1',
            RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS: String(asked.replanAgeMs ?? 15_000)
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

/** The run with its places resolved to the players that hold them in the layout that formed. */
function toPlacedRun(asked: RoomRun, layout: RoomLayout): RoomRun {
    if (asked.layoutForm === undefined) {
        return asked;
    }
    const form = toLayoutForm(layout);
    if (form !== asked.layoutForm) {
        throw new Error(`The room formed as ${form} and not as ${asked.layoutForm}.`);
    }
    const players = toPlayersByPlace(layout);
    return {
        ...asked,
        weak: asked.weak.map((place) => players[place]!),
        senders: asked.senders.map((place) => players[place]!)
    };
}

/**
 * The server's list of the room's sessions, read once a second past every weak path, and each layout that it accepted
 * for them, from the first reading that found it.
 */
function startRoomReadings(
    groupId: string,
    sessions: readonly { sessionId: string; }[],
    reader: { clientId: string; accessToken: string; }
) {
    const roster: [number, readonly string[] | null][] = [];
    const layouts: [number, RoomLayout][] = [];
    let layoutsNotRead = 0;
    const sessionIds = sessions.map(({ sessionId }) => sessionId);
    const url = `http://127.0.0.1:${apiPort}/api/state/apps/command-room/workspaces/default/groups/${groupId}`;
    const headers = { authorization: `Bearer ${reader.accessToken}`, 'x-client-id': reader.clientId };
    const read = async (address: string) =>
        await fetch(address, { headers, signal: AbortSignal.timeout(1000) })
            .then(async (answer) => answer.ok ? await answer.json() : null)
            .catch(() => null);
    const readOnce = async (): Promise<void> => {
        const at = Date.now();
        const [listed, topology] = await Promise.all([read(url), read(`${url}/topology`)]) as [
            { activeSessions: { sessionId: string; }[]; } | null,
            { acceptedSnapshot: { nextHopsBySessionId: Record<string, string[]>; } | null; } | null
        ];
        roster.push([at, listed?.activeSessions.map(({ sessionId }) => sessionId) ?? null]);
        const layout = topology?.acceptedSnapshot
            ? toRoomLayout(topology.acceptedSnapshot.nextHopsBySessionId, sessionIds)
            : undefined;
        layoutsNotRead += layout === undefined ? 1 : 0;
        if (layout !== undefined && JSON.stringify(layout) !== JSON.stringify(layouts.at(-1)?.[1])) {
            layouts.push([at, layout]);
        }
    };
    const firstLayout = readOnce().then(() => {
        if (layouts[0] === undefined) {
            throw new Error('The server gave no layout of the room.');
        }
        return layouts[0][1];
    });
    const timer = setInterval(readOnce, 1000);
    return {
        firstLayout,
        stop: () => {
            clearInterval(timer);
            return { roster, layouts, layoutsNotRead };
        }
    };
}

function toBytesSince(before: readonly PathBytes[], after: readonly PathBytes[]): readonly PathBytes[] {
    return after.map(({ up, down }, player) => ({ up: up - before[player]!.up, down: down - before[player]!.down }));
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
