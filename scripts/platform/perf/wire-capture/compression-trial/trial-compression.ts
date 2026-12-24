import { test, type Browser, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { startTownMatch } from '../../../../../tests/playwright/grumpy-town/match-browser.ts';
import { openCaptureRoom } from '../open-capture-room.ts';
import { WireRecorder, type WireCaptureFrame } from '../wire-recorder.ts';
import { ByteCountingProxy, type SocketTraffic } from './byte-counting-proxy.ts';
import { API_PORTS, PROXY_PORT, PROXY_URL, STATS_PORTS } from './compression-ports.ts';
import type { TrialMember, TrialResult } from './compression-trial-result.ts';
import { SOCKET_COMPRESSION_MODES, type SocketCompressionMode } from './socket-compression-modes.ts';

const SETTLE_MS = 5_000;
const WINDOW_MS = 20_000;
/** Apart, because the two together keep one API process fully busy, and each then sends less than it would. */
const WORKLOADS = [{ name: 'town', start: startTownRound }, { name: 'notes', start: startNoteRoom }] as const;

test.use({ baseURL: 'http://127.0.0.1:5182', viewport: { width: 390, height: 844 }, hasTouch: true });

for (const repeat of [1, 2, 3]) {
    for (const workload of WORKLOADS) {
        for (const mode of Object.keys(SOCKET_COMPRESSION_MODES) as SocketCompressionMode[]) {
            test(`${workload.name} ${mode} ${repeat}`, async ({ browser }) => {
                const proxy = new ByteCountingProxy(API_PORTS[mode]);
                await proxy.listen(PROXY_PORT);
                const recorders = await workload.start(browser);
                await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
                const socketCount = proxy.sockets.length;

                const fromMs = Date.now();
                const before = await readApiLoad(mode);
                await new Promise((resolve) => setTimeout(resolve, WINDOW_MS));
                const after = await readApiLoad(mode);
                const toMs = Date.now();

                if (proxy.sockets.length !== socketCount) {
                    throw new Error('A session reconnected while its socket was measured.');
                }
                const window = { fromMs, toMs };
                const result: TrialResult = {
                    workload: workload.name,
                    mode,
                    repeat,
                    seconds: (toMs - fromMs) / 1000,
                    apiCpuMs: after.cpuMs - before.cpuMs,
                    apiRssBytes: after.rssBytes,
                    members: await Promise.all(recorders.map((recorder) => toRow(recorder, proxy.sockets, window)))
                };
                const folder = path.resolve(import.meta.dirname, '../../../../../tmp/perf/wire/compression');
                await mkdir(folder, { recursive: true });
                await writeFile(
                    path.join(folder, `${workload.name}-${mode}-${repeat}.json`),
                    JSON.stringify(result, null, 2)
                );
                proxy.close();
            });
        }
    }
}

async function startTownRound(browser: Browser): Promise<readonly WireRecorder[]> {
    const host: Page = await browser.newPage();
    const guest: Page = await browser.newPage();
    const recorders = [new WireRecorder(host, 'host'), new WireRecorder(guest, 'guest')];
    await startTownMatch([host, guest]);
    await Promise.all([host.keyboard.down('KeyD'), guest.keyboard.down('KeyA')]);
    return recorders;
}

async function startNoteRoom(browser: Browser): Promise<readonly WireRecorder[]> {
    const { roomRef, members } = await openCaptureRoom(browser, {
        apiBaseUrl: PROXY_URL,
        label: 'compression',
        memberCount: 2,
        groupPresence: null
    });
    await members[0].page.evaluate((ref) => window.wireCaptureRoom.sendNotes(ref, 200), roomRef);
    return members.map(({ recorder }) => recorder);
}

async function toRow(
    recorder: WireRecorder,
    sockets: readonly SocketTraffic[],
    { fromMs, toMs }: Readonly<{ fromMs: number; toMs: number; }>
): Promise<TrialMember> {
    const { frames } = await recorder.record(fromMs, toMs);
    const { pathname, search } = new URL(recorder.socketUrls.at(-1)!);
    const { transfers } = sockets.find(({ target }) => target === pathname + search)!;
    const toFrameBytes = (direction: WireCaptureFrame['direction']) =>
        frames.filter((frame) => frame.direction === direction)
            .reduce((total, { text }) => total + Buffer.byteLength(text), 0);
    const toWireBytes = (direction: WireCaptureFrame['direction']) =>
        transfers.filter(({ atMs, direction: way }) => way === direction && atMs >= fromMs && atMs < toMs)
            .reduce((total, { bytes }) => total + bytes, 0);
    return {
        role: recorder.role,
        received: { frames: toFrameBytes('received'), wire: toWireBytes('received') },
        sent: { frames: toFrameBytes('sent'), wire: toWireBytes('sent') }
    };
}

async function readApiLoad(mode: SocketCompressionMode): Promise<{ cpuMs: number; rssBytes: number; }> {
    return await (await fetch(`http://127.0.0.1:${STATS_PORTS[mode]}/`)).json();
}
