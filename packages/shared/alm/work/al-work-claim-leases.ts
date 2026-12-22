import { toKeyAsString, type Key, type ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import type { Timers } from '../../resilience/timers.ts';
import { toError } from '../../resilience/to-error.ts';
import { computeALWorkElapsedMs } from './al-work-batch-report.ts';
import type { ALWorkClaim, ALWorkLease, ALWorkOutcome, ALWorkQueuePort, ALWorkRelease } from './al-work-queue-port.ts';
import { readALWorkLeasesHeld } from './read-al-work-leases-held.ts';

/**
 * The longest a claim holds its row, from its reservation's answer on the loop's clock: a renewal that would carry its
 * lease past it is not asked for, and the claim lapses, or is released there once its work has finished (ruled
 * 2026-12-18, D1117, and 2026-12-22). It is AppInbox's own reservation lease,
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
        readonly port: Pick<ALWorkQueuePort, 'leaseMs' | 'renewAll' | 'releaseAll' | 'readEntry'>;
        readonly clock: { nowMs(): number; };
        readonly timers: Pick<Timers, 'schedule'>;
        /**
         * A renewal, or a release written at a renewal, that the store did not answer, stated as a batch failure is;
         * its leases are tried again.
         */
        readonly reportFailure: (error: Error) => void;
    }

    /**
     * Releases whose claims left the set: those the queue is owed, those of claims found lost, which owe none, and
     * those a renewal already wrote where their claims would have lapsed, which owe none either.
     */
    export interface TakenReleases {
        readonly owed: readonly ALWorkRelease[];
        readonly lost: readonly ALWorkRelease[];
        readonly released: readonly ALWorkRelease[];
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
    /** The outcome its finished work owes the queue, which its batch's release writes; undefined while it runs. */
    owed: ALWorkOutcome | undefined;
    readonly lost: AbortController;
}

/** A live claim under its queue key. */
type ALWorkKeyedLiveClaim = readonly [key: string, live: ALWorkLiveClaim];

/** A live claim a renewal would let lapse, whose finished work owes the queue `outcome`. */
interface ALWorkLapsingClaim {
    readonly key: string;
    readonly live: ALWorkLiveClaim;
    readonly outcome: ALWorkOutcome;
}

/** The live claims one renewal may renew, and the finished ones past their hold ceiling. */
interface ALWorkRenewalClaims {
    readonly held: readonly ALWorkKeyedLiveClaim[];
    readonly lapsing: readonly ALWorkLapsingClaim[];
}

/**
 * Every claim a work loop holds, from its reservation until its release is handed to the queue, and their renewal: one
 * `renewAll` renews them all once any is due, half a lease on the loop's clock after its last renewal was asked for, or
 * after its reservation answered. A claim keeps the
 * entry it was claimed with, so `leaseUntilMs` and every deadline taken from it stay at the first lease end; only its
 * release names the renewed row and lease end. A claim the renewal finds lost leaves the set, its signal aborts, it is
 * counted, and it owes no release. A claim a renewal would carry past its hold ceiling (`AL_WORK_CLAIM_HOLD_CEILING_MS`)
 * lapses there, as a lost one does, and its row waits for its last lease to end.
 *
 * A claim whose work has finished (`owe`) does not lapse: the renewal that would let it lapse writes its release
 * instead, while its last lease still holds, so its row is not run again (ruled 2026-12-22). That is the renewal past
 * its hold ceiling, and the renewal the store refuses because its row nears its end; every such claim of one renewal
 * goes in one release write. A renewal's answer does not say why it left a row out, so the row of a finished claim it
 * left out is read back: still reserved as this claim last renewed it, the row nears its end and is released; anything
 * else, and the claim is lost as before.
 */
export class ALWorkClaimLeases {
    private readonly dependencies: ALWorkClaimLeases.Dependencies;
    /** By queue key: a row has at most one live reservation, so a newer claim of a key replaces an older, lost one. */
    private readonly live = new Map<string, ALWorkLiveClaim>();
    private renewing: Promise<void> | undefined;
    private armed: { readonly dueAtMs: number; readonly cancel: () => void; } | undefined;
    private retryAtMs = 0;
    private lostCount = 0;
    /** The claims whose release a renewal wrote where they would have lapsed, until their batch's release takes them. */
    private readonly lapseReleased = new Set<ALWorkClaim>();
    private lapseReleaseDurationMs = 0;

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
                owed: undefined,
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

