import { toKeyAsString, type Key } from '../../queuebox/ResourceEntry.ts';
import type { Timers } from '../../resilience/timers.ts';
import { toError } from '../../resilience/to-error.ts';
import type { ALWorkClaim, ALWorkLease, ALWorkQueuePort, ALWorkRelease } from './al-work-queue-port.ts';

/** A failed renewal is tried again this share of the lease later: a few tries before the lease it renews ends. */
const AL_WORK_RENEWAL_RETRY_LEASE_DIVISOR = 10;

export namespace ALWorkClaimLeases {
    export interface Dependencies {
        readonly port: Pick<ALWorkQueuePort, 'leaseMs' | 'renewAll'>;
        readonly clock: { nowMs(): number; };
        readonly timers: Pick<Timers, 'schedule'>;
        /** A renewal the store did not answer, stated as a batch failure is; its leases are tried again. */
        readonly reportFailure: (error: Error) => void;
    }
}

/** A claim the loop still holds: its lease as the store last answered it, and the signal its loss aborts. */
interface ALWorkLiveClaim {
    readonly claim: ALWorkClaim;
    lease: ALWorkLease;
    readonly lost: AbortController;
}

/**
 * Every claim a work loop holds, from its reservation until its release is handed to the queue, and their renewal: one
 * `renewAll` renews them all once the oldest is half its lease old. A claim keeps the entry it was claimed with, so
 * `leaseUntilMs` and every deadline taken from it stay at the first lease end; only its release names the renewed row.
 * A claim the renewal finds lost leaves the set, its signal aborts, it is counted, and it owes no release.
 */
export class ALWorkClaimLeases {
    private readonly dependencies: ALWorkClaimLeases.Dependencies;
    /** By queue key: a row has at most one live reservation, so a newer claim of a key replaces an older, lost one. */
    private readonly live = new Map<string, ALWorkLiveClaim>();
    private renewing: Promise<void> | undefined;
    private armed: { readonly dueAtMs: number; readonly cancel: () => void; } | undefined;
    private retryAtMs = 0;
    private lostCount = 0;

    constructor(dependencies: ALWorkClaimLeases.Dependencies) {
        this.dependencies = dependencies;
    }

    hold(claims: readonly ALWorkClaim[]): void {
        for (const claim of claims) {
            const key = toKeyAsString(claim.entry.key);
            const older = this.live.get(key);
            if (older !== undefined) {
                this.lose(key, older);
            }
            this.live.set(key, { claim, lease: claim, lost: new AbortController() });
        }
        this.arm();
    }

    /** Aborts once the claim of the row at `key` is lost; already aborted for a row this loop holds no claim on. */
    getSignal(key: Key): AbortSignal {
        return this.live.get(toKeyAsString(key))?.lost.signal ?? AbortSignal.abort();
    }

    /** Renews every live claim once any is past half its lease; joins a renewal already running. */
    async renewIfDue(): Promise<void> {
        if (this.renewing !== undefined) {
            await this.renewing;
            return;
        }
        const nowMs = this.dependencies.clock.nowMs();
        const dueAtMs = this.readDueAtMs();
        if (dueAtMs === undefined || nowMs < dueAtMs) {
            return;
        }
        this.renewing = this.renew(nowMs).finally(() => {
            this.renewing = undefined;
        });
        await this.renewing;
        this.arm();
    }

    /**
     * The releases the queue is owed, each naming the row as last renewed, once any renewal running has answered; a lost
     * claim's release is left out. The claims leave the set: nothing renews a row its release is about to write.
     */
    async takeReleases(releases: readonly ALWorkRelease[]): Promise<readonly ALWorkRelease[]> {
        while (this.renewing !== undefined) {
            await this.renewing;
        }
        const owed = releases.flatMap((release) => {
            const live = this.take(release.claim);
            if (live === undefined) {
                return [];
            }
            return live.lease.entry === release.claim.entry
                ? [release]
                : [{ claim: { ...release.claim, entry: live.lease.entry }, outcome: release.outcome }];
        });
        this.arm();
        return owed;
    }

    /** Lets a claim go that owes no release; its row waits for its lease to end. */
    drop(claim: ALWorkClaim): void {
        this.take(claim);
        this.arm();
    }

    /** Whether the claim is still held: one its renewal lost, or a newer claim of its row replaced, is not. */
    isHeld(claim: ALWorkClaim): boolean {
        return this.live.get(toKeyAsString(claim.entry.key))?.claim === claim;
    }

    /** The claims found lost since the last call. */
    takeLostCount(): number {
        const count = this.lostCount;
        this.lostCount = 0;
        return count;
    }

    private take(claim: ALWorkClaim): ALWorkLiveClaim | undefined {
        const key = toKeyAsString(claim.entry.key);
        const live = this.live.get(key);
        if (live?.claim !== claim) {
            return undefined;
        }
        this.live.delete(key);
        return live;
    }

    private async renew(nowMs: number): Promise<void> {
        const held = [...this.live];
        let renewed: ReadonlyMap<string, ALWorkLease>;
        try {
            renewed = await this.dependencies.port.renewAll(held.map(([, live]) => live.lease));
        }
        catch (error) {
            this.retryAtMs = nowMs + this.dependencies.port.leaseMs / AL_WORK_RENEWAL_RETRY_LEASE_DIVISOR;
            this.dependencies.reportFailure(toError(error));
            return;
        }
        for (const [key, live] of held) {
            const lease = renewed.get(key);
            if (lease !== undefined) {
                live.lease = lease;
            }
            else if (this.live.get(key) === live) {
                this.lose(key, live);
            }
        }
    }

    private lose(key: string, live: ALWorkLiveClaim): void {
        this.live.delete(key);
        this.lostCount += 1;
        live.lost.abort();
    }

    /** Half the lease after the oldest live claim's current start, or the retry of a failed renewal if later. */
    private readDueAtMs(): number | undefined {
        if (this.live.size === 0) {
            return undefined;
        }
        const halfLeaseMs = this.dependencies.port.leaseMs / 2;
        const oldestLeaseUntilMs = Math.min(...[...this.live.values()].map((live) => live.lease.leaseUntilMs));
        return Math.max(oldestLeaseUntilMs - halfLeaseMs, this.retryAtMs);
    }

    /** One timer, at the earliest renewal due: a batch awaiting its claims checks between them too. */
    private arm(): void {
        const dueAtMs = this.readDueAtMs();
        if (dueAtMs === this.armed?.dueAtMs) {
            return;
        }
        this.armed?.cancel();
        this.armed = undefined;
        if (dueAtMs === undefined) {
            return;
        }
        const { clock, timers } = this.dependencies;
        const cancel = timers.schedule(() => this.renewOnTimer(), Math.max(0, dueAtMs - clock.nowMs()));
        this.armed = { dueAtMs, cancel };
    }

    private async renewOnTimer(): Promise<void> {
        this.armed = undefined;
        await this.renewIfDue();
        this.arm();
    }
}
