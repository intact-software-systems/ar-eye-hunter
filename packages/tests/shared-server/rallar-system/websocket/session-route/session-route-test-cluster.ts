import type {
    HeldWsConnectionVersion,
    NewerWsConnection
} from '@shared-server/rallar-system/client-state/connection-holder/newer-ws-connection-reader.ts';
import type { WsConnectionHolderLease } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-lease.ts';
import type { SessionRouteDelivery } from '@shared-server/rallar-system/websocket/session-route/session-route-delivery.ts';
import { SessionRouteHandover } from '@shared-server/rallar-system/websocket/session-route/session-route-handover.ts';
import type { SessionRouteWireNotice } from '@shared-server/rallar-system/websocket/session-route/session-route-notice.ts';
import { SessionRouteView } from '@shared-server/rallar-system/websocket/session-route/session-route-view.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { createManualTimers, type ManualTimers } from '../../../../shared/resilience/manual-timers.ts';
import { TestWebSocket } from '../../../../shared/websocket/test-web-socket.ts';

export const SESSION = 'session-1';
export const CHANNEL = 'session-route-test';
const UNANSWERED = new Promise<void>(() => {});
const NO_LINKS: SessionRouteHandover.NoticeTransport = { publish: () => Promise.resolve(), subscribe: () => Promise.resolve() };

/** One connection's holder record and what the session's row says of it, from its commit to its disconnect. */
interface CommittedConnection {
    readonly sessionId: string;
    readonly generationVersion: number;
    readonly holderId: string;
    readonly recordKey: string;
    isRecorded: boolean;
}

/** The processes' one database: every session's connections, the leases, and every NOTIFY not yet delivered. */
export class TestCluster {
    readonly timers: ManualTimers = createManualTimers(1_000);
    readonly connections: CommittedConnection[] = [];
    readonly leaseStates = new Map<string, 'live' | 'lapsing' | 'absent' | 'lapsed'>();
    readonly leaseReads: { readonly atMs: number; readonly holderIds: readonly string[]; }[] = [];
    readonly recordReads: { readonly atMs: number; readonly recordKeys: readonly string[]; }[] = [];
    readonly heldReads: { readonly atMs: number; readonly held: readonly HeldWsConnectionVersion[]; }[] = [];
    readonly notices: SessionRouteWireNotice[] = [];
    readonly processes: TestProcess[] = [];
    readonly published: { readonly atMs: number; readonly notice: SessionRouteWireNotice; }[] = [];
    publishFailure: Error | undefined;
    /** The database refuses nothing and answers nothing any more: neither a NOTIFY nor a read of the holders. */
    isSilent = false;
    /** Which of a claimant's two reads of the holders it awaits fails, each time it is made. */
    failingHolderRead: 'leases' | 'records' | undefined;
    /** Read before each read of newer connections: it may throw, or change what the processes hold meanwhile. */
    onHeldRead: (held: readonly HeldWsConnectionVersion[]) => void = () => undefined;
    openPublishes = 0;
    mostOpenPublishes = 0;

    commit(holderId: string, generationVersion: number, sessionId = SESSION): void {
        const recordKey = `${holderId}:${sessionId}:g${generationVersion}`;
        this.connections.push({ sessionId, generationVersion, holderId, recordKey, isRecorded: true });
    }

    /** What a socket's close does once its disconnect committed. */
    disconnect(generationVersion: number): void {
        const closed = this.connections.find((connection) => connection.generationVersion === generationVersion);
        closed!.isRecorded = false;
    }

    getRecords(sessionId = SESSION): readonly CommittedConnection[] {
        return this.connections.filter((connection) => connection.sessionId === sessionId && connection.isRecorded);
    }

    async readHolderLeases(holderIds: readonly string[]): Promise<readonly WsConnectionHolderLease[]> {
        this.leaseReads.push({ atMs: this.timers.nowMs(), holderIds });
        if (this.isSilent) {
            await UNANSWERED;
        }
        this.assertHolderReadable('leases');
        return holderIds.map((id) => toLease(id, this.leaseStates.get(id) ?? 'live'));
    }

    async readDeletedRecordKeys(recordKeys: readonly string[]): Promise<readonly string[]> {
        this.recordReads.push({ atMs: this.timers.nowMs(), recordKeys });
        this.assertHolderReadable('records');
        const standing = this.connections.filter(({ isRecorded }) => isRecorded).map(({ recordKey }) => recordKey);
        return recordKeys.filter((recordKey) => !standing.includes(recordKey));
    }

    assertHolderReadable(read: 'leases' | 'records'): void {
        if (this.failingHolderRead === read) {
            throw new Error('database gone');
        }
    }

