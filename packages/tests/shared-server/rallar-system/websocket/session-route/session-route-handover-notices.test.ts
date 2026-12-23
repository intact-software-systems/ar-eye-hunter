import { describe, expect, it } from 'vitest';

import type { WsConnectionHolderLease } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-lease.ts';
import { SessionRouteHandover } from '@shared-server/rallar-system/websocket/session-route/session-route-handover.ts';
import type { SessionRouteWireNotice } from '@shared-server/rallar-system/websocket/session-route/session-route-notice.ts';
import { SessionRouteView } from '@shared-server/rallar-system/websocket/session-route/session-route-view.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { createManualTimers, type ManualTimers } from '../../../../shared/resilience/manual-timers.ts';
import { TestWebSocket } from '../../../../shared/websocket/test-web-socket.ts';

const SESSION = 'session-1';
const CHANNEL = 'session-route-test';
const REPLACED = { code: 1000, reason: 'connection-replaced' };

/** The processes' one database: who holds a record of each session, the leases, and every NOTIFY not yet delivered. */
class TestCluster {
    readonly timers: ManualTimers = createManualTimers(1_000);
    readonly holderIdsBySession = new Map<string, Set<string>>();
    readonly leaseStates = new Map<string, 'live' | 'lapsing' | 'absent' | 'lapsed'>();
    readonly leaseReads: { readonly atMs: number; readonly holderIds: readonly string[]; }[] = [];
    readonly notices: SessionRouteWireNotice[] = [];
    readonly processes: TestProcess[] = [];
    readonly published: { readonly atMs: number; readonly notice: SessionRouteWireNotice; }[] = [];
    publishFailure: Error | undefined;
    openPublishes = 0;
    mostOpenPublishes = 0;

    async publish(notice: SessionRouteWireNotice): Promise<void> {
        this.openPublishes += 1;
        this.mostOpenPublishes = Math.max(this.mostOpenPublishes, this.openPublishes);
        await Promise.resolve();
        this.openPublishes -= 1;
        if (this.publishFailure) {
            throw this.publishFailure;
        }
        this.published.push({ atMs: this.timers.nowMs(), notice });
        this.notices.push(notice);
    }

    /** Delivers every published notice, and those they cause, to every process, as PostgreSQL does. */
    async deliverAll(): Promise<void> {
        await settle();
        for (let notice = this.notices.shift(); notice; notice = this.notices.shift()) {
            this.deliver(notice);
            await settle();
        }
    }

    deliver(notice: SessionRouteWireNotice): void {
        this.processes.forEach((process) => process.receive?.(notice));
    }
}

class TestProcess {
    readonly cluster: TestCluster;
    readonly holderId: string;
    readonly socketServer = new JsonWebSocketServer();
    readonly view: SessionRouteView;
    readonly handover: SessionRouteHandover;
    readonly failures: Error[] = [];
    readonly stop: () => Promise<void>;
    isOwnLeaseValid = true;
    receive: ((notice: SessionRouteWireNotice) => void) | undefined;

    constructor(cluster: TestCluster, holderId: string) {
        this.cluster = cluster;
        this.holderId = holderId;
        const nowMs = () => cluster.timers.nowMs();
        this.view = new SessionRouteView({ holderId, nowMs, isOwnLeaseValid: () => this.isOwnLeaseValid });
        this.handover = new SessionRouteHandover({
            view: this.view,
            socketServer: this.socketServer,
            cluster: {
                channel: CHANNEL,
                transport: {
                    publish: (notice) => cluster.publish(notice),
                    subscribe: (_channel, onNotice) => {
                        this.receive = onNotice;
                        return Promise.resolve();
                    }
                },
                sessionHolders: {
                    readSessionHolderIds: (sessionId) => Promise.resolve([...cluster.holderIdsBySession.get(sessionId) ?? []])
                },
                leases: {
                    readHolderLeases: (holderIds) => {
                        cluster.leaseReads.push({ atMs: nowMs(), holderIds });
                        return Promise.resolve(holderIds.map((id) => toLease(id, cluster.leaseStates.get(id) ?? 'live')));
                    }
                }
            },
            timers: cluster.timers,
            nowMs,
            onFailure: (error) => this.failures.push(error)
        });
        this.stop = this.handover.start();
        cluster.processes.push(this);
    }

