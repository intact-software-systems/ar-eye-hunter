import type { WsSessionHolderRecord } from '../../client-state/connection-holder/ws-session-holder-reader.ts';
import type { SessionRouteClaim, SessionRouteRelease } from './session-route-notice.ts';

/**
 * How long a version is remembered once nothing here claims for it. A connect that began longer ago is refused by its
 * age, so no connect outlives the memory that would refuse it, whatever completion wait a deployment configures.
 */
export const SESSION_ROUTE_RETENTION_MS = 120_000;

export namespace SessionRouteView {
    export interface Dependencies {
        /** This process, as claims and releases name it. */
        readonly holderId: string;
        /** A monotonic clock: a step back could let an old connect outlive the version that refuses it. */
        readonly nowMs: () => number;
        /**
         * False from the moment another process may take this one's lease for lapsed, read at each decision: a process
         * resumed from a pause goes on with what it was doing before any timer tells it that its lease ran out.
         */
        readonly isOwnLeaseValid: () => boolean;
    }

    /**
     * `uncertain`: an older connection may still be served elsewhere, or this process's own lease ran out and a newer
     * one may be. A live message is never redirected, so a connection held here is not answered `elsewhere`. No
     * delivery asks for the route yet.
     */
    export type Route = 'here' | 'elsewhere' | 'uncertain';

    /**
     * EXPERIMENT (route rule, never merge): the route with `uncertain` split by its cause. `own-lease` when this
     * process's lease is not valid, whether or not another holder is awaited too; `awaited-holders` when the lease is
     * valid and an older connection's holder has not answered.
     */
    export type RouteCause = 'here' | 'elsewhere' | 'awaited-holders' | 'own-lease';

    /** A connect of this process whose transaction committed. */
    export interface Connect {
        readonly sessionId: string;
        readonly generationId: string;
        readonly generationVersion: number;
        /**
         * The records of the session's connections that may still have a socket, as read after `rememberCommitted`.
         * The direct predecessor alone is not enough: it can close, or never register, while its own is still open.
         */
        readonly predecessors: readonly WsSessionHolderRecord[];
        /** Read from the view's clock before the connect was enqueued. */
        readonly startedAtMs: number;
    }

    export type ConnectResult =
        | { readonly status: 'registered'; readonly claim: SessionRouteClaim | undefined; }
        | { readonly status: 'superseded' | 'too-late' | 'lease-lapsed'; };
}

interface ClaimingGeneration {
    /** Undefined once its socket closed: it serves nothing, but its claim goes on until it awaits no holder. */
    readonly generationId: string | undefined;
    readonly generationVersion: number;
    /** The holder of each older connection that may still have a socket, by that connection's record key. */
    readonly awaitedHolderIds: Map<string, string>;
}

interface RememberedVersion {
    readonly generationVersion: number;
    readonly forgetAtMs: number;
}

/** Which process serves each session's connection, as far as this process can tell from memory. */
export class SessionRouteView {
    readonly #dependencies: SessionRouteView.Dependencies;
    readonly #claiming = new Map<string, ClaimingGeneration>();
    /** The version remembered last comes last, so the first are forgotten first. */
    readonly #remembered = new Map<string, RememberedVersion>();

    constructor(dependencies: SessionRouteView.Dependencies) {
        this.#dependencies = dependencies;
    }

    /**
     * Before a committed connect reads its predecessors. An older connect of the session's other scope can commit
     * after that read, unseen by it; from here on this process releases nothing to such a connect's claim.
     */
    rememberCommitted(sessionId: string, generationVersion: number): void {
        this.#forgetExpired();
        this.#remember(sessionId, generationVersion);
    }

