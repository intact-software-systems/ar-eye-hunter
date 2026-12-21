import { toKeyAsString, type Key, type ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import type { Timers } from '../../resilience/timers.ts';
import { toError } from '../../resilience/to-error.ts';
import type { ALWorkClaim, ALWorkLease, ALWorkQueuePort, ALWorkRelease } from './al-work-queue-port.ts';

/**
 * The longest a claim holds its row, from its reservation's answer on the loop's clock: a renewal that would carry its
 * lease past it is not asked for, and the claim lapses (ruled 2026-12-18, D1117). It is AppInbox's own reservation lease,
 * `APP_INBOX_RESERVATION_LEASE_MS` (`packages/shared-server/rallar-system/app-inbox/app-inbox-options.ts:6`), which
 * this package cannot import.
 */
export const AL_WORK_CLAIM_HOLD_CEILING_MS = 60_000;

/** A failed renewal is tried again this share of the lease later: a few tries before the lease it renews ends. */
const AL_WORK_RENEWAL_RETRY_LEASE_DIVISOR = 10;

/**
 * The reason a lost claim's signal aborts with: the renewal left its row out, because another owner reserved it since,
 * or it was released, removed or expired, or the claim lapsed at its hold ceiling.
 */
const AL_WORK_CLAIM_LOST = new DOMException(
    'The claim of its work row was lost (taken over, ended or expired).',
    'AbortError'
);

/** Whether the signal aborted because its claim was lost, not because its work was cancelled or its runtime disposed. */
export function isALWorkClaimLost(signal: AbortSignal): boolean {
    return signal.aborted && signal.reason === AL_WORK_CLAIM_LOST;
}

export namespace ALWorkClaimLeases {
    export interface Dependencies {
        readonly port: Pick<ALWorkQueuePort, 'leaseMs' | 'renewAll'>;
        readonly clock: { nowMs(): number; };
        readonly timers: Pick<Timers, 'schedule'>;
        /** A renewal the store did not answer, stated as a batch failure is; its leases are tried again. */
        readonly reportFailure: (error: Error) => void;
    }

    /** Releases whose claims left the set: those the queue is owed, and those of claims found lost, which owe none. */
    export interface TakenReleases {
        readonly owed: readonly ALWorkRelease[];
        readonly lost: readonly ALWorkRelease[];
    }
}

/** A claim the loop still holds: its lease as the store last answered it, and the signal its loss aborts. */
interface ALWorkLiveClaim {
    readonly claim: ALWorkClaim;
    lease: ALWorkLease;
    /**
     * Half the lease after the loop asked the store for its last answer, on the loop's clock: the store stamps the lease
     * on its own clock, which may run apart from the loop's.
     */
    renewAtMs: number;
    /**
     * The latest a renewal of it may be asked for, on the loop's clock: its reservation's answer, plus the hold ceiling,
     * less the lease a renewal asked for later would add past the ceiling.
     */
    readonly renewUntilMs: number;
    /** Whether its work outlives its batch: it stays held until its retained release takes it. */
    retained: boolean;
    /** Scratch option 3: its run finished and its release waits for the batch's end; it is exempt from the lapse. */
    finished: boolean;
    readonly lost: AbortController;
}

/**
 * Every claim a work loop holds, from its reservation until its release is handed to the queue, and their renewal: one
 * `renewAll` renews them all once any is due, half a lease on the loop's clock after its last renewal was asked for, or
 * after its reservation answered. A claim keeps the
 * entry it was claimed with, so `leaseUntilMs` and every deadline taken from it stay at the first lease end; only its
 * release names the renewed row and lease end. A claim the renewal finds lost leaves the set, its signal aborts, it is
 * counted, and it owes no release. A claim a renewal would carry past its hold ceiling (`AL_WORK_CLAIM_HOLD_CEILING_MS`)
 * lapses there, as a lost one does, and its row waits for its last lease to end.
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
        const renewAtMs = this.readRenewAtMs();
        const renewUntilMs = this.dependencies.clock.nowMs() + AL_WORK_CLAIM_HOLD_CEILING_MS -
            this.dependencies.port.leaseMs;
        for (const claim of claims) {
            const key = toKeyAsString(claim.entry.key);
            const older = this.live.get(key);
            if (older !== undefined) {
                this.lose(key, older);
            }
            this.live.set(key, {
                claim,
                lease: claim,
                renewAtMs,
                renewUntilMs,
                retained: false,
                finished: false,
                lost: new AbortController()
            });
        }
        this.arm();
    }

    /** Keeps a claim whose work outlives its batch held, and renewed, until its retained release takes it. */
    retain(claim: ALWorkClaim): void {
        const live = this.live.get(toKeyAsString(claim.entry.key));
        if (live?.claim === claim) {
            live.retained = true;
        }
    }

    /** Aborts once the claim of the row at `key` is lost; already aborted for a row this loop holds no claim on. */
    getSignal(key: Key): AbortSignal {
        return this.live.get(toKeyAsString(key))?.lost.signal ?? AbortSignal.abort(AL_WORK_CLAIM_LOST);
    }

    /**
     * The claim's lease end as the store last renewed it, while it holds its row; 0 once it does not (lost, lapsed,
     * released, or replaced by a newer claim of the row).
     */
    getLeaseUntilMs(claim: ALWorkClaim): number {
        const live = this.live.get(toKeyAsString(claim.entry.key));
        return live?.claim === claim ? live.lease.leaseUntilMs : 0;
    }

    /**
     * The claim's row as the store last renewed it, its reservation stamp included, once any renewal running has
     * answered (the store may already hold the stamp it moves); undefined once this claim is not held. It answers by
     * the claim, not its key: a newer claim of the same row holds a row the older one does not.
     */
    async readEntry(claim: ALWorkClaim): Promise<ResourceEntry | undefined> {
        while (this.renewing !== undefined) {
            await this.renewing;
        }
        const live = this.live.get(toKeyAsString(claim.entry.key));
        return live?.claim === claim ? live.lease.entry : undefined;
    }

    /** Renews every live claim once any is due; joins a renewal already running. */
    async renewIfDue(): Promise<void> {
        if (this.renewing !== undefined) {
            await this.renewing;
            return;
        }
        const dueAtMs = this.getDueAtMs();
        if (dueAtMs === undefined || this.dependencies.clock.nowMs() < dueAtMs) {
            return;
        }
        this.renewing = this.renew().finally(() => {
            this.renewing = undefined;
        });
        await this.renewing;
        this.arm();
    }

    /**
     * The releases the queue is owed, each naming the row as last renewed, once any renewal running has answered; a lost
     * claim's release is set apart. The claims leave the set: nothing renews a row its release is about to write.
     */
    async takeReleases(releases: readonly ALWorkRelease[]): Promise<ALWorkClaimLeases.TakenReleases> {
        while (this.renewing !== undefined) {
            await this.renewing;
        }
        const owed: ALWorkRelease[] = [];
        const lost: ALWorkRelease[] = [];
        for (const release of releases) {
            const live = this.take(release.claim);
            if (live === undefined) {
                lost.push(release);
            }
            else {
                owed.push(
                    live.lease === release.claim
                        ? release
                        : { claim: { ...release.claim, ...live.lease }, outcome: release.outcome }
                );
            }
        }
        this.arm();
        return { owed, lost };
    }

    /** Scratch option 3: exempts a claim whose run finished from the lapse; it renews until its release. */
    finish(claim: ALWorkClaim): void {
        const live = this.live.get(toKeyAsString(claim.entry.key));
        if (live?.claim === claim) {
            live.finished = true;
        }
    }

    /** Lets a claim go that owes no release; its row waits for its lease to end. */
    drop(claim: ALWorkClaim): void {
        this.take(claim);
        this.arm();
    }

    /**
     * Lets every claim go that its batch neither released nor retained, as a batch that threw leaves them: each row
     * waits for its lease to end. Called at a batch's release, when every such claim is that batch's.
     */
    dropUnretained(): void {
        for (const [key, live] of this.live) {
            if (!live.retained) {
                this.live.delete(key);
            }
        }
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

    /**
     * The next due time is read before the store is asked: the store stamps each lease after the request leaves, so the
     * renewal after it comes at most half a lease after that stamp on the loop's clock, however late the answer.
     */
    private async renew(): Promise<void> {
        const held = this.takeUnlapsed();
        if (held.length === 0) {
            return;
        }
        const renewAtMs = this.readRenewAtMs();
        let renewed: ReadonlyMap<string, ALWorkLease>;
        try {
            renewed = await this.dependencies.port.renewAll(held.map(([, live]) => live.lease));
        }
        catch (error) {
            const { clock, port } = this.dependencies;
            this.retryAtMs = clock.nowMs() + port.leaseMs / AL_WORK_RENEWAL_RETRY_LEASE_DIVISOR;
            this.reportFailure(toError(error));
            return;
        }
        for (const [key, live] of held) {
            const lease = renewed.get(key);
            if (lease !== undefined) {
                live.lease = lease;
                live.renewAtMs = renewAtMs;
            }
            else if (this.live.get(key) === live) {
                this.lose(key, live);
            }
        }
    }

    /** The live claims a renewal asked for now may renew; one it would carry past its hold ceiling lapses, as lost. */
    private takeUnlapsed(): [string, ALWorkLiveClaim][] {
        const nowMs = this.dependencies.clock.nowMs();
        const held: [string, ALWorkLiveClaim][] = [];
        for (const [key, live] of this.live) {
            if (nowMs > live.renewUntilMs && !live.finished) {
                this.lose(key, live);
            }
            else {
                held.push([key, live]);
            }
        }
        return held;
    }

    /** Thrown inside the renewal, a failing report would reject the releases that wait for it. */
    private reportFailure(error: Error): void {
        try {
            this.dependencies.reportFailure(error);
        }
        catch (reportError) {
            console.error('ALM claim renewal failure report failed', error, reportError);
        }
    }

    private lose(key: string, live: ALWorkLiveClaim): void {
        this.live.delete(key);
        this.lostCount += 1;
        live.lost.abort(AL_WORK_CLAIM_LOST);
    }

    /** The earliest renewal a live claim is due, or the retry of a failed renewal if later. */
    private getDueAtMs(): number | undefined {
        if (this.live.size === 0) {
            return undefined;
        }
        return Math.max(Math.min(...[...this.live.values()].map((live) => live.renewAtMs)), this.retryAtMs);
    }

    /**
     * Half the lease from now. A renewal reads it before it asks the store; a hold reads it once the reservation
     * answered, since the claims reach the leases only then, so a reservation's own round trip shortens its first
     * margin.
     */
    private readRenewAtMs(): number {
        return this.dependencies.clock.nowMs() + this.dependencies.port.leaseMs / 2;
    }

    /** One timer, at the earliest renewal due: a batch awaiting its claims checks between them too. */
    private arm(): void {
        const dueAtMs = this.getDueAtMs();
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
