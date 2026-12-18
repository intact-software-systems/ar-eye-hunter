import { computeSocketClosures } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-socket-closures.ts';
import { expect, it } from 'vitest';

const browser = { createdAtEpochMs: 1, openedAtEpochMs: 2, closeRequestedAtEpochMs: null, closedAtEpochMs: 10, code: 1006, wasClean: false };
const input = {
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