    async readNewerConnections(held: readonly HeldWsConnectionVersion[]): Promise<readonly NewerWsConnection[]> {
        this.heldReads.push({ atMs: this.timers.nowMs(), held });
        const newer = held.flatMap(({ sessionId, generationVersion }) => {
            const newest = this.connections.filter((connection) => connection.sessionId === sessionId)
                .toSorted((left, right) => right.generationVersion - left.generationVersion)[0];
            return newest && newest.generationVersion > generationVersion
                ? [{ sessionId, generationVersion: newest.generationVersion, isCountedOpen: newest.isRecorded }]
                : [];
        });
        await Promise.resolve();
        this.onHeldRead(held);
        return newer;
    }

    async publish(notice: SessionRouteWireNotice): Promise<void> {
        this.openPublishes += 1;
        this.mostOpenPublishes = Math.max(this.mostOpenPublishes, this.openPublishes);
        await Promise.resolve();
        if (this.isSilent) {
            await UNANSWERED;
        }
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

export class TestProcess {
    readonly cluster: TestCluster;
    readonly holderId: string;
    readonly socketServer: JsonWebSocketServer;
    readonly view: SessionRouteView;
    readonly handover: SessionRouteHandover;
    readonly failures: Error[] = [];
    /** For each outage of NOTIFY that ended, how many notices were not published in it. */
    readonly failedCounts: number[] = [];
    refusedDeliveries = 0;
    readonly stop: () => Promise<void>;
    isOwnLeaseValid = true;
    receive: ((notice: SessionRouteWireNotice) => void) | undefined;

    /**
     * `socketServer`: the server of a test that also delivers on these sockets; otherwise the process's own.
     * `links`: what a test lets the process send over its links; otherwise it has none.
     */
    constructor(
        cluster: TestCluster,
        holderId: string,
        socketServer = new JsonWebSocketServer(),
        links: SessionRouteHandover.NoticeTransport = NO_LINKS
    ) {
        this.cluster = cluster;
        this.holderId = holderId;
        this.socketServer = socketServer;
        const nowMs = () => cluster.timers.nowMs();
        this.view = new SessionRouteView({ holderId, nowMs, isOwnLeaseValid: () => this.isOwnLeaseValid });
        this.handover = new SessionRouteHandover({
            view: this.view,
            socketServer: this.socketServer,
            cluster: {
                channel: CHANNEL,
                links,
                notify: {
                    publish: (notice) => cluster.publish(notice),
                    subscribe: (_channel, onNotice) => {
                        this.receive = onNotice;
                        return Promise.resolve();
                    }
                },
                sessionHolders: {
                    readSessionHolderRecords: (sessionId) => Promise.resolve(cluster.getRecords(sessionId)),
                    readDeletedRecordKeys: (recordKeys) => cluster.readDeletedRecordKeys(recordKeys)
                },
                newerConnections: { readNewerConnections: (held) => cluster.readNewerConnections(held) },
                leases: { readHolderLeases: (holderIds) => cluster.readHolderLeases(holderIds) }
            },
            timers: cluster.timers,
            nowMs,
            onDeliveryRefused: () => {
                this.refusedDeliveries += 1;
            },
            onFailure: (error) => this.failures.push(error),
            onPublishedAgain: (failedCount) => this.failedCounts.push(failedCount)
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

    /** A connect that committed and got no socket; its disconnect commits at once. */
    async connectAndFailUpgrade(generationVersion: number): Promise<void> {
        await this.register(generationVersion, SESSION);
        this.handover.closeGeneration(SESSION, `g${generationVersion}`, generationVersion);
        this.cluster.disconnect(generationVersion);
    }

    async register(generationVersion: number, sessionId: string): Promise<SessionRouteView.ConnectResult> {
        const startedAtMs = this.handover.readConnectStartMs();
        this.cluster.commit(this.holderId, generationVersion, sessionId);
        const predecessors = await this.handover.rememberCommittedAndReadPredecessors(sessionId, generationVersion);
        const generationId = `g${generationVersion}`;
        return this.handover.registerConnect({ sessionId, generationId, generationVersion, predecessors, startedAtMs });
    }

    /** What a write site asks before it writes a unicast to the session's socket here, if it has one. */
    decideDelivery(sessionId = SESSION): SessionRouteDelivery {
        return this.handover.decideDelivery(this.socketServer.connections.get(sessionId));
    }

    route(generationVersion: number): SessionRouteView.Route {
        return this.view.resolveRoute(SESSION, `g${generationVersion}`);
    }
}

function toLease(holderId: string, state: 'live' | 'lapsing' | 'absent' | 'lapsed'): WsConnectionHolderLease {
    return state === 'lapsed' ? { holderId, state, lapsedAtEpochMs: 0 } : { holderId, state };
}

export async function settle(): Promise<void> {
    await new Promise((resolve) => setImmediate(resolve));
}

export function createProcesses(): { cluster: TestCluster; a: TestProcess; b: TestProcess; c: TestProcess; } {
    const cluster = new TestCluster();
    return { cluster, a: new TestProcess(cluster, 'a'), b: new TestProcess(cluster, 'b'), c: new TestProcess(cluster, 'c') };
}