    /**
     * States the release a held claim's finished work owes, which its batch's release writes. From here on a renewal
     * that would let the claim lapse writes that release instead; until then the claim is renewed as any other.
     */
    owe(release: ALWorkRelease): void {
        const live = this.live.get(toKeyAsString(release.claim.entry.key));
        if (live?.claim === release.claim) {
            live.owed = release.outcome;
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
     * claim's release is set apart, and so is one a renewal already wrote. The claims leave the set: nothing renews a
     * row its release is about to write.
     */
    async takeReleases(releases: readonly ALWorkRelease[]): Promise<ALWorkClaimLeases.TakenReleases> {
        while (this.renewing !== undefined) {
            await this.renewing;
        }
        const owed: ALWorkRelease[] = [];
        const lost: ALWorkRelease[] = [];
        const released: ALWorkRelease[] = [];
        for (const release of releases) {
            const live = this.take(release.claim);
            if (live !== undefined) {
                owed.push(live.lease === release.claim ? release : toRenewedRelease(live, release.outcome));
            }
            else if (this.lapseReleased.delete(release.claim)) {
                released.push(release);
            }
            else {
                lost.push(release);
            }
        }
        this.arm();
        return { owed, lost, released };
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
        this.lapseReleased.clear();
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

    /** What the releases renewals wrote took since the last call, the reads of refused rows among it, on the loop's clock. */
    takeLapseReleaseDurationMs(): number {
        const durationMs = this.lapseReleaseDurationMs;
        this.lapseReleaseDurationMs = 0;
        return durationMs;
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
     * Renews the claims it may, then writes one release for the finished claims this renewal would have let lapse:
     * those past their hold ceiling, and those the store left out because their rows near their end. The next due time
     * is read before the store is asked: the store stamps each lease after the request leaves, so the renewal after it
     * comes at most half a lease after that stamp on the loop's clock, however late the answer.
     */
    private async renew(): Promise<void> {
        const { held, lapsing } = this.takeUnlapsed();
        const renewAtMs = this.readRenewAtMs();
        let refused: readonly ALWorkLapsingClaim[] = [];
        try {
            if (held.length > 0) {
                const renewed = await this.dependencies.port.renewAll(held.map(([, live]) => live.lease));
                refused = this.acceptRenewed(held, renewed, renewAtMs);
            }
        }
        catch (error) {
            this.retryAfterFailure(toError(error));
        }
        if (lapsing.length + refused.length > 0) {
            await this.releaseLapsing(lapsing, refused);
        }
    }

    /**
     * Takes the store's answer to a renewal: each renewed claim keeps its new lease. Answers the finished claims the
     * store left out, which stay held for their release; any other claim it left out is lost.
     */
    private acceptRenewed(
        held: readonly ALWorkKeyedLiveClaim[],
        renewed: ReadonlyMap<string, ALWorkLease>,
        renewAtMs: number
    ): readonly ALWorkLapsingClaim[] {
        const refused: ALWorkLapsingClaim[] = [];
        for (const [key, live] of held) {
            const lease = renewed.get(key);
            if (lease !== undefined) {
                live.lease = lease;
                live.renewAtMs = renewAtMs;
            }
            else {
                refused.push(...this.takeLapsing(key, live));
            }
        }
        return refused;
    }

    /**
     * One release write for every finished claim this renewal would have let lapse, each naming its row as last renewed
     * while its last lease still holds. A write the store does not answer leaves them held, and the renewal tried again
     * a tenth of the lease later writes it again; their batch's own release takes those still held at its end.
     */
    private async releaseLapsing(
        lapsing: readonly ALWorkLapsingClaim[],
        refused: readonly ALWorkLapsingClaim[]
    ): Promise<void> {
        const { clock, port } = this.dependencies;
        const startedAtMs = clock.nowMs();
        try {
            const releasing = [...lapsing, ...await this.takeRowEnding(refused)];
            await port.releaseAll(releasing.map(({ live, outcome }) => toRenewedRelease(live, outcome)));
            for (const { key, live } of releasing) {
                if (this.live.get(key) === live) {
                    this.live.delete(key);
                    this.lapseReleased.add(live.claim);
                }
            }
        }
        catch (error) {
            this.retryAfterFailure(toError(error));
        }
        this.lapseReleaseDurationMs += computeALWorkElapsedMs(startedAtMs, clock.nowMs());
    }

    /**
     * The refused claims whose leases the store still holds: it refused them for their rows' end, so their last lease
     * still holds. Any other was taken over, released or removed, and is lost.
     */
    private async takeRowEnding(refused: readonly ALWorkLapsingClaim[]): Promise<readonly ALWorkLapsingClaim[]> {
        const held = await readALWorkLeasesHeld(this.dependencies.port, refused.map(({ live }) => live.lease));
        const ending = refused.filter(({ live }) => held.has(live.lease));
        refused.filter((claim) => !ending.includes(claim)).forEach(({ key, live }) => this.lose(key, live));
        return ending;
    }

    /**
     * The live claims a renewal asked for now may renew. One it would carry past its hold ceiling lapses, as lost,
     * unless its finished work owes a release: that one stays held for the release this renewal writes.
     */
    private takeUnlapsed(): ALWorkRenewalClaims {
        const nowMs = this.dependencies.clock.nowMs();
        const held: ALWorkKeyedLiveClaim[] = [];
        const lapsing: ALWorkLapsingClaim[] = [];
        for (const [key, live] of this.live) {
            if (nowMs <= live.renewUntilMs) {
                held.push([key, live]);
            }
            else {
                lapsing.push(...this.takeLapsing(key, live));
            }
        }
        return { held, lapsing };
    }

    /** A held claim a renewal will not renew, as one to release if its finished work owes a release; if not, it is lost. */
    private takeLapsing(key: string, live: ALWorkLiveClaim): readonly ALWorkLapsingClaim[] {
        if (live.owed === undefined) {
            this.lose(key, live);
            return [];
        }
        return this.live.get(key) === live ? [{ key, live, outcome: live.owed }] : [];
    }

    /** A renewal or a release the store did not answer is reported, and tried again a tenth of the lease later. */
    private retryAfterFailure(error: Error): void {
        const { clock, port } = this.dependencies;
        this.retryAtMs = clock.nowMs() + port.leaseMs / AL_WORK_RENEWAL_RETRY_LEASE_DIVISOR;
        this.reportFailure(error);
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

    /** A claim no longer held was let go or replaced already, and is not lost a second time. */
    private lose(key: string, live: ALWorkLiveClaim): void {
        if (this.live.get(key) !== live) {
            return;
        }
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

/** The release of a claim, naming its row and lease end as the store last renewed them. */
function toRenewedRelease(live: ALWorkLiveClaim, outcome: ALWorkOutcome): ALWorkRelease {
    return { claim: { ...live.claim, ...live.lease }, outcome };
}
