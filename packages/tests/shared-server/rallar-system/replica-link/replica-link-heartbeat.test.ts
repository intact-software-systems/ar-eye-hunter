import { describe, expect, it } from 'vitest';

import { ReplicaLinkHeartbeat } from '@shared-server/rallar-system/replica-link/replica-link-heartbeat.ts';

import { createManualTimers, type ManualTimers } from '../../../shared/resilience/manual-timers.ts';

interface TestHeartbeat {
    readonly heartbeat: ReplicaLinkHeartbeat;
    readonly timers: ManualTimers;
    /** The time each ping left. */
    readonly pings: number[];
    readUnanswered(): number;
}

function createHeartbeat(): TestHeartbeat {
    const timers = createManualTimers(0);
    const pings: number[] = [];
    const heartbeat = new ReplicaLinkHeartbeat({
        timers,
        timing: { heartbeatIntervalMs: 250, heartbeatTimeoutMs: 1_000 },
        sendPing: (sentAtMs) => pings.push(sentAtMs),
        firstPing: 'after-interval',
        pingAfterBytes: 100,
        onSilent: () => {}
    });
    return { heartbeat, timers, pings, readUnanswered: () => heartbeat.unanswered.getSentBytes() - heartbeat.unanswered.getAnsweredBytes() };
}

describe('the bytes a replica link has not been answered for', () => {
    it('are answered by a pong only as far as they were sent before its ping, for each sender', async () => {
        const { heartbeat, timers, pings, readUnanswered } = createHeartbeat();
        heartbeat.recordSent('one', 70);
        heartbeat.recordSent('two', 30);
        await timers.advance(5);
        heartbeat.recordSent('one', 60);
        heartbeat.recordSent('two', 20);

        heartbeat.recordPong(pings[0]!);

        expect(readUnanswered()).toBe(80);
        expect(heartbeat.unanswered.getBytesOf('one')).toBe(60);
        expect(heartbeat.unanswered.getBytesOf('two')).toBe(20);
    });

    it('have a ping after each `pingAfterBytes` of them, answered or not, and the next heartbeat for the rest', async () => {
        const { heartbeat, timers, pings, readUnanswered } = createHeartbeat();
        heartbeat.start();
        heartbeat.recordSent('one', 60);
        expect(pings).toEqual([]);
        await timers.advance(1);
        heartbeat.recordSent('one', 60);
        expect(pings).toEqual([1]);

        // The first ping is still unanswered: the count starts again at each ping.
        await timers.advance(1);
        heartbeat.recordSent('one', 90);
        expect(pings).toEqual([1]);
        heartbeat.recordSent('one', 10);
        expect(pings).toEqual([1, 2]);

        // With every ping answered it goes on from the last one, and a pong sends no ping of its own.
        heartbeat.recordPong(1);
        heartbeat.recordPong(2);
        heartbeat.recordSent('one', 99);
        expect(pings).toEqual([1, 2]);
        expect(readUnanswered()).toBe(99);

        await timers.advance(248);
        expect(pings).toEqual([1, 2, 250]);
        heartbeat.recordPong(250);
        heartbeat.stop();
        expect(readUnanswered()).toBe(0);
    });

    it('are answered for over a round trip longer than the heartbeat timeout, while the peer is heard', async () => {
        const { heartbeat, timers, pings, readUnanswered } = createHeartbeat();
        const roundTripMs = 1_200;
        heartbeat.start();
        heartbeat.recordSent('one', 90);

        for (let elapsedMs = 0; elapsedMs < 2 * roundTripMs; elapsedMs += 50) {
            await timers.advance(50);
            heartbeat.recordHeard();
            for (const sentAtMs of pings.filter((sentAtMs) => sentAtMs === timers.nowMs() - roundTripMs)) {
                heartbeat.recordPong(sentAtMs);
            }
        }
        heartbeat.stop();

        expect(readUnanswered()).toBe(0);
        expect(heartbeat.getRoundTripMs()).toBeUndefined();
    });
});
