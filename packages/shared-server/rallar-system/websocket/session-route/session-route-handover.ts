import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { startDrainableRepeating } from '@shared/resilience/timing/start-drainable-repeating.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import type { WsConnectionHolderLeaseReader } from '../../client-state/connection-holder/ws-connection-holder-lease.ts';
import type { WsSessionHolderReader } from '../../client-state/connection-holder/ws-session-holder-reader.ts';
import {
    encodeSessionRouteNotice,
    type SessionRouteClaim,
    type SessionRouteNotice,
    type SessionRouteWireNotice
} from './session-route-notice.ts';
import type { SessionRouteView } from './session-route-view.ts';

/** How often unanswered claims are looked at; nothing is read or published while none is unanswered. */
export const SESSION_ROUTE_REPEAT_INTERVAL_MS = 1_000;

/** With the run interval, awaited holders' leases are read at most 5 s apart. */
export const SESSION_ROUTE_LEASE_READ_INTERVAL_MS = 4_000;

/**
 * An unanswered claim is repeated after 1 s, then 2, 4, 8 and every 16 s: a lost notice costs a second, and a dead
 * process's many sessions cost eleven notices each, not 120, until its lease lapses.
 */
const CLAIM_REPEAT_BACKOFF: FailureBackoff.Config = { baseMs: SESSION_ROUTE_REPEAT_INTERVAL_MS, maxMs: 16_000 };

export namespace SessionRouteHandover {
    export interface NoticeTransport {
        publish(notice: SessionRouteWireNotice): Promise<void>;
        subscribe(channel: string, onNotice: (notice: SessionRouteWireNotice) => void): Promise<void>;
    }

    /** The API processes that share the database, this one included. */
    export interface Cluster {
        readonly transport: NoticeTransport;
        readonly channel: string;
        readonly sessionHolders: WsSessionHolderReader;
        readonly leases: WsConnectionHolderLeaseReader;
    }

    export interface Dependencies {
        readonly view: SessionRouteView;
        readonly socketServer: Pick<JsonWebSocketServer, 'closeReplacedConnection' | 'onWebsocketCallbacksDo'>;
        /** Absent where this process is the only one: no other can hold a socket of a session. */
        readonly cluster: Cluster | undefined;
        readonly timers: Timers;
        /** The clock the view reads. */
        readonly nowMs: () => number;
        readonly onFailure: (error: Error) => void;
    }
}

interface ClaimRepeats {
    readonly generationVersion: number;
    readonly backoff: FailureBackoff;
}

/**
 * Moves a session's connection between API processes: a new connection claims the session, and the process of an older
 * one closes that socket and answers with a release. It writes no row; a lost notice is made good by repeating the claim.
 */
export class SessionRouteHandover {
    readonly #dependencies: SessionRouteHandover.Dependencies;
    readonly #claimRepeats = new Map<string, ClaimRepeats>();
    #nextLeaseReadAtMs = Number.NEGATIVE_INFINITY;
    #receiving = true;

    constructor(dependencies: SessionRouteHandover.Dependencies) {
        this.#dependencies = dependencies;
    }

    /** Before the first socket opens. The stop resolves once the run in flight settles. */
    start(): () => Promise<void> {
        const { view, socketServer, cluster, timers, onFailure } = this.#dependencies;
        socketServer.onWebsocketCallbacksDo('session-route-handover', {
            onClose: (connection) => view.closeGeneration(connection.id, connection.generationId)
        });
        if (cluster === undefined) {
            return () => Promise.resolve();
        }
        cluster.transport.subscribe(cluster.channel, (notice) => this.#applyNotice(notice))
            .catch((error) => onFailure(toFailure('Session route notice subscription failed', toError(error))));
        const stopRepeating = startDrainableRepeating({
            timers,
            intervalMs: SESSION_ROUTE_REPEAT_INTERVAL_MS,
            firstRun: 'after-interval',
            retryBackoff: { baseMs: SESSION_ROUTE_REPEAT_INTERVAL_MS, maxMs: SESSION_ROUTE_LEASE_READ_INTERVAL_MS },
            onFailure: (error) => onFailure(toFailure('Session route claim repeat failed', error)),
            run: async (stopping) => await this.#repeatUnansweredClaims(cluster, stopping)
        });
        return async () => {
            this.stopReceivingNotices();
            await stopRepeating();
        };
    }

    /** A fenced process answers no claim: its open sockets could still deliver what its release says they do not. */
    stopReceivingNotices(): void {
        this.#receiving = false;
    }

    /** Read before the connect is enqueued, so that its age covers the whole wait for its commit. */
    getConnectStartMs(): number {
        return this.#dependencies.nowMs();
    }

    /** After the connect committed: every process that may still serve an older connection of the session. */
    async readPredecessorHolderIds(sessionId: string, generationVersion: number): Promise<readonly string[]> {
        this.#dependencies.view.rememberCommitted(sessionId, generationVersion);
        return await this.#dependencies.cluster?.sessionHolders.readSessionHolderIds(sessionId) ?? [];
    }

    /** The socket must open in the turn this answers `registered`: a claim closes only a socket it finds open. */
    registerConnect(connect: SessionRouteView.Connect): SessionRouteView.ConnectResult {
        return this.#dependencies.view.registerConnect(connect);
    }

    /** Once the socket is open. A claim that is not published is repeated as an unanswered one is. */
    publishClaim(claim: SessionRouteClaim): void {
        this.#scheduleRepeat(claim);
        this.#publishOrReport(claim);
    }

    /**
     * For a committed connect that got no socket: no close event will name it. It replaced the session's older
     * connections all the same, so an older socket here closes, and one elsewhere at the claim of a registered connect.
     */
    closeGeneration(sessionId: string, generationId: string, generationVersion: number): void {
        this.#dependencies.view.closeGeneration(sessionId, generationId);
        this.#closeReplacedConnection(sessionId, generationVersion);
    }

    /**
     * One synchronous turn: the release says that no older socket of the session is open here, so it follows the close
     * of whichever is, known to the view or not. Where the close fails the claim stays unanswered and is repeated.
     */
    #applyNotice(notice: SessionRouteNotice): void {
        const { view } = this.#dependencies;
        if (!this.#receiving) {
            return;
        }
        if (notice.kind === 'session-route-release') {
            view.applyRelease(notice);
            return;
        }
        if (!this.#closeReplacedConnection(notice.sessionId, notice.generationVersion)) {
            return;
        }
        const release = view.applyClaim(notice);
        if (release !== undefined) {
            this.#publishOrReport(release);
        }
    }