    registerConnect(connect: SessionRouteView.Connect): SessionRouteView.ConnectResult {
        const { holderId, nowMs, isOwnLeaseValid } = this.#dependencies;
        this.#forgetExpired();
        if (!isOwnLeaseValid()) {
            return { status: 'lease-lapsed' };
        }
        if (nowMs() - connect.startedAtMs >= SESSION_ROUTE_RETENTION_MS) {
            return { status: 'too-late' };
        }
        if (this.#getKnownVersion(connect.sessionId) > connect.generationVersion) {
            return { status: 'superseded' };
        }
        const awaitedHolderIds = new Map(
            connect.predecessors.filter((record) => record.holderId !== holderId)
                .map((record) => [record.recordKey, record.holderId])
        );
        const registered: ClaimingGeneration = {
            generationId: connect.generationId,
            generationVersion: connect.generationVersion,
            awaitedHolderIds
        };
        this.#remembered.delete(connect.sessionId);
        this.#claiming.set(connect.sessionId, registered);
        // EXPERIMENT (measurement, never merge).
        console.log(
            `ROUTE-CLAIM ${connect.sessionId} ${connect.generationVersion} ${awaitedHolderIds.size} ${Date.now()}`
        );
        return {
            status: 'registered',
            claim: awaitedHolderIds.size > 0 ? toSessionRouteClaim(connect.sessionId, registered) : undefined
        };
    }

    /**
     * The release that answers a claim, for a caller that has closed every socket of the session older than the claim.
     * A repeated claim gets it again. A claim older than the version known here gets none: an answer could make a
     * superseded connection serve beside the newer one. After the retention it is answered. A newer one this process
     * held is closed by then and awaits no holder, so the only superseded connection that can still come to serve is
     * one it did not claim from: of the session's other scope, or because its connect never registered. A newer one it
     * was only told of can still be open elsewhere; that one awaits the claimant's process as long as its record stands.
     */
    applyClaim(claim: SessionRouteClaim): SessionRouteRelease | undefined {
        const { sessionId, generationVersion } = claim;
        const { holderId, isOwnLeaseValid } = this.#dependencies;
        if (!this.replaceOlder(sessionId, generationVersion)) {
            return undefined;
        }
        // As after its fence, a process whose lease ran out vouches for nothing; the lapse ends the wait for it.
        return claim.awaitedHolderIds.includes(holderId) && isOwnLeaseValid()
            ? { kind: 'session-route-release', sessionId, holderId, belowGenerationVersion: generationVersion }
            : undefined;
    }

    /**
     * For a newer connection known to have committed, once every socket of the session older than it is closed here:
     * this process neither serves nor claims for an older one any more. False when the version is not newer than what
     * is held here or remembered, except that a version only remembered is remembered again.
     */
    replaceOlder(sessionId: string, generationVersion: number): boolean {
        this.#forgetExpired();
        const isOwn = this.#claiming.get(sessionId)?.generationVersion === generationVersion;
        if (isOwn || generationVersion < this.#getKnownVersion(sessionId)) {
            return false;
        }
        this.#claiming.delete(sessionId);
        this.#remember(sessionId, generationVersion);
        return true;
    }

    /**
     * A release below an older version than the one claiming may come from a holder that has since served a newer
     * connection, itself superseded here, so it proves nothing. One below a newer version covers this one too.
     */
    applyRelease(release: SessionRouteRelease): void {
        const claiming = this.#claiming.get(release.sessionId);
        if (claiming && release.belowGenerationVersion >= claiming.generationVersion) {
            this.#removeAwaited(release.sessionId, claiming, (holderId) => holderId === release.holderId);
        }
    }

    /** For a holder whose lease has lapsed or is gone, so that it can serve nothing. */
    removeLapsedHolder(lapsedHolderId: string): void {
        for (const [sessionId, claiming] of this.#claiming) {
            this.#removeAwaited(sessionId, claiming, (holderId) => holderId === lapsedHolderId);
        }
    }

    /**
     * For records found deleted, whose connections' sockets are closed. A holder is awaited for the records read at the
     * connect alone: one it has of a newer connection is not among them, and would never be answered for.
     */
    removeDeletedRecords(recordKeys: readonly string[]): void {
        const deleted = new Set(recordKeys);
        for (const [sessionId, claiming] of this.#claiming) {
            this.#removeAwaited(sessionId, claiming, (_holderId, recordKey) => deleted.has(recordKey));
        }
    }

