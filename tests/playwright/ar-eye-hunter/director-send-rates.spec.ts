import { expect, type Browser, type Page, type TestInfo } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { dirname } from 'node:path';

import { keepPointerFree } from './keep-pointer-free.ts';
import { initRelayedPeerConnections } from '../../../packages/shared-test/network-impairment/relayed-peer-connections/init-relayed-peer-connections.ts';
import { RelayedPeerEndpoints } from '../../../packages/shared-test/network-impairment/relayed-peer-connections/relayed-peer-endpoints.ts';
import { NetworkImpairmentDatagramRelay } from '../../../packages/shared-test/network-impairment/network-impairment-datagram-relay.ts';
import { NetworkImpairmentStreamRelay, NETWORK_IMPAIRMENT_STREAM_MAX_HELD_BYTES, NETWORK_IMPAIRMENT_STREAM_SEGMENT_BYTES } from '../../../packages/shared-test/network-impairment/network-impairment-stream-relay.ts';
import { UNIMPAIRED_NETWORK } from '../../../packages/shared-test/network-impairment/network-impairment.ts';
import { createDefaultElapsedTimers } from '../../../packages/shared/resilience/timers.ts';
import { roomBrowserTest, useIsolatedRoomPage, type IsolatedRoomPageRole } from '../room-browser-fixture.ts';
import { openArenaOperations } from '../room-player-journey.ts';
import {
    computeDirectorSendRates,
    type CapacityCountsTree,
    type CapacitySample,
    type DirectorFreshnessSample,
    type DirectorSendRatesCapture
} from './compute-director-send-rates.ts';
import { startPageFrameCapture, type PageFrameCapture } from './director-frame-capture.ts';
import { prepareDirectorSaturator } from './director-saturator.ts';

const DIRECTOR_TOPIC_ID = 'room.ar-eye-hunter.director';
const POSE_LANE = 'rtc-game-input:input';
const WINDOW_MS = Number(process.env.TRIAL_WINDOW_MS ?? 60_000);
const WEAK = Number(process.env.TRIAL_WEAK ?? 0);
const ARRIVAL_GRACE_MS = 2_000;
const ROOM_SIZES = [2, 3, 4, 6, 8];
const ISOLATED_ROLES: readonly IsolatedRoomPageRole[] = [
    'guest',
    'third',
    'fourth',
    'fifth',
    'sixth',
    'seventh',
    'eighth'
];

/**
 * Measurement, not a gate: what AR Eye's director offers the RTC carrier's rate limiter and the WS server's send caps,
 * and what each player's sockets then see. Every figure is read from outside the product: frames at the sockets and
 * the server's admin capacity counts.
 */
roomBrowserTest('director send rates through the RTC limiter and the WS send caps', async ({ page, browser }) => {
    roomBrowserTest.skip(
        process.env.RALLAR_AR_EYE_DIRECTOR_SEND_RATES !== '1' || process.env.RALLAR_ARENA_FULL_STACK !== '1',
        'Opt-in measurement on the local full stack.'
    );
    const playerCount = Number(process.env.RALLAR_DIRECTOR_SEND_RATES_PLAYERS ?? '2');
    expect(ROOM_SIZES).toContain(playerCount);
    roomBrowserTest.setTimeout(240_000 + playerCount * 45_000 + WINDOW_MS);
    const testInfo = roomBrowserTest.info();
    await useIsolatedPlayers(
        { browser, testInfo, count: playerCount - 1, use: (others) => measure([page, ...others], testInfo) },
        []
    );
});

interface IsolatedPlayersInput {
    browser: Browser;
    testInfo: TestInfo;
    count: number;
    use: (pages: readonly Page[]) => Promise<void>;
}

async function useIsolatedPlayers(input: IsolatedPlayersInput, opened: readonly Page[]): Promise<void> {
    if (opened.length === input.count) {
        await input.use(opened);
        return;
    }
    await useIsolatedRoomPage(
        input.browser,
        (page) => useIsolatedPlayers(input, [...opened, page]),
        input.testInfo,
        ISOLATED_ROLES[opened.length]!,
        {}
    );
}

