import { chromium, type Browser, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';

import { installRelayedPeerConnections } from '../../../../packages/shared-test/network-impairment/relayed-peer-connections/install-relayed-peer-connections.ts';
import { pageBundleAlias } from '../../../../packages/shared-web/page-bundle/page-bundle-alias.ts';
import { openPlayerTcpRelay, PlayerLinks, PlayerPeerRelay, type PlayerLink } from './player-links.ts';
import type { TrialPage } from './trial-page.ts';

/**
 * One session of the live-lifetime trial: players connect through links of their own and stay, and one segment after
 * another sends `live` values. Usage: `tsx run-live-lifetime.ts <session.json> <output directory>`; the API listens on
 * API_PORT and advertises `http://rallar-api.test:18080`.
 */
export interface TrialSegment {
    readonly label: string;
    readonly carrier: 'ws' | 'rtc' | 'rtc-with-ws-fallback';
    /** What the page's sender is told; `kind` is read in the page. */
    readonly lifetime: Parameters<TrialPage['start']>[0]['lifetime'];
    readonly seconds: number;
    /** The part of the segment that is judged, in seconds from its start; absent, nothing is. */
    readonly judged?: Readonly<{ from: number; to: number; }>;
    /** Links that hold from this segment on. */
    readonly links?: readonly PlayerLink[];
    /** At this many seconds into the segment other links take over, or every uplink stalls. */
    readonly changes?: readonly Readonly<{ atSeconds: number; links?: readonly PlayerLink[]; stallMs?: number; }>[];
    /** The filler is random text, which the server's connection cannot compress away. */
    readonly randomFill?: boolean;
    readonly intervalMs?: number;
    readonly fillBytes?: number;
}

export interface TrialSession {
    readonly name: string;
    readonly links: readonly PlayerLink[];
    readonly segments: readonly TrialSegment[];
}

const REPOSITORY = path.resolve(import.meta.dirname, '../../../..');
/** One of the origins the API admits; two sessions at once take two. */
const PAGE_ORIGIN_PORT = Number(process.env.PAGE_PORT ?? 5177);
const API_BASE_URL = 'http://rallar-api.test:18080';
const API_PORT = Number(process.env.API_PORT ?? 18090);
/** A segment's last values get this long to arrive before the next begins. */
const SEGMENT_GAP_MS = 2500;
const RELAY_BINDING = '__askPlayerPeerRelay';

const [sessionPath, outputDirectory] = process.argv.slice(2);
const session: TrialSession = JSON.parse(await readFile(sessionPath, 'utf8'));
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const nowMs = (): number => performance.timeOrigin + performance.now();
const startedAtMs = nowMs();
const say = (text: string): void => console.info(`${((nowMs() - startedAtMs) / 1000).toFixed(1)} s ${text}`);

const bundle = await build({
    absWorkingDir: REPOSITORY,
    entryPoints: ['playground/alm/tools/live-lifetime/trial-page.ts'],
    tsconfig: path.join(REPOSITORY, 'tsconfig.json'),
    alias: pageBundleAlias,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    write: false,
    logLevel: 'error'
});
const pages = createServer((request, response) => {
    const isScript = request.url === '/trial.js';
    response.setHeader('content-type', isScript ? 'text/javascript' : 'text/html');
    response.end(
        isScript ? bundle.outputFiles[0].text : '<!doctype html><script type="module" src="/trial.js"></script>'
    );
});
await new Promise<void>((resolve) => pages.listen(PAGE_ORIGIN_PORT, resolve));

const links = new PlayerLinks(session.links);
const peerRelay = new PlayerPeerRelay(links);
const relays = await Promise.all(session.links.map((_, player) => openPlayerTcpRelay(links, player, API_PORT)));
const browsers: Browser[] = [];

async function openPlayer(player: number): Promise<Page> {
    const browser = await chromium.launch({
        executablePath: process.env.CHROMIUM_PATH,
        args: [
            `--host-resolver-rules=MAP rallar-api.test:18080 127.0.0.1:${relays[player].port}`,
            '--disable-features=WebRtcHideLocalIpsWithMdns,LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
            '--no-proxy-server',
            '--disable-background-timer-throttling',
            '--disable-renderer-backgrounding'
        ]
    });
    browsers.push(browser);
    const page = await browser.newPage();
    page.on('pageerror', (error) => say(`player ${player} page error: ${error.message}`));
    await page.exposeBinding(RELAY_BINDING, async (_source, request) => await peerRelay.answer(player, request));
    // tsx wraps the installer's functions in a helper that the page does not have.
    await page.addInitScript({ content: 'globalThis.__name = (target) => target;' });
    await page.addInitScript(installRelayedPeerConnections, RELAY_BINDING);
    await page.goto(`http://localhost:${PAGE_ORIGIN_PORT}/`);
    await page.waitForFunction(() => window.trial !== undefined);
    return page;
}

try {
    const players = await Promise.all(session.links.map((_, player) => openPlayer(player)));
    say('pages open');
    const suffix = Math.random().toString(36).slice(2, 8);
    await Promise.all(
        players.map((page, player) =>
            page.evaluate((input) => window.trial.open(input), {
                apiBaseUrl: API_BASE_URL,
                username: `trial-${player}-${suffix}`
            })
        )
    );
    say('connected');
    const room = await players[0].evaluate((name) => window.trial.createRoom(name), `trial-${suffix}`);
    for (const page of players) {
        await page.evaluate((ref) => window.trial.enter(ref), room);
    }
    say('in the room');
    // The server first places an entering member next to others and re-plans the layout as more enter.
    await wait(12_000);
    const layout = await Promise.all(players.map((page) => page.evaluate(() => window.trial.getStatus())));
    say(`peer links open: ${layout.map(({ activePeers }) => activePeers.length).join(', ')}`);
    if (peerRelay.packets === 0) {
        throw new Error('No packet between two pages passed the relay.');
    }
    const segments: unknown[] = [];
    for (const segment of session.segments) {
        if (segment.links !== undefined) {
            links.setLinks(segment.links);
        }
        const upBytesBefore = [...links.upBytes];
        const droppedBefore = [...links.dropped];
        const fromMs = nowMs();
        await Promise.all(
            players.map((page) =>
                page.evaluate((input) => window.trial.start(input), {
                    label: segment.label,
                    carrier: segment.carrier,
                    lifetime: segment.lifetime,
                    intervalMs: segment.intervalMs ?? 100,
                    fillBytes: segment.fillBytes ?? 200,
                    randomFill: segment.randomFill ?? false
                })
            )
        );
        for (const { atSeconds, links: changed, stallMs } of segment.changes ?? []) {
            await wait(fromMs + atSeconds * 1000 - nowMs());
            if (changed !== undefined) {
                links.setLinks(changed);
            }
            if (stallMs !== undefined) {
                links.stall(stallMs);
            }
        }
        await wait(fromMs + segment.seconds * 1000 - nowMs());
        await Promise.all(players.map((page) => page.evaluate(() => window.trial.stop())));
        const toMs = nowMs();
        await wait(SEGMENT_GAP_MS);
        segments.push({
            ...segment,
            fromMs,
            toMs,
            upBytes: links.upBytes.map((bytes, player) => bytes - upBytesBefore[player]),
            dropped: links.dropped.map((count, player) => count - droppedBefore[player])
        });
        say(`segment ${segment.label}`);
    }
    const records = await Promise.all(players.map((page) => page.evaluate(() => window.trial.read())));
    await mkdir(outputDirectory, { recursive: true });
    const file = path.join(outputDirectory, `${session.name}-${suffix}.json`);
    await writeFile(file, JSON.stringify({ session: session.name, links: session.links, layout, segments, records }));
    say(`written ${file}`);
}
finally {
    await Promise.all(browsers.map((browser) => browser.close()));
    peerRelay.close();
    relays.forEach(({ server }) => server.close());
    pages.close();
    setTimeout(() => process.exit(), 500).unref();
}
