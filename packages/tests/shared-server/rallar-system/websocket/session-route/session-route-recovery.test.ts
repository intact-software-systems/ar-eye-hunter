import { describe, expect, it } from 'vitest';

import type { SessionRouteNotice } from '@shared-server/rallar-system/websocket/session-route/session-route-notice.ts';

import { createProcesses, SESSION, settle, type TestCluster } from './session-route-test-cluster.ts';

const REPLACED = { code: 1000, reason: 'connection-replaced' };
const REPLACEMENT_NOT_OPEN = { code: 1012, reason: 'replacement-not-open' };

/** Delivers every notice as it is published, second by second. */
async function run(cluster: TestCluster, seconds: number): Promise<void> {
    for (let second = 0; second < seconds; second += 1) {
        await cluster.timers.advance(1_000);
        await cluster.deliverAll();
    }
}

function countClaims(cluster: TestCluster): number {
    return cluster.published.filter(({ notice }) => notice.kind === 'session-route-claim').length;
}

describe('The end of a claim nobody answers', () => {
    it('comes within five seconds of the older connection\'s disconnect, though its process lives and has its lease', async () => {
        const { cluster, a, b } = createProcesses();
        await a.connect(1);
        a.receive = undefined;
        await b.connect(2);
        await run(cluster, 12);
        expect(b.route(2)).toBe('awaiting-holders');
        expect(cluster.recordReads.every(({ recordKeys }) => recordKeys.join() === 'a:session-1:g1')).toBe(true);

        cluster.disconnect(1);
        await run(cluster, 5);

        expect(b.route(2)).toBe('here');
        const claims = countClaims(cluster);
        await run(cluster, 60);
        expect(countClaims(cluster)).toBe(claims);
    });

    it('comes for a failed upgrade when the session went on, unanswering, at the process it awaits', async () => {
        const { cluster, a, b } = createProcesses();
        await a.connect(1);
        await b.connectAndFailUpgrade(2);
        const returned = await a.connect(3);
        cluster.disconnect(1);

        await run(cluster, 3_600);

        expect(countClaims(cluster)).toBeLessThanOrEqual(3);
        expect(cluster.leaseReads.length).toBeLessThanOrEqual(2);
        expect(b.view.getUnansweredClaims()).toEqual([]);
        expect(returned?.closedWith).toBeUndefined();
        expect(a.route(3)).toBe('here');
    });

    it('comes from the newer connection where the claim awaits that one: a record its predecessors\' read already saw', async () => {
        const { cluster, a, b } = createProcesses();
        cluster.commit('b', 2);
        cluster.commit('a', 3);
        const predecessors = await b.handover.rememberCommittedAndReadPredecessors(SESSION, 2);
        b.handover.registerConnect({ sessionId: SESSION, generationId: 'g2', generationVersion: 2, predecessors, startedAtMs: 1_000 });
        b.handover.closeGeneration(SESSION, 'g2', 2);
        cluster.disconnect(2);
        a.view.rememberCommitted(SESSION, 3);
        expect(b.view.getUnansweredClaims()).toHaveLength(1);

        await run(cluster, 15);

        expect(b.view.getUnansweredClaims()).toEqual([]);
    });

    it.each(['leases', 'records'] as const)('does not come from a failed read of the %s, which keeps no claim from being repeated', async (read) => {
        const { cluster, a, b } = createProcesses();
        await a.connect(1);
        a.receive = undefined;
        await b.connect(2);
        cluster.disconnect(1);
        cluster.failingHolderRead = read;

        await cluster.timers.advance(16_000);

        expect(b.route(2)).toBe('awaiting-holders');
        expect(cluster.published.map(({ atMs }) => atMs - 1_000)).toEqual([0, 1_000, 3_000, 7_000, 15_000]);
        expect(new Set(b.failures.map(({ message, cause }) => `${message}: ${String(cause)}`)))
            .toEqual(new Set(['Session route holder read failed: Error: database gone']));
    });

    it.each(['leases', 'records'] as const)('is looked for at most each four seconds, also while the read of the %s fails', async (read) => {
        const { cluster, a, b } = createProcesses();
        await a.connect(1);
        a.receive = undefined;
        cluster.failingHolderRead = read;
        await b.connect(2);

        await cluster.timers.advance(20_000);

        const readAtMs = cluster.leaseReads.map(({ atMs }) => atMs);
        const gaps = readAtMs.slice(1).map((atMs, index) => atMs - readAtMs[index]!);
        expect(gaps.length).toBeGreaterThanOrEqual(3);
        expect(Math.min(...gaps)).toBeGreaterThanOrEqual(4_000);
        expect(Math.max(...gaps)).toBeLessThanOrEqual(5_000);
    });

    it('is looked for 500 records a read', async () => {
        const { cluster, a, b } = createProcesses();
        a.receive = undefined;
        for (let index = 0; index < 501; index += 1) {
            cluster.commit('a', 1, `session-${index}`);
            await b.connect(2, `session-${index}`);
        }
        cluster.connections.filter(({ holderId }) => holderId === 'a').forEach((connection) => {
            connection.isRecorded = false;
        });

        await cluster.timers.advance(1_000);

        expect(cluster.recordReads.map(({ recordKeys }) => recordKeys.length)).toEqual([500, 1]);
        expect(b.view.getUnansweredClaims()).toEqual([]);
    });
});

