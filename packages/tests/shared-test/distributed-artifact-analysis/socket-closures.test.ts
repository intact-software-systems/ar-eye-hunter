import { computeSocketClosures } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-socket-closures.ts';
import { expect, it } from 'vitest';

const browser = {
    sent: [],
    received: [],
    lastActivityAtEpochMs: 9,
    createdAtEpochMs: 1,
    openedAtEpochMs: 2,
    closeRequestedAtEpochMs: null,
    closedAtEpochMs: 10,
    code: 1006,
    wasClean: false
};
const input = {
    pressureStartedAtEpochMs: 8,
    firstCleanupAtEpochMs: 20,
    browsers: [[browser], [{ ...browser, closedAtEpochMs: 20 }], []],
    server: [{ kind: 'open', socket: 1, atEpochMs: 3, code: null }, { kind: 'close-requested', socket: 1, atEpochMs: 9, code: 1001 }, {
        kind: 'close',
        socket: 1,
        atEpochMs: 11,
        code: 1001
    }, { kind: 'close', socket: 2, atEpochMs: 20, code: 1000 }],
    timings: [{ component: 'http', operation: 'request', method: 'GET', path: '/api/private/formation', durationMs: 2500, atEpochMs: 12 }]
};

it('keeps independent browser and server observations strictly before cleanup, without inferring a match', () => {
    const report = computeSocketClosures(input);
    expect(report).toMatchObject({
        observedAgents: 2,
        serverOpens: 1,
        browserCloses: [{ atEpochMs: 10, requested: false, code: 1006, wasClean: false }],
        serverCloses: [{ atEpochMs: 11, requested: true, code: 1001 }],
        formation: { measured: 1, max: 2500 }
    });
    expect(JSON.stringify(report)).not.toContain('private');
});
it('does not attribute shutdown without a known cleanup boundary', () => {
    expect(computeSocketClosures({ ...input, firstCleanupAtEpochMs: null })).toBeNull();
});

it('isolates server pressure by socket and cutoff without claiming an idle cause', () => {
    const event = (kind: string, socket: number, atEpochMs: number) => ({ kind, socket, atEpochMs, code: null });
    const server = [
        event('open', 1, 1),
        event('open', 2, 2),
        event('sent', 1, 3),
        event('backpressure', 1, 5),
        event('drain', 1, 6),
        event('dropped', 2, 8),
        event('send-error', 2, 9),
        { ...event('close', 1, 14), lastActivityAtEpochMs: 5 },
        event('dropped', 2, 20)
    ];
    expect(computeSocketClosures({ ...input, server })).toMatchObject({
        serverTraffic: { sendingSockets: 1, backpressured: 1, dropped: 1, drains: 1, sendErrors: 1 },
        serverCloses: [{ quietMs: 9, backpressured: 1, dropped: 0, drains: 1, sendErrors: 0 }]
    });
});

it('aligns independent active sockets by UTC second and clips at cleanup, retaining silent intervals', () => {
    const server = [
        { kind: 'open', socket: 1, atEpochMs: 1, lastActivityAtEpochMs: 1, code: null },
        { kind: 'received', socket: 1, atEpochMs: 777, lastActivityAtEpochMs: 777, code: null },
        { kind: 'sent', socket: 1, atEpochMs: 2010, lastActivityAtEpochMs: 2010, code: null },
        { kind: 'backpressure', socket: 1, atEpochMs: 2011, lastActivityAtEpochMs: 2011, code: null },
        { kind: 'close', socket: 1, atEpochMs: 2099, lastActivityAtEpochMs: 2011, code: 1006 }
    ];
    const browsers = [[{ ...browser, sent: [700], received: [2020], lastActivityAtEpochMs: 2020, closedAtEpochMs: 2100 }]];
    const result = computeSocketClosures({ ...input, firstCleanupAtEpochMs: 2100, pressureStartedAtEpochMs: 650, browsers, server });
    expect(result?.timeline).toEqual([
        { secondStartAfterPressureMs: -650, browserSent: 1, browserReceived: 0, apiSent: 0, apiReceived: 1 },
        { secondStartAfterPressureMs: 350, browserSent: 0, browserReceived: 0, apiSent: 0, apiReceived: 0 },
        { secondStartAfterPressureMs: 1350, browserSent: 0, browserReceived: 1, apiSent: 1, apiReceived: 0 }
    ]);
    expect(result?.serverCloses).toMatchObject([{ socket: 1, ageMs: 2098, quietMs: 88, afterPressureMs: 1449 }]);
    expect(result?.browserCloses).toEqual([]);
    expect(computeSocketClosures(input)?.browserCloses).toMatchObject([{ ageMs: 8, quietMs: 1, afterPressureMs: 2 }]);
    expect(computeSocketClosures({ ...input, pressureStartedAtEpochMs: null })?.timeline).toBeNull();
});

it('reports unknown age for a close without prior open evidence', () => {
    const report = computeSocketClosures({
        ...input,
        browsers: [[{ ...browser, openedAtEpochMs: null }]],
        server: [{ kind: 'close', socket: 1, atEpochMs: 13, code: 1006 }]
    });
    expect(report?.serverCloses).toMatchObject([{ ageMs: null }]);
    expect(report?.browserCloses).toMatchObject([{ ageMs: null }]);
});

it('retains native callbacks on both sides of pressure onset without counting application traffic or teardown', () => {
    const server = ['open', 'ping', 'pong', 'pong', 'pong'].map((kind, i) => ({
        kind,
        socket: 1,
        code: null,
        atEpochMs: [1, 5, 8, 19, 20][i],
        lastActivityAtEpochMs: 1
    }));
    const report = computeSocketClosures({ ...input, server });
    expect(report?.keepalives).toEqual([
        { kind: 'ping', socket: 1, atEpochMs: 5, ageMs: 4, quietMs: 4, afterPressureMs: -3 },
        { kind: 'pong', socket: 1, atEpochMs: 8, ageMs: 7, quietMs: 7, afterPressureMs: 0 },
        { kind: 'pong', socket: 1, atEpochMs: 19, ageMs: 18, quietMs: 18, afterPressureMs: 11 }
    ]);
    expect(report?.timeline).toMatchObject([{ apiReceived: 0, apiSent: 0 }]);
});