async function measure(players: readonly Page[], testInfo: TestInfo): Promise<void> {
    const startedAt = new Date().toISOString();
    const loadAverageAtStart = loadavg();
    const apiBaseUrl = `http://127.0.0.1:${process.env.RALLAR_ARENA_API_PORT ?? '8080'}`;
    // A smaller canvas costs a software-rendered browser less per frame, so its pose loop can reach its 20 a second.
    const viewport = toViewport(process.env.RALLAR_DIRECTOR_SEND_RATES_VIEWPORT);
    const timers = createDefaultElapsedTimers();
    const relay = NetworkImpairmentDatagramRelay.create({ impairment: UNIMPAIRED_NETWORK, timers, ownerWaitMs: 5000 }).fold((i) => { throw new Error(i.join()); }, (r) => r);
    const endpoints = new RelayedPeerEndpoints({ relay, timers, registrationWaitMs: 5000 });
    for (const [index, player] of players.entries()) await initRelayedPeerConnections({ target: player, pageLabel: `p${index}`, endpoints });
    for (const player of players) await player.addInitScript((less) => { (window as any).__sendLess = less; }, { once: (process.env.TRIAL_LESS ?? '').includes('once'), half: (process.env.TRIAL_LESS ?? '').includes('half'), ref: (process.env.TRIAL_LESS ?? '').includes('ref') });
    let stream: NetworkImpairmentStreamRelay | undefined;
    const otherStreams: NetworkImpairmentStreamRelay[] = [];
    if (process.env.TRIAL_SHARED) {
        const port = Number(process.env.RALLAR_ARENA_API_PORT); const relayPort = port + 5;
        stream = (await NetworkImpairmentStreamRelay.open({ impairment: UNIMPAIRED_NETWORK, timers, route: { listenHost: '127.0.0.1', listenPort: relayPort, upstreamHost: '127.0.0.1', upstreamPort: port }, direction: { segmentBytes: NETWORK_IMPAIRMENT_STREAM_SEGMENT_BYTES, maxHeldBytes: NETWORK_IMPAIRMENT_STREAM_MAX_HELD_BYTES } })).fold((f) => { throw new Error(JSON.stringify(f)); }, (r) => r);
        for (const [index, player] of players.entries()) {
            if (index === WEAK) continue;
            const listenPort = relayPort + index + 1;
            otherStreams.push((await NetworkImpairmentStreamRelay.open({ impairment: { ...UNIMPAIRED_NETWORK, seed: 777 }, timers, route: { listenHost: '127.0.0.1', listenPort, upstreamHost: '127.0.0.1', upstreamPort: port }, direction: { segmentBytes: NETWORK_IMPAIRMENT_STREAM_SEGMENT_BYTES, maxHeldBytes: NETWORK_IMPAIRMENT_STREAM_MAX_HELD_BYTES } })).fold((f) => { throw new Error(JSON.stringify(f)); }, (r) => r));
            await player.addInitScript(({ port, listenPort }) => { const Native = window.WebSocket; window.WebSocket = class extends Native { constructor(url: string | URL, protocols?: string | string[]) { super(String(url).replace(`:${port}`, `:${listenPort}`), protocols); } } as any; }, { port, listenPort });
        }
        await players[WEAK]!.addInitScript(({ port, relayPort, rule, bytes, quietMs, busyBytes, holdMs, stallMs }) => {
            if (stallMs > 0) setInterval(() => { const end = performance.now() + stallMs; while (performance.now() < end); }, 12_000);
            const Native = window.WebSocket;
            window.WebSocket = class extends Native { constructor(url: string | URL, protocols?: string | string[]) { super(String(url).replace(`:${port}`, `:${relayPort}`), protocols); } } as any;
            const fullSince: Record<string, number | undefined> = {};  const log: any = { doomed: 0, asked: 0, flips: [] as [number, string, number][], sinceFull: 0 }; let server = false; let quiet = quietMs; let returnedAt = -Infinity; let lastBusy = 0; (window as any).__trialNoBreaker = rule.startsWith('sticky') || rule.startsWith('server'); const seen: Record<string, { t: number; drained: number; }[]> = {}; (window as any).__trialLog = log;
            (window as any).__trial = (where: string, peer: string, now: { buffered: number; drained: number; }, type: string) => {
                const t = performance.now(); const list = seen[peer] ??= []; list.push({ t, drained: now.drained }); while (list.length > 2 && t - list[1]!.t > 1000) list.shift();
                if ((!type.endsWith('.live.v1') && !rule.includes('all')) || rule === 'none') return false;
                if ((where === 'admit') !== rule.endsWith('ws')) return false;
                log.asked++;
                let doomed = false;
                if (rule.startsWith('server')) doomed = true;
                else if (rule.startsWith('sticky')) {
                    // Busy is more than one small message: a receipt just handed over still counts as unsent for some ms.
                    if (server && now.buffered > 0) { log.busy ??= {}; const k = now.buffered > 8192 ? '>8K' : now.buffered > 2048 ? '>2K' : '<=2K'; log.busy[k] = (log.busy[k] ?? 0) + 1; }
                    if (now.buffered > busyBytes) lastBusy = t;
                    fullSince[peer] = now.buffered >= bytes ? fullSince[peer] ?? t : undefined;
                    if (!server && fullSince[peer] !== undefined && t - fullSince[peer]! >= holdMs) { server = true; if (rule.includes('backoff')) quiet = t - returnedAt < 10_000 ? Math.min(quiet * 2, 120_000) : t - returnedAt > 30_000 ? quietMs : quiet; lastBusy = t; log.flips.push([Date.now(), 'server', now.buffered, quiet]); }
                    else if (server && t - lastBusy >= quiet) { server = false; returnedAt = t; log.flips.push([Date.now(), 'peers', now.buffered]); }
                    doomed = server;
                }
                else if (rule.startsWith('always')) doomed = true; else if (rule.startsWith('fixed')) doomed = now.buffered >= bytes;
                else { const old = list[0]!; const dt = t - old.t; const rate = (now.drained - old.drained) / Math.max(dt, 1) * 1000; doomed = now.buffered > 0 && dt >= 300 && (now.buffered + 7000) / Math.max(rate, 1) > 0.9; }
                if (doomed) log.doomed++;
                return doomed;
            };
        }, { port, relayPort, rule: process.env.TRIAL_RULE ?? 'none', bytes: Number(process.env.TRIAL_BYTES ?? 16384), quietMs: Number(process.env.TRIAL_QUIET_MS ?? 5000), busyBytes: Number(process.env.TRIAL_BUSY_BYTES ?? 0), holdMs: Number(process.env.TRIAL_HOLD_MS ?? 0), stallMs: Number(process.env.TRIAL_STALL_MS ?? 0) });
    }
    const readCaptures = players.map((player, index) => startPageFrameCapture(player, index, DIRECTOR_TOPIC_ID));
    // Opt-in: the director's page writes its own stream on the director's topic at this rate through the window, so
    // the WS server's send buckets meet a busy stream beside the heartbeat.
    const saturatorRate = toSaturatorRate(process.env.RALLAR_DIRECTOR_SEND_RATES_SATURATOR);
    const saturator = saturatorRate === undefined
        ? undefined
        : prepareDirectorSaturator(players[0]!, DIRECTOR_TOPIC_ID, saturatorRate);
    const capacity = startCapacitySampling(apiBaseUrl);
    try {
        await enterOneRoom(players, requireBaseUrl(testInfo), viewport);
        await startMatch(players);
        const rtcReadyPeersAtStart = await Promise.all(players.map(readRtcReadyPeers));
        for (const player of players) { await keepPointerFree(player); const close = player.getByRole('button', { name: 'Close Ops', exact: true }); if (await close.isVisible()) await close.click(); await player.mouse.click(300, 300); }
        let walking = true; let back = false;
        void (async () => { while (walking) { const key = back ? 'KeyS' : 'KeyW'; await Promise.all(players.map((q) => q.keyboard.down(key))); await new Promise((d) => setTimeout(d, 1500)); await Promise.all(players.map((q) => q.keyboard.up(key))); await Promise.all(players.map((q) => q.mouse.click(300, 300))); back = !back; } })().catch(() => undefined);
        const cap = Number(process.env.TRIAL_CAP ?? 0);
        const marks: any[] = [];
        const toCounts = () => ({ at: Date.now(), p2p: [...relay.getCounts().byLinkName].map(([k, v]) => [k, v.offered.bytes, v.released.bytes, v.queueDropped.units]), ws: [stream, ...otherStreams].map((r) => r ? [...r.getCounts().byLinkName].map(([k, v]) => [k.replace(/^\d+:/, ''), v.released.bytes]) : []) });
        const applyCap = (bytesPerSecond: number) => {
            marks.push(['before-change', toCounts()]);
            const wsOnly = process.env.TRIAL_SHARED === 'ws';
            const [netLatency, netJitter, netLoss] = (process.env.TRIAL_NET ?? '50:0:0').split(':').map(Number) as [number, number, number];
            const [wsBytes, wsLatency] = (process.env.TRIAL_WS ?? '').split(':').map(Number) as [number, number];
            relay.setImpairment({ ...UNIMPAIRED_NETWORK, latencyMs: netLatency, jitterMs: netJitter, lossRatio: netLoss, ...(bytesPerSecond > 0 && !wsOnly ? { bytesPerSecond, queueLimitMs: 1000 } : {}) }).fold((i) => { throw new Error(i.join()); }, () => undefined);
            stream?.setImpairment({ ...UNIMPAIRED_NETWORK, latencyMs: process.env.TRIAL_WS ? wsLatency : wsOnly && bytesPerSecond > 0 ? 400 : netLatency + netJitter / 2, bytesPerSecond: process.env.TRIAL_WS ? wsBytes : bytesPerSecond > 0 ? bytesPerSecond : 'uncapped' }).fold((i) => { throw new Error(i.join()); }, () => undefined);
            marks.push(['changed', toCounts(), bytesPerSecond]);
        };
        const before = relay.getCounts();
        applyCap(cap);
        const windowStartEpochMs = Math.ceil((Date.now() + 1_000) / 1_000) * 1_000;
        const windowEndEpochMs = windowStartEpochMs + WINDOW_MS;
        await waitUntil(windowStartEpochMs);
        marks.push(['window-start', toCounts()]); const usageAtStart = await Promise.all(players.map((q) => q.evaluate(() => (window as any).__trialUsage?.())));
        const plan = (process.env.TRIAL_PLAN ?? '').split('/').filter(Boolean).map((x) => x.split(':').map(Number) as [number, number]);
        const planTimers = plan.map(([atS, bps]) => setTimeout(() => applyCap(bps), atS * 1000));
        await saturator?.start();
        const freshness = await sampleFreshness(players.slice(1), windowEndEpochMs);
        const saturated = await saturator?.stop();
        await waitUntil(windowEndEpochMs); marks.push(['window-end', toCounts()]);
        await waitUntil(windowEndEpochMs + ARRIVAL_GRACE_MS);
        planTimers.forEach(clearTimeout); const usageAtEnd = await Promise.all(players.map((q) => q.evaluate(() => (window as any).__trialUsage?.())));
        const rtcReadyPeersAtEnd = await Promise.all(players.map(readRtcReadyPeers));
        const captures = await Promise.all(readCaptures.map((read) => read()));
        walking = false; for (const [i, q] of players.entries()) await q.screenshot({ path: `${process.env.TRIAL_OUT}-${i}.png` });
        writeFileSync(process.env.TRIAL_OUT!, JSON.stringify({ marks, usageAtStart, usageAtEnd, plan, shared: process.env.TRIAL_SHARED, cap, windowStartEpochMs, windowEndEpochMs, traffic: relay.getCounts(), less: process.env.TRIAL_LESS ?? '', links: [...relay.getCounts().byLinkName], ws: stream ? [...stream.getCounts().byLinkName] : [], rule: process.env.TRIAL_RULE, weak: WEAK, net: process.env.TRIAL_NET, wsPath: process.env.TRIAL_WS, log: await players[WEAK]!.evaluate(() => (window as any).__trialLog), before, captures }));
        const capture: DirectorSendRatesCapture = {
            pageCount: players.length,
            directorPageIndex: 0,
            windowStartEpochMs,
            windowEndEpochMs,
            arrivalGraceMs: ARRIVAL_GRACE_MS,
            poseLane: POSE_LANE,
            frames: captures.flatMap((pageCapture) => pageCapture.frames),
            lanes: captures.flatMap((pageCapture) => pageCapture.lanes),
            nacks: captures.flatMap((pageCapture) => pageCapture.nacks),
            capacity: capacity.samples,
            freshness: freshness.map((sample) => ({ ...sample, pageIndex: sample.pageIndex + 1 }))
        };
        writeRunReport({
            run: {
                ...readMachineFacts(),
                playerCount: players.length,
                startedAt,
                loadAverageAtStart,
                viewport: viewport ?? 'project default',
                windowStart: new Date(windowStartEpochMs).toISOString(),
                windowEnd: new Date(windowEndEpochMs).toISOString(),
                rtcReadyPeersAtStart,
                rtcReadyPeersAtEnd,
                saturator: saturated ?? 'off'
            },
            figures: computeDirectorSendRates(capture),
            captureSummary: toCaptureSummary(captures),
            capacitySamples: capacity.samples.length,
            capacityReadFailures: capacity.failures
        }, testInfo);
    }
    finally {
        await relay.close?.(); await stream?.close(); for (const other of otherStreams) await other.close();
        capacity.stop();
    }
}

