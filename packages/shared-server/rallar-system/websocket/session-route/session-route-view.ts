import type { SessionRouteClaim, SessionRouteRelease } from './session-route-notice.ts';

/**
 * How long a version is remembered once no connection here holds it. A connect that began longer ago is refused by its
 * age, so no connect outlives the memory that would refuse it, whatever completion wait a deployment configures. It is
 * the time the WebSocket route already gives a connect to open its socket.
 */
export const SESSION_ROUTE_RETENTION_MS = 120_000;

export namespace SessionRouteView {
    export interface Dependencies {
        /** This process, as claims and releases name it. */
        readonly holderId: string;
        /** A monotonic clock: a step back could let an old connect outlive the version that refuses it. */
        readonly nowMs: () => number;
    }

    /** `uncertain` drops: an older connection may still be served elsewhere, and a live message is never redirected. */
    export type Route = 'here' | 'elsewhere' | 'uncertain';

    /** A connect of this process whose transaction committed. */
    export interface Connect {
        readonly sessionId: string;
        readonly generationId: string;
        readonly generationVersion: number;
        /**
         * Every holder that may still have an older socket of the session, as the committed connect found them. The
         * direct predecessor alone is not enough: it can close, or never register, while its own is still open.
         */
        readonly predecessorHolderIds: readonly string[];
        /** Read from the view's clock before the connect was enqueued. */
        readonly startedAtMs: number;
    }

    export type ConnectResult =
        | { readonly status: 'registered'; readonly claim: SessionRouteClaim | undefined; }
        | { readonly status: 'superseded' | 'too-late'; };

    /** What the caller does about a claim, in this order: close the generation, then publish the release. */
    export interface ClaimResult {
        readonly closeGenerationId: string | undefined;
        readonly release: SessionRouteRelease | undefined;
    }
}

interface HeldGeneration {
    readonly generationId: string;
    readonly generationVersion: number;
    readonly awaitedHolderIds: Set<string>;
    /** Holders proven to serve nothing older; a reordered notice must not make them awaited again. */
    readonly settledHolderIds: Set<string>;
}

interface RememberedVersion {
    readonly generationVersion: number;
    /** What connections here were still awaiting when they ended, for the release a successor asks for. */
    readonly inheritedHolderIds: readonly string[];
    readonly forgetAtMs: number;
}

/** Which process serves each session's connection, as far as this process can tell from memory. */
export class SessionRouteView {
    readonly #dependencies: SessionRouteView.Dependencies;
    readonly #held = new Map<string, HeldGeneration>();
    /** Never a session that is held. The version remembered last comes last, so the first are forgotten first. */
    readonly #remembered = new Map<string, RememberedVersion>();
    #uncertainDropCount = 0;

    constructor(dependencies: SessionRouteView.Dependencies) {
        this.#dependencies = dependencies;
    }