    getAwaitedRecordKeys(): readonly string[] {
        return [...this.#claiming.values()].flatMap((claiming) => [...claiming.awaitedHolderIds.keys()]);
    }

    /**
     * An unanswered claim outlives its connection: the connect replaced every older one in the database, and until its
     * claim is heard an older socket elsewhere stays open and serves. The version stays remembered: an older connect
     * that committed first can still be on its way to register.
     */
    closeGeneration(sessionId: string, generationId: string): void {
        const claiming = this.#claiming.get(sessionId);
        if (claiming?.generationId === generationId) {
            this.#claiming.set(sessionId, { ...claiming, generationId: undefined });
            this.#forgetAnsweredClosed(sessionId);
        }
    }

    resolveRoute(sessionId: string, generationId: string): SessionRouteView.Route {
        const cause = this.resolveRouteCause(sessionId, generationId);
        return cause === 'awaited-holders' || cause === 'own-lease' ? 'uncertain' : cause;
    }

    /** EXPERIMENT (route rule, never merge): `resolveRoute` with the cause of `uncertain`. */
    resolveRouteCause(sessionId: string, generationId: string): SessionRouteView.RouteCause {
        const claiming = this.#claiming.get(sessionId);
        if (claiming?.generationId !== generationId) {
            return 'elsewhere';
        }
        if (!this.#dependencies.isOwnLeaseValid()) {
            return 'own-lease';
        }
        return claiming.awaitedHolderIds.size === 0 ? 'here' : 'awaited-holders';
    }

    getUnansweredClaims(): readonly SessionRouteClaim[] {
        return [...this.#claiming]
            .filter(([, claiming]) => claiming.awaitedHolderIds.size > 0)
            .map(([sessionId, claiming]) => toSessionRouteClaim(sessionId, claiming));
    }

    /** The session's claim as it stands, or undefined when it has none or none is awaited any more. */
    getUnansweredClaim(sessionId: string): SessionRouteClaim | undefined {
        const claiming = this.#claiming.get(sessionId);
        return claiming && claiming.awaitedHolderIds.size > 0 ? toSessionRouteClaim(sessionId, claiming) : undefined;
    }

    #removeAwaited(
        sessionId: string,
        claiming: ClaimingGeneration,
        isAnswered: (holderId: string, recordKey: string) => boolean
    ): void {
        for (const [recordKey, holderId] of claiming.awaitedHolderIds) {
            if (isAnswered(holderId, recordKey)) {
                claiming.awaitedHolderIds.delete(recordKey);
                if (claiming.awaitedHolderIds.size === 0) {
                    // EXPERIMENT (measurement, never merge).
                    console.log(`ROUTE-HERE ${sessionId} ${claiming.generationVersion} ${Date.now()}`);
                }
            }
        }
        this.#forgetAnsweredClosed(sessionId);
    }

    #forgetAnsweredClosed(sessionId: string): void {
        const claiming = this.#claiming.get(sessionId);
        if (claiming && claiming.generationId === undefined && claiming.awaitedHolderIds.size === 0) {
            this.#claiming.delete(sessionId);
            this.#remember(sessionId, claiming.generationVersion);
        }
    }

    #getKnownVersion(sessionId: string): number {
        return Math.max(
            this.#claiming.get(sessionId)?.generationVersion ?? 0,
            this.#remembered.get(sessionId)?.generationVersion ?? 0
        );
    }

    #remember(sessionId: string, generationVersion: number): void {
        const knownVersion = this.#getKnownVersion(sessionId);
        this.#remembered.delete(sessionId);
        this.#remembered.set(sessionId, {
            generationVersion: Math.max(generationVersion, knownVersion),
            forgetAtMs: this.#dependencies.nowMs() + SESSION_ROUTE_RETENTION_MS
        });
    }

    #forgetExpired(): void {
        const nowMs = this.#dependencies.nowMs();
        for (const [sessionId, remembered] of this.#remembered) {
            if (remembered.forgetAtMs > nowMs) {
                return;
            }
            this.#remembered.delete(sessionId);
        }
    }
}

function toSessionRouteClaim(sessionId: string, claiming: ClaimingGeneration): SessionRouteClaim {
    return {
        kind: 'session-route-claim',
        sessionId,
        generationVersion: claiming.generationVersion,
        // A registered generation's socket opens in the turn it registers, and its close clears the generation id.
        isOpen: claiming.generationId !== undefined,
        awaitedHolderIds: [...new Set(claiming.awaitedHolderIds.values())]
    };
}