/** Every player registers, the first opens a room, and the others join it. */
async function enterOneRoom(
    players: readonly Page[],
    spaBaseUrl: string,
    viewport: { width: number; height: number; } | undefined
): Promise<void> {
    const runId = crypto.randomUUID().slice(0, 6);
    for (const [index, player] of players.entries()) {
        player.setDefaultTimeout(30_000);
        if (viewport !== undefined) {
            await player.setViewportSize(viewport);
        }
        await registerHunter(player, spaBaseUrl, `rate-${runId}-${index}`);
    }
    const [director, ...others] = players as [Page, ...Page[]];
    await director.getByRole('button', { name: 'New Arena', exact: true }).click();
    const roomRow = director.locator('.room-row.active');
    await expect(roomRow).toHaveAttribute('data-room-id', /.+/);
    const roomId = await roomRow.getAttribute('data-room-id');
    for (const other of others) {
        await other.getByRole('button', { name: 'Quick Join', exact: true }).click();
        await expect(other.locator('.room-row.active')).toHaveAttribute('data-room-id', roomId!);
    }
}

/** The first player takes the director's seat and starts a three-minute match that every page then shows. */
async function startMatch(players: readonly Page[]): Promise<void> {
    const [director, ...others] = players as [Page, ...Page[]];
    await appointDirector(director);
    await director.getByRole('button', { name: WINDOW_MS > 100_000 ? '5m' : '3m', exact: true }).click();
    for (const player of players) {
        await expect(player.locator('.match-panel strong')).toHaveText(/^[0-5]:\d{2}$/, { timeout: 30_000 });
    }
    for (const other of others) {
        await other.getByRole('button', { name: 'Diag', exact: true }).click();
    }
}

