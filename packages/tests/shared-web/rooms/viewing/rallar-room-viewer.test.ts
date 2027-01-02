import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { RallarRoomViewer } from '@shared-web/browser/rooms/viewing/rallar-room-viewer.ts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createManualTimers, type ManualTimers } from '../../../shared/resilience/manual-timers.ts';

const connections: Connection[] = [];

class Connection extends EventTarget {
    readonly url: string;
    isClosedHere = false;
    constructor(url: URL) {
        super();
        this.url = String(url);
        connections.push(this);
    }
    close(): void {
        this.isClosedHere = true;
    }
    receive(frame: object | string): void {
        this.dispatchEvent(new MessageEvent('message', { data: typeof frame === 'string' ? frame : JSON.stringify(frame) }));
    }
    end(code: number): void {
        this.dispatchEvent(Object.assign(new Event('close'), { code }));
    }
}

const CONNECTING = { status: 'connecting', view: null };
const PAUSED = { status: 'paused', view: null };
const live = (n: number) => ({ status: 'live', view: { n } });
const view = (n: number) => ({ kind: 'view', view: { n } });

let timers: ManualTimers;
let states: RallarRoomViewer.State[];
let viewer: RallarRoomViewer;

beforeEach(() => {
    connections.length = 0;
    vi.stubGlobal('WebSocket', Connection);
    vi.stubGlobal('location', { href: 'https://play.example/watch' });
    configureApiClient({ apiBaseUrl: 'https://api.example' });
    timers = createManualTimers(0);
    states = [];
    viewer = new RallarRoomViewer('id/1', (state) => states.push(state), { timers, random: () => 1 });
    viewer.start();
});
afterEach(() => {
    viewer.stop();
    configureApiClient({});
    vi.unstubAllGlobals();
});

it('shows each view and clears it while the viewing is paused', () => {
    expect(connections.map(({ url }) => url)).toEqual(['wss://api.example/api/room-viewings/id%2F1/watch']);
    connections[0].receive(view(1));
    connections[0].receive(view(2));
    connections[0].receive({ kind: 'paused' });
    connections[0].receive({ kind: 'paused' });
    connections[0].receive(view(3));
    expect(states).toEqual([CONNECTING, live(1), live(2), PAUSED, live(3)]);
});

it('leaves no connection open when it is stopped as it starts', () => {
    viewer.stop();
    connections.length = 0;
    const stopped = new RallarRoomViewer('id', () => stopped.stop(), { timers, random: () => 1 });
    stopped.start();
    expect(connections.filter(({ isClosedHere }) => !isClosedHere)).toEqual([]);
    expect(timers.pendingCount()).toBe(0);
});

it('ends for good when the link is used up, and comes back to nothing', async () => {
    connections[0].receive(view(1));
    connections[0].end(4410);
    await timers.advance(600_000);
    expect(states.at(-1)).toEqual({ status: 'ended', view: null });
    expect(connections).toHaveLength(1);
    expect(timers.pendingCount()).toBe(0);
});

it('keeps the picture over a short loss of the connection', async () => {
    connections[0].receive(view(1));
    connections[0].end(1006);
    await timers.advance(500);
    connections[1].receive(view(2));
    expect(states).toEqual([CONNECTING, live(1), live(2)]);
});

it('clears a picture that nobody renews for ten seconds, and keeps the connection for the next view', async () => {
    connections[0].receive(view(1));
    await timers.advance(9_999);
    expect(states.at(-1)).toEqual(live(1));
    await timers.advance(1);
    expect(states.at(-1)).toEqual(CONNECTING);
    await timers.advance(10_000);
    connections[0].receive({ kind: 'paused' });
    connections[0].receive(view(2));
    expect(states.slice(-2)).toEqual([PAUSED, live(2)]);
    expect(connections).toHaveLength(1);
});

it('waits for the first word of a viewing as long as for any other', async () => {
    await timers.advance(20_000);
    connections[0].receive(view(1));
    expect(states).toEqual([CONNECTING, live(1)]);
});

it('connects again after twenty-five seconds without a word, though the connection looks alive', async () => {
    connections[0].receive(view(1));
    await timers.advance(25_000);
    expect(connections[0].isClosedHere).toBe(true);
    connections[0].receive(view(9));
    await timers.advance(500);
    expect(connections).toHaveLength(2);
    expect(states.at(-1)).toEqual(CONNECTING);
});

it('does not keep an old picture for longer because the connection is lost again and again', async () => {
    connections[0].receive(view(1));
    for (let loss = 0; loss < 3; loss++) {
        connections.at(-1)!.end(1006);
        await timers.advance(4_000);
    }
    expect(states).toEqual([CONNECTING, live(1), CONNECTING]);
});

it('stays paused while it is told so every ten seconds, and connects again once it is not', async () => {
    for (let second = 0; second < 60; second += 10) {
        connections[0].receive({ kind: 'paused' });
        await timers.advance(10_000);
    }
    expect(states).toEqual([CONNECTING, PAUSED]);
    await timers.advance(16_000);
    expect(states.at(-1)).toEqual(CONNECTING);
    expect(connections).toHaveLength(2);
});

it('waits longer after each failure, half a minute at most', async () => {
    const waits: number[] = [];
    for (let attempt = 0; attempt < 9; attempt++) {
        const from = timers.nowMs();
        const count = connections.length;
        connections.at(-1)!.end(1006);
        while (connections.length === count) {
            await timers.advance(500);
        }
        waits.push(timers.nowMs() - from);
    }
    expect(waits).toEqual([500, 1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
});

it('passes over what is no frame of a viewing', () => {
    for (const frame of ['', '{', '{"kind":"view","view":{},"room":"x"}', '{"kind":"view","view":[1]}', '{"kind":"over"}']) {
        connections[0].receive(frame);
    }
    expect(states).toEqual([CONNECTING]);
});