    /** What the upgrade route does once the connect committed. */
    async connect(generationVersion: number, sessionId = SESSION): Promise<TestWebSocket | undefined> {
        const registered = await this.register(generationVersion, sessionId);
        if (registered.status !== 'registered') {
            return undefined;
        }
        const socket = new TestWebSocket('ws://session');
        socket.open();
        const context = new ConnectionContext({ id: sessionId, socket, generationId: `g${generationVersion}` });
        this.socketServer.registerConnection(context, generationVersion);
        if (registered.claim) {
            this.handover.publishClaim(registered.claim);
        }
        return socket;
    }

    async connectAndFailUpgrade(generationVersion: number): Promise<void> {
        await this.register(generationVersion, SESSION);
        this.handover.closeGeneration(SESSION, `g${generationVersion}`, generationVersion);
    }

    async register(generationVersion: number, sessionId: string): Promise<SessionRouteView.ConnectResult> {
        const startedAtMs = this.handover.getConnectStartMs();
        const holderIds = this.cluster.holderIdsBySession.get(sessionId) ?? new Set();
        this.cluster.holderIdsBySession.set(sessionId, holderIds.add(this.holderId));
        const predecessorHolderIds = await this.handover.readPredecessorHolderIds(sessionId, generationVersion);
        const generationId = `g${generationVersion}`;
        return this.handover.registerConnect({ sessionId, generationId, generationVersion, predecessorHolderIds, startedAtMs });
    }

    route(generationVersion: number): SessionRouteView.Route {
        return this.view.resolveRoute(SESSION, `g${generationVersion}`);
    }
}

function toLease(holderId: string, state: 'live' | 'lapsing' | 'absent' | 'lapsed'): WsConnectionHolderLease {
    return state === 'lapsed' ? { holderId, state, lapsedAtEpochMs: 0 } : { holderId, state };
}

async function settle(): Promise<void> {
    await new Promise((resolve) => setImmediate(resolve));
}

function createProcesses(): { cluster: TestCluster; a: TestProcess; b: TestProcess; c: TestProcess; } {
    const cluster = new TestCluster();
    return { cluster, a: new TestProcess(cluster, 'a'), b: new TestProcess(cluster, 'b'), c: new TestProcess(cluster, 'c') };
}