function readMachineFacts() {
    return {
        commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
        loadAverageAtEnd: loadavg(),
        cpus: cpus().length,
        rendering: process.env.RALLAR_DIRECTOR_SEND_RATES_GPU === '1' ? 'hardware' : 'software'
    };
}

function toSaturatorRate(value: string | undefined): number | undefined {
    if (value === undefined || value === '') {
        return undefined;
    }
    const rate = Number(value);
    if (!Number.isInteger(rate) || rate <= 0) {
        throw new Error(`RALLAR_DIRECTOR_SEND_RATES_SATURATOR must be a positive whole number of sends a second.`);
    }
    return rate;
}

function toViewport(value: string | undefined): { width: number; height: number; } | undefined {
    const match = /^(\d+)x(\d+)$/.exec(value ?? '');
    return match ? { width: Number(match[1]), height: Number(match[2]) } : undefined;
}

function requireBaseUrl(testInfo: TestInfo): string {
    const baseUrl = testInfo.project.use.baseURL;
    if (!baseUrl) {
        throw new Error('The director send-rates project needs the configured SPA base URL.');
    }
    return baseUrl;
}

async function registerHunter(page: Page, spaBaseUrl: string, username: string): Promise<void> {
    await page.goto(spaBaseUrl);
    await openArenaOperations(page);
    await page.getByRole('button', { name: 'Register', exact: true }).click();
    await page.getByLabel('Username', { exact: true }).fill(username);
    await page.getByLabel('Display name', { exact: true }).fill(username);
    await page.getByLabel('Password', { exact: true }).fill('Director-rates-123!');
    await page.getByRole('button', { name: 'Create Hunter', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Quick Join', exact: true })).toBeVisible();
}

async function appointDirector(director: Page): Promise<void> {
    const appoint = director.getByRole('button', { name: 'Appoint this SPA', exact: true });
    const start = director.getByRole('button', { name: WINDOW_MS > 100_000 ? '5m' : '3m', exact: true });
    // The host's own automatic appointment can land between the enabled check and the click.
    await expect(async () => {
        if (await appoint.isEnabled()) {
            await appoint.click({ timeout: 1_000 });
        }
        await expect(start).toBeEnabled({ timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
}

async function readRtcReadyPeers(page: Page): Promise<string | null> {
    return await page.locator('[data-arena-rtc-ready-peers]').first().getAttribute('data-arena-rtc-ready-peers');
}

async function waitUntil(epochMs: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, epochMs - Date.now())));
}

/** Reads each other page's diagnostics Director rows once a second; page indexes here count from the first other. */
async function sampleFreshness(others: readonly Page[], untilEpochMs: number): Promise<DirectorFreshnessSample[]> {
    const samples: DirectorFreshnessSample[] = [];
    for (let next = Date.now(); next < untilEpochMs; next += 1_000) {
        await waitUntil(next);
        const read = await Promise.all(others.map(async (other, pageIndex) => {
            const rows = await other.locator('.diagnostics-section').filter({ hasText: 'Director' }).first()
                .locator('.diagnostics-row').allInnerTexts();
            return toFreshnessSample(pageIndex, Date.now(), rows);
        }));
        samples.push(...read);
    }
    return samples;
}

function toFreshnessSample(pageIndex: number, atEpochMs: number, rows: readonly string[]): DirectorFreshnessSample {
    const value = (label: string) => rows.find((row) => row.startsWith(label))?.slice(label.length).trim();
    const heartbeat = /^(\d+) ms ago$/.exec(value('Heartbeat') ?? '');
    return {
        pageIndex,
        atEpochMs,
        fresh: value('Fresh') === 'yes',
        heartbeatAgeMs: heartbeat ? Number(heartbeat[1]) : undefined
    };
}

/** Reads the server's capacity counts once a second as the demo admin, from before the players arrive. */
function startCapacitySampling(apiBaseUrl: string) {
    const samples: CapacitySample[] = [];
    let failures = 0;
    let auth: { clientId: string; header: string; } | undefined;
    let stopped = false;
    const readOnce = async (): Promise<void> => {
        auth ??= await logInAdmin(apiBaseUrl);
        const response = await fetch(`${apiBaseUrl}/api/admin/operations/realtime`, {
            headers: { Authorization: auth.header, 'x-client-id': auth.clientId }
        });
        if (!response.ok) {
            auth = response.status === 401 ? undefined : auth;
            throw new Error(`Admin realtime read answered ${response.status}.`);
        }
        const body = await response.json() as { almCapacity?: { counts?: CapacityCountsTree; }; };
        if (body.almCapacity?.counts === undefined) {
            throw new Error('Admin realtime read carries no almCapacity.counts.');
        }
        samples.push({ atEpochMs: Date.now(), counts: body.almCapacity.counts });
    };
    const loop = async (): Promise<void> => {
        while (!stopped) {
            const next = Date.now() + 1_000;
            await readOnce().catch(() => {
                failures += 1;
            });
            await waitUntil(next);
        }
    };
    void loop();
    return {
        samples,
        get failures() {
            return failures;
        },
        stop: () => {
            stopped = true;
        }
    };
}

async function logInAdmin(apiBaseUrl: string): Promise<{ clientId: string; header: string; }> {
    const response = await fetch(`${apiBaseUrl}/api/auth/login/requests/director-rates-${crypto.randomUUID()}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'admin' })
    });
    if (!response.ok) {
        throw new Error(`Admin login answered ${response.status}.`);
    }
    const body = await response.json() as { clientId: string; accessToken: string; };
    return { clientId: body.clientId, header: `Bearer ${body.accessToken}` };
}

function toCaptureSummary(captures: readonly PageFrameCapture[]) {
    return captures.map((pageCapture, pageIndex) => ({
        pageIndex,
        directorFrames: computeTotals(
            pageCapture.frames.map((
                frame
            ) => [`${frame.carrier} ${frame.direction} ${frame.kind}`, 1, frame.frameBytes])
        ),
        largestDirectorFrameBytes: computeLargest(
            pageCapture.frames.map((frame) => [`${frame.carrier} ${frame.direction} ${frame.kind}`, frame.frameBytes])
        ),
        lanes: computeTotals(
            pageCapture.lanes.map((lane) => [`${lane.lane} ${lane.direction}`, lane.frames, lane.bytes])
        ),
        overloadedNacks: pageCapture.nacks.length,
        samples: pageCapture.samples
    }));
}

function computeTotals(
    entries: readonly (readonly [key: string, frames: number, bytes: number])[]
): Record<string, { frames: number; bytes: number; }> {
    const totals: Record<string, { frames: number; bytes: number; }> = {};
    for (const [key, frames, bytes] of entries) {
        const total = totals[key] ?? { frames: 0, bytes: 0 };
        totals[key] = { frames: total.frames + frames, bytes: total.bytes + bytes };
    }
    return totals;
}

function computeLargest(entries: readonly (readonly [key: string, bytes: number])[]): Record<string, number> {
    const largest: Record<string, number> = {};
    for (const [key, bytes] of entries) {
        largest[key] = Math.max(largest[key] ?? 0, bytes);
    }
    return largest;
}

function writeRunReport(report: object, testInfo: TestInfo): void {
    const path = process.env.RALLAR_DIRECTOR_SEND_RATES_OUT ?? testInfo.outputPath('director-send-rates.json');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(report, null, 2));
}