    /** False when a socket older than the version may still be open. */
    #closeReplacedConnection(sessionId: string, generationVersion: number): boolean {
        const { socketServer, onFailure } = this.#dependencies;
        try {
            socketServer.closeReplacedConnection(sessionId, generationVersion);
            return true;
        }
        catch (error) {
            onFailure(toFailure('Replaced socket was not closed', toError(error)));
            return false;
        }
    }

    /** One notice at a time, so that many unanswered claims never take more than one database connection. */
    async #repeatUnansweredClaims(cluster: SessionRouteHandover.Cluster, stopping: AbortSignal): Promise<void> {
        await this.#removeLapsedHolders(cluster);
        const claims = this.#dependencies.view.getUnansweredClaims();
        this.#forgetAnsweredClaims(claims);
        for (const claim of claims) {
            if (stopping.aborted) {
                return;
            }
            if (this.#isRepeatDue(claim)) {
                await this.#publish(claim);
                this.#scheduleRepeat(claim);
            }
        }
    }

    /**
     * An absent lease is as good as a lapsed one: a process names itself as holder only while its lease row exists,
     * registers that row once, and stops serving when it cannot renew it; the row is deleted long after its lapse.
     */
    async #removeLapsedHolders(cluster: SessionRouteHandover.Cluster): Promise<void> {
        const { view, nowMs } = this.#dependencies;
        const holderIds = [...new Set(view.getUnansweredClaims().flatMap((claim) => claim.awaitedHolderIds))];
        if (holderIds.length === 0 || nowMs() < this.#nextLeaseReadAtMs) {
            return;
        }
        for (const lease of await cluster.leases.readHolderLeases(holderIds)) {
            if (lease.state === 'lapsed' || lease.state === 'absent') {
                view.removeLapsedHolder(lease.holderId);
            }
        }
        this.#nextLeaseReadAtMs = nowMs() + SESSION_ROUTE_LEASE_READ_INTERVAL_MS;
    }

    #forgetAnsweredClaims(unanswered: readonly SessionRouteClaim[]): void {
        const sessionIds = new Set(unanswered.map((claim) => claim.sessionId));
        for (const sessionId of this.#claimRepeats.keys()) {
            if (!sessionIds.has(sessionId)) {
                this.#claimRepeats.delete(sessionId);
            }
        }
    }

    #isRepeatDue(claim: SessionRouteClaim): boolean {
        return this.#findRepeats(claim)?.backoff.getRetryAtMs(this.#dependencies.nowMs()) === undefined;
    }

    #scheduleRepeat(claim: SessionRouteClaim): void {
        const repeats = this.#findRepeats(claim) ?? {
            generationVersion: claim.generationVersion,
            backoff: new FailureBackoff(CLAIM_REPEAT_BACKOFF)
        };
        repeats.backoff.recordFailure(this.#dependencies.nowMs());
        this.#claimRepeats.set(claim.sessionId, repeats);
    }

    #findRepeats(claim: SessionRouteClaim): ClaimRepeats | undefined {
        const repeats = this.#claimRepeats.get(claim.sessionId);
        return repeats?.generationVersion === claim.generationVersion ? repeats : undefined;
    }

    #publishOrReport(notice: SessionRouteNotice): void {
        this.#publish(notice).catch((error) =>
            this.#dependencies.onFailure(toFailure(`${notice.kind} notice was not published`, toError(error)))
        );
    }

    async #publish(notice: SessionRouteNotice): Promise<void> {
        const { cluster, onFailure } = this.#dependencies;
        if (cluster === undefined) {
            return;
        }
        const encoded = encodeSessionRouteNotice(notice, cluster.channel);
        if (encoded.right === undefined) {
            onFailure(new Error(`${notice.kind} notice is too large to publish: ${encoded.left?.bytes} bytes`));
            return;
        }
        await cluster.transport.publish(encoded.right);
    }
}

function toFailure(message: string, cause: Error): Error {
    return new Error(message, { cause });
}