describe('An older socket nobody claims', () => {
    it('closes at the next comparison with the database, and its process serves the session no more', async () => {
        const { cluster, a } = createProcesses();
        const older = await a.connect(1);
        cluster.commit('gone', 2);

        await cluster.timers.advance(14_999);
        expect(older?.closedWith).toBeUndefined();
        await cluster.timers.advance(1);

        expect(older?.closedWith).toEqual(REPLACED);
        expect(a.route(1)).toBe('elsewhere');
        expect(cluster.published).toEqual([]);
    });

    it('closes with a reconnect where the newer connection is no longer counted open', async () => {
        const { cluster, a } = createProcesses();
        const older = await a.connect(1);
        cluster.commit('gone', 2);
        cluster.disconnect(2);

        await cluster.timers.advance(15_000);

        expect(older?.closedWith).toEqual(REPLACEMENT_NOT_OPEN);
    });

    it('stays open while the database names no newer connection', async () => {
        const { cluster, a } = createProcesses();
        const current = await a.connect(2);
        const unlisted = await a.connect(1, 'session-2');
        cluster.connections.splice(0);
        cluster.commit('a', 2);
        cluster.disconnect(2);

        await cluster.timers.advance(60_000);

        expect(cluster.heldReads.map(({ atMs }) => atMs)).toEqual([16_000, 31_000, 46_000, 61_000]);
        expect([current?.closedWith, unlisted?.closedWith]).toEqual([undefined, undefined]);
    });

    it('stays open where it opened during the read that found the newer connection', async () => {
        const { cluster, a } = createProcesses();
        await a.connect(1);
        cluster.commit('gone', 2);
        let newest: Awaited<ReturnType<typeof a.connect>>;
        const reconnecting = new Promise<void>((resolve) => {
            const read = cluster.readNewerConnections.bind(cluster);
            cluster.readNewerConnections = async (held) => {
                const newer = await read(held);
                newest = await a.connect(3);
                resolve();
                return newer;
            };
        });

        await cluster.timers.advance(15_000);
        await reconnecting;
        await settle();

        expect(newest?.closedWith).toBeUndefined();
        expect(a.view.getUnansweredClaim(SESSION)?.generationVersion).toBe(3);
    });

    it('is looked for 500 sessions a read, and a read that fails closes nothing and keeps no other from being made', async () => {
        const { cluster, a } = createProcesses();
        const sockets = [];
        for (let index = 0; index < 1_001; index += 1) {
            sockets.push(await a.connect(1, `session-${index}`));
            cluster.commit('gone', 2, `session-${index}`);
        }
        cluster.onHeldRead = (held) => {
            if (held[0]?.sessionId === 'session-500') {
                throw new Error('page unread');
            }
        };

        await cluster.timers.advance(15_000);

        expect(cluster.heldReads.map(({ held }) => held.length)).toEqual([500, 500, 1]);
        expect(sockets.map((socket) => socket?.closedWith !== undefined)).toEqual(sockets.map((_socket, index) => index < 500 || index === 1_000));
        expect(a.failures.map((failure) => failure.message)).toEqual(['Session route reconciliation failed']);

        cluster.onHeldRead = () => undefined;
        await cluster.timers.advance(15_000);
        expect(sockets.every((socket) => socket?.closedWith)).toBe(true);
    });

    it('is looked for in no further page once the process\'s stop began', async () => {
        const { cluster, a } = createProcesses();
        for (let index = 0; index < 501; index += 1) {
            await a.connect(1, `session-${index}`);
        }
        let stopped: Promise<void> | undefined;
        cluster.onHeldRead = () => {
            stopped = a.stop();
        };

        await cluster.timers.advance(15_000);
        await stopped;

        expect(cluster.heldReads.map(({ held }) => held.length)).toEqual([500]);
    });

    it('is not looked for once the process stopped', async () => {
        const { cluster, a } = createProcesses();
        await a.connect(1);
        await a.stop();

        await cluster.timers.advance(60_000);

        expect(cluster.heldReads).toEqual([]);
    });
});

describe('What a claim says of its connection', () => {
    it('is open while its socket is, and not open in every repeat after that', async () => {
        const { cluster, a, b } = createProcesses();
        await a.connect(1);
        a.receive = undefined;
        await b.connect(2);
        await cluster.timers.advance(1_000);
        b.socketServer.dispatchConnectionClose(b.socketServer.connections.get(SESSION)!, 1006, 'lost');
        await cluster.timers.advance(2_000);

        const claims = cluster.published.map(({ notice }) => notice as SessionRouteNotice);
        expect(claims.map((claim) => claim.kind === 'session-route-claim' && claim.isOpen)).toEqual([true, true, false]);
    });

    it('is read at the publish of each repeat, not when the run of repeats began', async () => {
        const { cluster, b } = createProcesses();
        for (const sessionId of ['first', SESSION]) {
            cluster.commit('a', 1, sessionId);
            await b.connect(2, sessionId);
        }
        await settle();
        cluster.published.length = 0;
        const publish = cluster.publish.bind(cluster);
        cluster.publish = async (notice) => {
            await publish(notice);
            if (notice.sessionId === 'first') {
                b.socketServer.dispatchConnectionClose(b.socketServer.connections.get(SESSION)!, 1006, 'lost');
            }
        };

        await cluster.timers.advance(1_000);

        expect(cluster.published.map(({ notice }) => notice)).toMatchObject([
            { sessionId: 'first', isOpen: true },
            { sessionId: SESSION, isOpen: false }
        ]);
    });
});