describe('SessionRouteHandover', () => {
    it('publishes and reads nothing for a session no other process has a record of', async () => {
        const { cluster, a } = createProcesses();

        await a.connect(1);
        await a.connect(2);
        await cluster.timers.advance(30_000);

        expect(a.route(2)).toBe('here');
        expect(cluster.published).toEqual([]);
        expect(cluster.leaseReads).toEqual([]);
    });

    it('closes the predecessor\'s socket at the claim and serves the session once that process released it', async () => {
        const { cluster, a, b } = createProcesses();
        const older = await a.connect(1);
        const newer = await b.connect(2);
        expect(b.route(2)).toBe('uncertain');

        await cluster.deliverAll();

        expect(older?.closedWith).toEqual(REPLACED);
        expect(newer?.closedWith).toBeUndefined();
        expect(a.route(1)).toBe('elsewhere');
        expect(b.route(2)).toBe('here');
        expect(cluster.published.map(({ notice }) => notice.kind)).toEqual(['session-route-claim', 'session-route-release']);
    });

    it('closes an older socket left behind by a predecessor that is already gone', async () => {
        const { cluster, a, b, c } = createProcesses();
        const oldest = await a.connect(1);
        await b.connect(2);
        cluster.notices.length = 0;
        cluster.holderIdsBySession.get(SESSION)?.delete('b');

        await c.connect(3);
        await cluster.deliverAll();

        expect(oldest?.closedWith).toEqual(REPLACED);
        expect(c.route(3)).toBe('here');
    });

    it.each(['session-route-claim', 'session-route-release'] as const)('makes a lost %s good one second later', async (lost) => {
        const { cluster, a, b } = createProcesses();
        const older = await a.connect(1);
        await b.connect(2);
        await settle();
        while (cluster.notices[0]?.kind !== lost) {
            cluster.deliver(cluster.notices.shift()!);
            await settle();
        }
        cluster.notices.length = 0;
        await cluster.deliverAll();
        expect(b.route(2)).toBe('uncertain');

        await cluster.timers.advance(1_000);
        await cluster.deliverAll();

        expect(older?.closedWith).toEqual(REPLACED);
        expect(b.route(2)).toBe('here');
        await cluster.timers.advance(60_000);
        expect(cluster.notices).toEqual([]);
    });

    it('keeps a newer socket of the same process open when a stale, repeated claim arrives', async () => {
        const { cluster, a, b } = createProcesses();
        await a.connect(1);
        await b.connect(2);
        await settle();
        const [claim] = cluster.notices;
        const returned = await a.connect(3);
        await cluster.deliverAll();

        cluster.deliver(claim!);
        cluster.deliver(claim!);
        await cluster.deliverAll();

        expect(returned?.closedWith).toBeUndefined();
        expect(a.route(3)).toBe('here');
        expect(b.route(2)).toBe('elsewhere');
    });

    it('settles three processes on the newest connection whatever order its notices arrive in', async () => {
        const { cluster, a, b, c } = createProcesses();
        const sockets = [await a.connect(1), await b.connect(2)];
        await c.connect(3);
        await settle();

        cluster.notices.reverse();
        await cluster.deliverAll();
        await cluster.timers.advance(1_000);
        await cluster.deliverAll();

        expect(sockets.map((socket) => socket?.closedWith)).toEqual([REPLACED, REPLACED]);
        expect([a.route(1), b.route(2), c.route(3)]).toEqual(['elsewhere', 'elsewhere', 'here']);
    });

    it('refuses a connect whose session a newer connection claimed while it was on its way to its socket', async () => {
        const { cluster, a, b } = createProcesses();
        cluster.holderIdsBySession.set(SESSION, new Set(['a']));
        await b.connect(2);
        await cluster.deliverAll();
        expect(b.route(2)).toBe('here');

        expect(await a.connect(1)).toBeUndefined();
    });

    it('goes on claiming after its socket closed, until the older socket elsewhere is closed too', async () => {
        const { cluster, a, b } = createProcesses();
        const older = await a.connect(1);
        await b.connect(2);
        await settle();
        cluster.notices.length = 0;
        b.socketServer.dispatchConnectionClose(b.socketServer.connections.get(SESSION)!, 1001, 'gone');

        await cluster.timers.advance(1_000);
        await cluster.deliverAll();

        expect(older?.closedWith).toEqual(REPLACED);
        expect([a.route(1), b.route(2)]).toEqual(['elsewhere', 'elsewhere']);
        await cluster.timers.advance(60_000);
        expect(cluster.notices).toEqual([]);
    });

    it('claims for a committed connect whose socket never opened: it replaced the older one all the same', async () => {
        const { cluster, a, b } = createProcesses();
        const older = await a.connect(1);
        await b.connectAndFailUpgrade(2);

        await cluster.timers.advance(1_000);
        await cluster.deliverAll();

        expect(older?.closedWith).toEqual(REPLACED);
        expect(b.view.getUnansweredClaims()).toEqual([]);
    });

    it('closes its own older socket when the connect that replaced it got none', async () => {
        const { a } = createProcesses();
        const older = await a.connect(1);

        await a.connectAndFailUpgrade(2);

        expect(older?.closedWith).toEqual(REPLACED);
        expect(a.route(1)).toBe('elsewhere');
    });

    it('releases only once its older socket is closed: a close that throws is reported and tried again', async () => {
        const { cluster, a, b } = createProcesses();
        const older = await a.connect(1);
        const close = older!.close.bind(older);
        older!.close = () => {
            throw new Error('close refused');
        };
        await b.connect(2);
        await cluster.deliverAll();
        expect(b.route(2)).toBe('uncertain');
        expect(a.failures.map((failure) => failure.message)).toEqual(['Replaced socket was not closed']);

        older!.close = close;
        await cluster.timers.advance(1_000);
        await cluster.deliverAll();

        expect(older?.closedWith).toEqual(REPLACED);
        expect(b.route(2)).toBe('here');
    });

    it('closes an older socket its view no longer knows before it releases', async () => {
        const { cluster, a, b } = createProcesses();
        const older = await a.connect(1);
        await a.register(2, SESSION);
        a.view.closeGeneration(SESSION, 'g2');

        await b.connect(3);
        await cluster.deliverAll();

        expect(older?.closedWith).toEqual(REPLACED);
        expect(b.route(3)).toBe('here');
    });

    it('answers no older claim from the moment it reads its predecessors, before the connect registers', async () => {
        const { cluster, a, b } = createProcesses();
        const reading = b.handover.readPredecessorHolderIds(SESSION, 2);
        cluster.holderIdsBySession.set(SESSION, new Set(['b']));
        await a.connect(1);
        await cluster.deliverAll();

        expect(a.route(1)).toBe('uncertain');
        expect(await reading).toEqual([]);
        expect(cluster.published.filter(({ notice }) => notice.kind === 'session-route-release')).toEqual([]);
    });

    it('closes its older socket for a claim after its own lease ran out, and releases nothing', async () => {
        const { cluster, a, b } = createProcesses();
        const older = await a.connect(1);
        a.isOwnLeaseValid = false;

        await b.connect(2);
        await cluster.deliverAll();

        expect(older?.closedWith).toEqual(REPLACED);
        expect(cluster.published.map(({ notice }) => notice.kind)).toEqual(['session-route-claim']);
        expect(b.route(2)).toBe('uncertain');
    });

    it.each(['lapsed', 'absent'] as const)('serves the session once the awaited process\'s lease reads %s', async (state) => {
        const { cluster, a, b } = createProcesses();
        await a.connect(1);
        a.receive = undefined;
        await b.connect(2);
        await cluster.timers.advance(20_000);
        await cluster.deliverAll();
        cluster.leaseStates.set('a', 'lapsing');
        await cluster.timers.advance(5_000);
        expect(b.route(2)).toBe('uncertain');

        cluster.leaseStates.set('a', state);
        await cluster.timers.advance(5_000);

        expect(b.route(2)).toBe('here');
        const gaps = cluster.leaseReads.slice(1).map((read, index) => read.atMs - cluster.leaseReads[index]!.atMs);
        expect(Math.max(...gaps)).toBeLessThanOrEqual(5_000);
        expect(Math.min(...gaps)).toBeGreaterThanOrEqual(4_000);
        expect(cluster.leaseReads.every((read) => read.holderIds.join() === 'a')).toBe(true);
    });

    it('publishes at most eleven claims per session while a dead process\'s lease of two minutes runs out, one at a time', async () => {
        const { cluster, b } = createProcesses();
        cluster.processes.shift()!.receive = undefined;
        const sessionIds = Array.from({ length: 75 }, (_unused, index) => `session-${index}`);
        for (const sessionId of sessionIds) {
            cluster.holderIdsBySession.set(sessionId, new Set(['a']));
            await b.connect(2, sessionId);
        }
        await settle();
        cluster.mostOpenPublishes = 0;

        await cluster.timers.advance(121_000);
        cluster.leaseStates.set('a', 'lapsed');
        await cluster.timers.advance(5_000);

        expect(cluster.published).toHaveLength(75 * 11);
        expect(cluster.mostOpenPublishes).toBe(1);
        expect(b.view.getUnansweredClaims()).toEqual([]);
        const atMs = cluster.published.filter(({ notice }) => notice.sessionId === 'session-0').map((entry) => entry.atMs - 1_000);
        expect(atMs).toEqual([0, 1_000, 3_000, 7_000, 15_000, 31_000, 47_000, 63_000, 79_000, 95_000, 111_000]);
    });

    it('reports a claim that could not be published and repeats it', async () => {
        const { cluster, a, b } = createProcesses();
        const older = await a.connect(1);
        cluster.publishFailure = new Error('database gone');
        await b.connect(2);
        await cluster.timers.advance(1_000);
        expect(b.failures.map((failure) => failure.message)).toEqual([
            'session-route-claim notice was not published',
            'Session route claim repeat failed'
        ]);
        expect(b.failures[0]?.cause).toBe(cluster.publishFailure);

        cluster.publishFailure = undefined;
        await cluster.timers.advance(4_000);
        await cluster.deliverAll();

        expect(older?.closedWith).toEqual(REPLACED);
        expect(b.route(2)).toBe('here');
    });

    it('answers no claim once it stopped receiving, while its own socket is still open', async () => {
        const { cluster, a, b } = createProcesses();
        const older = await a.connect(1);
        a.handover.stopReceivingNotices();

        await b.connect(2);
        await cluster.deliverAll();

        expect(older?.closedWith).toBeUndefined();
        expect(cluster.published.map(({ notice }) => notice.kind)).toEqual(['session-route-claim']);
        expect(b.route(2)).toBe('uncertain');
    });

    it('publishes no further claim once its stop began', async () => {
        const { cluster, b } = createProcesses();
        for (const sessionId of ['session-1', 'session-2']) {
            cluster.holderIdsBySession.set(sessionId, new Set(['a']));
            await b.connect(2, sessionId);
        }
        await settle();
        cluster.published.length = 0;
        let stopped: Promise<void> | undefined;
        const publish = cluster.publish.bind(cluster);
        cluster.publish = async (notice) => {
            stopped = b.stop();
            await publish(notice);
        };

        await cluster.timers.advance(1_000);
        await stopped;

        expect(cluster.published).toHaveLength(1);
    });

    it('publishes, reads and answers nothing after its stop', async () => {
        const { cluster, a, b } = createProcesses();
        await a.connect(1);
        await b.connect(2);
        await settle();
        await b.stop();
        await a.stop();

        await cluster.deliverAll();
        await cluster.timers.advance(20_000);

        expect(cluster.published).toHaveLength(1);
        expect(cluster.leaseReads).toEqual([]);
        expect(b.route(2)).toBe('uncertain');
    });

    it('serves every connection at once where this process is the only one', async () => {
        const view = new SessionRouteView({ holderId: 'only', nowMs: () => 0, isOwnLeaseValid: () => true });
        const socketServer = new JsonWebSocketServer();
        const timers = createManualTimers(0);
        const handover = new SessionRouteHandover({
            view,
            socketServer,
            cluster: undefined,
            timers,
            nowMs: () => 0,
            onFailure: (error) => {
                throw error;
            }
        });
        const stop = handover.start();

        expect(await handover.readPredecessorHolderIds(SESSION, 1)).toEqual([]);
        expect(handover.registerConnect({ sessionId: SESSION, generationId: 'g1', generationVersion: 1, predecessorHolderIds: [], startedAtMs: 0 }))
            .toEqual({ status: 'registered', claim: undefined });
        expect(view.resolveRoute(SESSION, 'g1')).toBe('here');
        expect(timers.pendingCount()).toBe(0);
        await stop();
    });
});