    registerConnect(connect: SessionRouteView.Connect): SessionRouteView.ConnectResult {
        this.#forgetExpired();
        if (this.#dependencies.nowMs() - connect.startedAtMs >= SESSION_ROUTE_RETENTION_MS) {
            return { status: 'too-late' };
        }
        if (this.#getKnownVersion(connect.sessionId) >= connect.generationVersion) {
            return { status: 'superseded' };
        }
        const awaitedHolderIds = new Set([
            ...connect.predecessorHolderIds,
            ...this.#getInheritedHolderIds(connect.sessionId)
        ]);
        awaitedHolderIds.delete(this.#dependencies.holderId);
        const held: HeldGeneration = {
            generationId: connect.generationId,
            generationVersion: connect.generationVersion,
            awaitedHolderIds,
            settledHolderIds: new Set([this.#dependencies.holderId])
        };
        this.#remembered.delete(connect.sessionId);
        this.#held.set(connect.sessionId, held);
        return {
            status: 'registered',
            claim: awaitedHolderIds.size > 0 ? toSessionRouteClaim(connect.sessionId, held) : undefined
        };
    }

    /**
     * A claim is published again until it is answered, so a repeat gets the same release again. A claim older than the
     * version known here gets none: its connection is itself superseded, and an answer could make it serve again.
     */
    applyClaim(claim: SessionRouteClaim): SessionRouteView.ClaimResult {
        this.#forgetExpired();
        const { sessionId, generationVersion } = claim;
        const held = this.#held.get(sessionId);
        const knownVersion = this.#getKnownVersion(sessionId);
        if (generationVersion < knownVersion || (held && generationVersion === knownVersion)) {
            return { closeGenerationId: undefined, release: undefined };
        }
        this.#remember(sessionId, generationVersion);
        const { holderId } = this.#dependencies;
        return {
            closeGenerationId: held?.generationId,
            release: claim.awaitedHolderIds.includes(holderId)
                ? {
                    kind: 'session-route-release',
                    sessionId,
                    holderId,
                    belowGenerationVersion: generationVersion,
                    awaitedHolderIds: this.#getInheritedHolderIds(sessionId)
                }
                : undefined
        };
    }

    /**
     * A release below an older version than the one held may come from a holder that has since served a newer
     * connection, itself superseded here, so it proves nothing. One below a newer version covers this one too.
     */
    applyRelease(release: SessionRouteRelease): void {
        const held = this.#held.get(release.sessionId);
        if (
            !held || release.belowGenerationVersion < held.generationVersion ||
            !held.awaitedHolderIds.delete(release.holderId)
        ) {
            return;
        }
        held.settledHolderIds.add(release.holderId);
        for (const holderId of release.awaitedHolderIds) {
            if (!held.settledHolderIds.has(holderId)) {
                held.awaitedHolderIds.add(holderId);
            }
        }
    }

    /** For a holder whose lease has lapsed or is gone, so that it can serve nothing. */
    removeLapsedHolder(holderId: string): void {
        for (const held of this.#held.values()) {
            if (held.awaitedHolderIds.delete(holderId)) {
                held.settledHolderIds.add(holderId);
            }
        }
    }

    /** The version stays remembered: an older connect that committed first can still be on its way to register. */
    closeGeneration(sessionId: string, generationId: string): void {
        const held = this.#held.get(sessionId);
        if (held?.generationId === generationId) {
            this.#remember(sessionId, held.generationVersion);
        }
    }

    resolveRoute(sessionId: string, generationId: string): SessionRouteView.Route {
        const held = this.#held.get(sessionId);
        if (held?.generationId !== generationId) {
            return 'elsewhere';
        }
        return held.awaitedHolderIds.size > 0 ? 'uncertain' : 'here';
    }

    getAwaitedHolderIds(): readonly string[] {
        return [...new Set([...this.#held.values()].flatMap((held) => [...held.awaitedHolderIds]))];
    }

    getUnansweredClaims(): readonly SessionRouteClaim[] {
        return [...this.#held]
            .filter(([, held]) => held.awaitedHolderIds.size > 0)
            .map(([sessionId, held]) => toSessionRouteClaim(sessionId, held));
    }

    noteUncertainDrop(): void {
        this.#uncertainDropCount += 1;
    }

    getUncertainDropCount(): number {
        return this.#uncertainDropCount;
    }

    #getKnownVersion(sessionId: string): number {
        return (this.#held.get(sessionId) ?? this.#remembered.get(sessionId))?.generationVersion ?? 0;
    }

    #getInheritedHolderIds(sessionId: string): readonly string[] {
        const held = this.#held.get(sessionId);
        return held ? [...held.awaitedHolderIds] : this.#remembered.get(sessionId)?.inheritedHolderIds ?? [];
    }

    #remember(sessionId: string, generationVersion: number): void {
        const inheritedHolderIds = this.#getInheritedHolderIds(sessionId);
        this.#held.delete(sessionId);
        this.#remembered.delete(sessionId);
        this.#remembered.set(sessionId, {
            generationVersion,
            inheritedHolderIds,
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

function toSessionRouteClaim(sessionId: string, held: HeldGeneration): SessionRouteClaim {
    return {
        kind: 'session-route-claim',
        sessionId,
        generationVersion: held.generationVersion,
        awaitedHolderIds: [...held.awaitedHolderIds]
    };
}
