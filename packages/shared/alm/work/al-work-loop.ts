import { NonRetryableException } from '../../queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { toKeyAsString, type Key, type ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import { BoundedTurnQueue } from '../../resilience/bounded-turn-queue.ts';
import type { Timers } from '../../resilience/timers.ts';
import { toError } from '../../resilience/to-error.ts';
import { INBOX_OUTBOX_ENGINE_MAX_IDLE_MS, type InboxOutboxEngine } from '../../services/inbox-outbox-engine.ts';
import { ALAdmissionCorruptionError } from '../al-admission-decoder.ts';
import type { ALStorageHealth } from '../storage/al-storage-health.ts';
import { toALStorageUnavailable } from '../storage/al-storage-unavailable.ts';
import type { ALDurableWorkLaneOwnership } from './al-durable-work-ownership.ts';
import type { ALWorkBatchObservations } from './al-work-batch-observations.ts';
import { ALWorkBatchReport, computeALWorkElapsedMs } from './al-work-batch-report.ts';
import { ALWorkClaimLeases } from './al-work-claim-leases.ts';
import { ALWorkEngineMembership } from './al-work-engine-membership.ts';
import type {
    ALWorkClaim,
    ALWorkOutcome,
    ALWorkQueuePort,
    ALWorkRelease
} from './al-work-queue-port.ts';
import {
    ALWorkReadinessMemory,
    type ALWorkCommittedRows,
    type ALWorkReadinessAnswer,
    type ALWorkReadinessProbeCause
} from './al-work-readiness-memory.ts';

/**
 * How long any one step of the runner that is not running turns -- a claim with its successor claim, an expedited
 * claim, the finalize sweep and selection, or the release flush -- may hold the turns waiting before they run at once.
 * It bounds each step, not a turn's wait in all: a chain of steps can hold a turn for a multiple of it. The slowest
 * single claim measured on a slow runner, a repair-hint claim of 2.4 s, finishes inside it, so turns run beside a batch
 * only behind an outlier claim.
 */
export const AL_WORK_TURN_MAX_WAIT_MS = 3_000;

/**
 * A completed claim that also names its succession: the value its owner's successor claim reads to find the row that
 * takes this claim's place in the batch.
 */
export interface ALWorkCompletedWithSuccession<TSuccession> {
    readonly status: 'completed-with-succession';
    readonly succession: TSuccession;
}

/**
 * What one claim's run answers: an outcome, or a completion that names a succession. An owner with no succession
 * (`never`) answers outcomes only.
 */
export type ALWorkClaimResult<TSuccession = never> =
    | ALWorkOutcome
    | ([TSuccession] extends [never] ? never : ALWorkCompletedWithSuccession<TSuccession>);

export type ALWorkAttemptResult<TSuccession = never> =
    | ALWorkClaimResult<TSuccession>
    | Readonly<{ status: 'retained'; settled: Promise<ALWorkOutcome>; }>;

/**
 * How an owner hands a completed claim's place in the batch on: the claim of its successor, and the batch age past
 * which the batch asks for none. The two are one value, so an owner that hands on also bounds how long a batch goes on
 * handing on.
 */
export interface ALWorkSuccessorClaim<TSuccession> {
    /**
     * Reserves the claim a completed one hands its place in the batch to, found by the succession that claim named,
     * which the batch then runs after the claims it holds.
     */
    readonly claim: (port: ALWorkQueuePort, succession: TSuccession) => Promise<ALWorkClaim | undefined>;
    /**
     * A batch whose age is this or more asks for no successor. The age runs from the batch's start, the instant its
     * `durationMs` is counted from, which comes before the batch reserves any row: every claim the batch holds keeps
     * its row reserved until the batch's end releases it, or until the renewal that would let a finished claim lapse
     * releases it (`ALWorkClaimLeases`), and a row it completed early is exposed for that long.
     */
    readonly untilBatchAgeMs: number;
}

/** The outcome a claim's release is written with: a claim that named a succession completed. */
export function toALWorkOutcome<TSuccession>(result: ALWorkClaimResult<TSuccession>): ALWorkOutcome {
    return result.status === 'completed-with-succession' ? { status: 'completed' } : result;
}

export interface ALWorkReadySelection {
    readonly claims: readonly ALWorkClaim[];
    /** A non-negative safe integer (epoch ms) or undefined; `wakeAt` throws `RangeError` on anything else — never clamped here. */
    readonly nextReadyAtMs: number | undefined;
    /** What reading the work and deciding which rows are eligible cost, before the port reserved anything. */
    readonly selectionDurationMs: number;
    /** What the port's reservation of those rows cost. */
    readonly claimDurationMs: number;
    /**
     * The earliest time a claimed row had become **due** -- not when it next becomes claimable. It is
     * read before the reservation that hides it, because a reserved row's own stamps describe its
     * lease. Undefined when nothing was claimed, and for an owner that reserves without observing a
     * page first.
     */
    readonly earliestDueAtMs: number | undefined;
}

/** Per-batch private evidence, delivered after the loop's mandatory lifecycle; never a release receipt. */
export type ALWorkObservationDeferral = (publish: () => void) => void;

/** Something a loop's work waits for: while it is held, the loop starts no batch. */
export interface ALWorkHold {
    isHeld(): boolean;
}

export interface ALWorkLoopDependencies<TSuccession = never> {
    readonly batchObservations?: typeof ALWorkBatchObservations;

    readonly workerId: string;
    readonly port: ALWorkQueuePort;
    readonly queueEngine: InboxOutboxEngine;
    readonly ownsQueueEngine: boolean;
    readonly clock: { nowMs(): number; };
    /**
     * Runs the bound on how long one step of a batch holds the turns waiting (`AL_WORK_TURN_MAX_WAIT_MS`), and the
     * renewal of the claims the loop holds.
     */
    readonly timers: Pick<Timers, 'schedule'>;
    readonly pageSize: number;
    /**
     * Decides when the engine should run a batch. A non-negative safe integer (epoch ms) at or before
     * `nowMs`, the loop's one clock reading for the round, starts one; a later value only
     * reschedules; undefined means no work. Owners whose eligibility rules defer rows pass their own
     * probe so deferred rows never advertise as due. The loop remembers each answer, so this reads
     * storage far less often than the engine asks.
     */
    readonly readNextReadyAtMs: (port: ALWorkQueuePort, nowMs: number) => Promise<number | undefined>;
    /**
     * How long one probe's answer stands before storage is read again. An owner whose probe is a pure
     * readiness read passes `AL_WORK_READINESS_MEMORY_MS`; an owner whose rows others write without
     * telling it passes `AL_WORK_PROBE_EVERY_ROUND`. An owner that can let only some of its answers stand
     * calls `ALWorkLoop.forgetReadiness()` during the probe of each other one.
     */
    readonly readinessMemoryMs: number;
    /** Reads eligible work; the port owns reservation. */
    readonly selectReady: (
        port: ALWorkQueuePort,
        pageSize: number,
        batchStartedAtMs: number
    ) => Promise<ALWorkReadySelection>;
    /**
     * Asked only for a claim that completed naming a succession, while the batch has fewer than `pageSize` claims, is
     * younger than its `untilBatchAgeMs` and is not disposed. Undefined for an owner that hands nothing on, and only
     * undefined for one with no succession (`never`), whose claims never name one.
     */
    readonly claimSuccessor: [TSuccession] extends [never] ? undefined : ALWorkSuccessorClaim<TSuccession> | undefined;
    /**
     * Runs one claim. The instant the batch's run loop started comes with it -- after the selection
     * and the reservation, before the first claim runs -- so an owner that reports per-claim timing
     * measures the wait behind earlier claims against the same moment the batch diagnostics do. A
     * claim that may commit this owner's work rows calls `ALWorkLoop.claimCommitted()` before it
     * runs, or the batch's end could restore an answer that misses those rows.
     */
    readonly runClaim: (
        claim: ALWorkClaim,
        batchStartedAtMs: number,
        deferObservation?: ALWorkObservationDeferral
    ) => Promise<ALWorkAttemptResult<TSuccession>>;
    /**
     * Starts the claims of a selection that run as one group, before the batch runs any claim: each one
     * it takes maps to that claim's own attempt, which the batch awaits in its turn instead of calling
     * `runClaim`. Absent, or a claim it leaves out, runs alone through `runClaim`.
     */
    readonly runClaimGroup?: (
        claims: readonly ALWorkClaim[],
        batchStartedAtMs: number,
        deferObservation?: ALWorkObservationDeferral
    ) => ReadonlyMap<ALWorkClaim, Promise<ALWorkAttemptResult<TSuccession>>>;
    readonly diagnostics: ((event: ALWorkDiagnostics) => void) | undefined;
    /**
     * Absent on the server lane and on the browser's memory lanes, which have no storage health
     * reporter, so their batch failures are logged; the browser's durable lanes pass it.
     */
    readonly storageHealth?: ALStorageHealth;
    /**
     * The session ownership a durable lane's work runs under. While another runtime owns it, this
     * loop joins no engine round, runs no batch and announces its commits instead. Absent on a lane
     * no other runtime drains (the server's, a memory lane's), which owns its work from construction.
     */
    readonly durableOwnership?: ALDurableWorkLaneOwnership;
    /**
     * While held, no batch starts and no engine round asks for one; its holder calls `committed()` once it is released.
     * Absent on a loop nothing holds.
     */
    readonly hold?: ALWorkHold;
}

export type ALWorkDiagnostics =
    | ALWorkBatchStartedDiagnostics
    | ALWorkBatchDiagnostics
    | ALWorkReadinessProbeDiagnostics;

/**
 * A batch whose selection is reserved, stated before its first claim runs. Its `work-batch` end states the same
 * `workerId` and `startedAtMs`, so a start with no end is a batch still running.
 */
export interface ALWorkBatchStartedDiagnostics {
    readonly kind: 'work-batch-started';
    readonly workerId: string;
    /** The instant the run loop started, after the selection and the reservation. */
    readonly startedAtMs: number;
    /** The claims its selection reserved. */
    readonly claimedCount: number;
}

/**
 * How a started batch ended: it ran its claims out, disposal cut them short, or a claim group or the release flush
 * threw. Only a drained batch's counts describe the rows it settled.
 */
export type ALWorkBatchEndKind = 'drained' | 'aborted' | 'failed';

/**
 * What one batch did and where its time went. The four phases never sum to `durationMs`: the
 * exhaustion sweep's own read, and a page the readiness probe already paid for, are outside them,
 * and `readiness-probe` carries that read. `queueWaitMs` is not a phase at all -- it is time the
 * batch never spent, and the only field here that separates a backlog from a slow drain.
 */
export interface ALWorkBatchDiagnostics {
    readonly kind: 'work-batch';
    /** Source-process start before exhaustion, selection and claim. */
    readonly batchStartedAtMs: number;
    readonly workerId: string;
    readonly durationMs: number;
    readonly claimedCount: number;
    readonly completedCount: number;
    readonly rescheduledCount: number;
    readonly rejectedCount: number;
    /** The rows `expedite()` named that joined the batch after its selection; they count in `claimedCount` too. */
    readonly expeditedCount: number;
    /** The selection's own read, as the owner measured it; zero for an owner that reserves without one. */
    readonly selectionDurationMs: number;
    /** The port's reservation of the selected rows. */
    readonly claimDurationMs: number;
    /** Every claim's own work, summed. A retained claim contributes only the part that ran in the batch. */
    readonly runDurationMs: number;
    /**
     * The one flush that released this batch, the exhaustion sweep's claims included, and any release a renewal wrote
     * for a finished claim of it that would have lapsed, which may run while a claim does. A retained claim releases
     * after the batch and contributes nothing.
     */
    readonly releaseDurationMs: number;
    /** How long the earliest claimed row had been due when the batch started; zero when it claimed none. */
    readonly queueWaitMs: number;
    /**
     * The claims this loop's renewals found lost since its previous `work-batch`, a retained claim's among them: each
     * skipped its release and aborted its signal.
     */
    readonly lostClaimCount: number;
    /**
     * The finished claims whose release, written by this loop's renewals where they would have lapsed (D1138), the
     * store answered since its previous `work-batch`; each keeps its outcome and is in that outcome's count too. A row
     * taken over before the write is among them: the store refuses it without an answer of its own.
     */
    readonly lapseReleasedCount: number;
    /**
     * The instant the run loop started, after the selection and the reservation: what every claim of
     * this batch receives as `batchStartedAtMs`. `durationMs` and `queueWaitMs` run from the batch's
     * own earlier start.
     */
    readonly startedAtMs: number;
    readonly end: ALWorkBatchEndKind;
}

export interface ALWorkReadinessProbeDiagnostics {
    readonly kind: 'readiness-probe';
    readonly workerId: string;
    readonly cause: ALWorkReadinessProbeCause;
    /** What storage answered: when work is next due, or `none` for no work at all. */
    readonly readyAtMs: number | 'none';
    /** What that storage read cost. An owner whose probe holds the page its batch then claims from spends the batch's page read here. */
    readonly durationMs: number;
}

/**
 * How long one probe's answer stands, counted from that probe whatever batches ran since. It is the
 * engine's own idle ceiling, derived from it so the two cannot drift apart: work another tab wrote
 * unannounced, or a row a crashed owner's lease still holds, is discovered on that idle cadence instead of
 * costing a storage read on every engine round.
 */
export const AL_WORK_READINESS_MEMORY_MS = INBOX_OUTBOX_ENGINE_MAX_IDLE_MS;

/**
 * The bound an owner passes when every engine round must reach its probe: the WS server's inbound lane,
 * whose rows other processes write without telling it, and a browser's volatile inbound lane, whose probe
 * reads memory only and sweeps it. No answer of theirs can stand for any length of time.
 */
export const AL_WORK_PROBE_EVERY_ROUND = 0;

/**
 * How a claim's run came to run: whether `expedite()` claimed it, and which of its runs in the batch it is (from 1),
 * the runs a `not-ready` answer that fell due gave it among them.
 */
export interface ALWorkClaimRun {
    readonly expedited: boolean;
    readonly run: number;
}

/** A batch's claims in run order: the expedited ones in the order they were named, then the selection and successors. */
interface ALWorkBatchQueue {
    readonly expedited: ALWorkClaim[];
    readonly selected: ALWorkClaim[];
    /** The claims the batch's claim group started: that attempt is each one's only run in the batch. */
    readonly grouped: ReadonlySet<ALWorkClaim>;
    /** Whether a claim that answered `not-ready` ran again since the batch last took a claim to run. */
    rerunInGap: boolean;
}

/** A row `expedite()` named, and how many runs the batch that claims it gives it. */
interface ALWorkExpeditedRow {
    readonly key: Key;
    readonly maxRuns: number;
}

/** The selection a batch claimed from, and the instant its run loop started over those claims. */
interface ALWorkClaimedRun {
    readonly selection: ALWorkReadySelection;
    readonly runStartedAtMs: number;
    readonly deferObservation: ALWorkObservationDeferral | undefined;
}

/** One claim's turn in the batch: the attempt its group already started, or none when it runs alone. */
interface ALWorkClaimTurn<TSuccession> extends ALWorkClaimedRun {
    readonly attempt: Promise<ALWorkAttemptResult<TSuccession>> | undefined;
}

/** What a claim's run settled in the batch: the release its flush owes, and the succession a completion named. */
interface ALWorkSettledRun<TSuccession> {
    readonly release: ALWorkRelease;
    readonly handOn: ALWorkCompletedWithSuccession<TSuccession> | undefined;
}

/** The mutable batch records and source start used while selecting and running its claims. */
interface ALWorkClaimedRunInput {
    readonly releases: ALWorkRelease[];
    readonly progress: ALWorkBatchReport.Progress;
    readonly deferObservation: ALWorkObservationDeferral | undefined;
    readonly batchStartedAtMs: number;
    readonly report: ALWorkBatchReport;
}

/** A batch that flushed its releases: what it counted, and its run unless disposal cut the claims short. */
interface ALWorkBatchEnd {
    readonly progress: ALWorkBatchReport.Progress;
    readonly run: ALWorkClaimedRun | undefined;
    readonly startedAtMs: number;
    /** The queue key of every claim the batch completed. */
    readonly completedKeys: ReadonlySet<string>;
}

/**
 * Generic ALM work loop: the port owns reservation and retry policy, this owns the engine task and
 * the batch lifecycle, and `ALWorkReadinessMemory` owns how long a probe's answer stands.
 */
export class ALWorkLoop<TSuccession = never> {
    private readonly dependencies: ALWorkLoopDependencies<TSuccession>;
    private batch: Promise<void> | undefined;
    private readonly retainedReleases = new Set<Promise<void>>();
    private bootstrapped = false;
    private readonly readiness: ALWorkReadinessMemory;
    /** Set when committed() lands while a batch is running; drained by one follow-up batch at that batch's end. */
    private commitPending = false;
    /** Rows `expedite()` named while a batch runs, by queue key, which that batch claims before its next claim. */
    private readonly expedited = new Map<string, ALWorkExpeditedRow>();
    /** The running batch's expedited claims, by queue key: the runs each has left when it answers `retry`. */
    private readonly expeditedRunsLeft = new Map<string, number>();
    /** The running batch's expedited claims, by queue key: the runs each has started. */
    private readonly expeditedRunsStarted = new Map<string, number>();
    /** The running batch's other claims that ran again once their `not-ready` answer fell due, by queue key: those runs. */
    private readonly dueRerunsStarted = new Map<string, number>();
    /** Tasks handed to the running batch, which it runs between two of its claims; open only while a batch runs. */
    private readonly turns: BoundedTurnQueue;
    private readonly shutdown = new AbortController();
    private readonly engine: ALWorkEngineMembership;
    private readonly leases: ALWorkClaimLeases;

    constructor(dependencies: ALWorkLoopDependencies<TSuccession>) {
        this.dependencies = dependencies;
        this.readiness = new ALWorkReadinessMemory(dependencies.readinessMemoryMs);
        this.turns = new BoundedTurnQueue({
            maxWaiting: dependencies.pageSize,
            maxWaitMs: AL_WORK_TURN_MAX_WAIT_MS,
            timers: dependencies.timers
        });
        this.leases = new ALWorkClaimLeases({
            port: dependencies.port,
            clock: dependencies.clock,
            timers: dependencies.timers,
            reportFailure: (error) => this.reportBatchFailure(error)
        });
        this.engine = new ALWorkEngineMembership({
            queueEngine: dependencies.queueEngine,
            ownsQueueEngine: dependencies.ownsQueueEngine,
            workerId: dependencies.workerId,
            task: {
                name: dependencies.workerId,
                maxConcurrency: () => 1,
                isWork: () => this.hasReadyWork(),
                runnable: () => this.runBatch().catch((error) => this.reportBatchFailure(toError(error))),
                ongoingTasks: []
            },
            // The server announces a write this engine did not make, and an inbound lane another tab's
            // commit, which reached it as its own but may have written the other carrier's rows too. A
            // row a reload wrote is found at the age bound.
            onExternalWake: () => this.forgetReadiness(),
            externalWakeTypes: dependencies.port.workTypes,
            durableOwnership: dependencies.durableOwnership,
            takeOver: () => void this.ready().catch((error) => this.reportBatchFailure(toError(error)))
        });
    }

    async ready(): Promise<void> {
        if (this.bootstrapped || this.shutdown.signal.aborted || !this.engine.isOwned()) {
            return;
        }
        await this.runBatch();
        this.bootstrapped = true;
        this.engine.startOwnedEngine();
    }

    /**
     * Cancels synchronously; completion joins the owned engine, running batch and retained releases. Each of them
     * releases or drops the claims it holds, so no renewal, and no renewal timer, outlives the completion.
     */
    async dispose(): Promise<void> {
        this.shutdown.abort();
        this.turns.close();
        this.engine.dispose();
        const retained = [...this.retainedReleases];
        const stoppingEngine = this.engine.stopOwnedEngine();
        const outcomes = await Promise.allSettled([this.batch, stoppingEngine]);
        // A batch can register retained work while disposal joins its mandatory releases.
        outcomes.push(...await Promise.allSettled([...new Set([...retained, ...this.retainedReleases])]));
        const failure = outcomes.find((outcome) => outcome.status === 'rejected');
        if (failure?.status === 'rejected') {
            throw toError(failure.reason);
        }
    }

    /**
     * After a commit: wakes the engine and runs one batch if idle; never blocks on delivery of
     * unrelated work. It is also the invalidation an owner owes for any write of its own rows it
     * made outside `runBatch`. `written` says when the last row the commit wrote becomes claimable
     * and which rows it wrote: only a batch that starts at or after then, and completes a claim of
     * each, can have claimed every one of them. While another runtime owns the work, the commit is
     * announced to that owner and runs nothing here.
     */
    committed(written: ALWorkCommittedRows): void {
        if (this.engine.announceUnlessOwned(written)) {
            return;
        }
        this.readiness.suspend(written);
        this.dependencies.queueEngine.wake();
        if (this.batch === undefined) {
            void this.runBatch().catch((error) => this.reportBatchFailure(toError(error)));
        }
        else {
            this.commitPending = true;
        }
    }

    /**
     * Called before `committed()` for rows of that commit that must not wait for the running batch's remaining claims:
     * the batch claims each one still pending before its next claim and runs the expedited rows oldest first, so such
     * a row waits at most for the claim in flight and the expedited rows named before it. It runs again in its place
     * while it answers `retry`, `maxRuns` runs in all, a run its `not-ready` answer that fell due gave it among them;
     * past them its retry waits for the batch's release as any claim's does. With no batch running, the batch
     * `committed()` starts claims them as it claims any due row. A row named again before the batch read it is read once.
     */
    expedite(keys: readonly Key[], maxRuns: number): void {
        assertALWorkExpeditedRuns(maxRuns);
        if (this.batch !== undefined) {
            keys.forEach((key) => this.expedited.set(toKeyAsString(key), { key, maxRuns }));
        }
    }

    /**
     * Runs the task in the running batch's turn, between two of its claims: after the claim in flight and the expedited
     * claims it took, before its next claim, oldest first among the turns waiting; one due `not-ready` claim may run again
     * ahead of them. One handed after the batch's last
     * turns runs in the batch a commit owes, or at once when none is owed. The task runs at once, possibly ahead of
     * older waiting turns, when no batch takes it -- none runs, a page of turns already waits, or the loop is
     * disposed -- and when any one step of the batch (a claim with its successor, an expedited claim, the finalize sweep
     * and selection, or the release flush) holds it past `AL_WORK_TURN_MAX_WAIT_MS`. The bound is per step: a chain of
     * steps can hold a turn longer, and its wait behind other turns counts toward no bound. Neither a claim nor a turn may wait for a turn it hands: the
     * batch reaches that turn only once they settled.
     */
    async runInTurn<T>(task: () => Promise<T>): Promise<T> {
        return await (this.turns.offer(task) ?? task());
    }

    /**
     * The run the claim of the row at `key` is in while it runs: an expedited one runs up to its runs, and one the
     * batch claimed once, and once more each time its `not-ready` answer fell due inside the batch.
     */
    getClaimRun(key: Key): ALWorkClaimRun {
        const started = this.expeditedRunsStarted.get(toKeyAsString(key));
        return started === undefined
            ? { expedited: false, run: 1 + (this.dueRerunsStarted.get(toKeyAsString(key)) ?? 0) }
            : { expedited: true, run: started };
    }

    /**
     * Aborts once this loop loses the claim of the row at `key`, to a renewal that found it taken over, ended or
     * expired: work that waits on the claim stops, and its outcome is discarded. Already aborted for a row the loop
     * holds no claim on, one whose finished claim it released among them.
     */
    getClaimSignal(key: Key): AbortSignal {
        return this.leases.getSignal(key);
    }

    /**
     * The claim's lease end as last renewed, on the store's clock; 0 once the claim is not held (lost, lapsed, replaced
     * or released). `getClaimRenewedLeaseUntilMs` reads it.
     */
    getClaimLeaseUntilMs(claim: ALWorkClaim): number {
        return this.leases.getLeaseUntilMs(claim);
    }

    /**
     * The claim's lease end as last renewed while it was held, on the store's clock, and never earlier than the lease
     * end it was claimed with: that first end once the claim is not held. The inbound lane reads it for a session's
     * delivery end (`ALInboundHeldClaim.getLeaseUntilMs`), the outbound lane for an RTC attempt's lease as the carrier
     * submits.
     */
    getClaimRenewedLeaseUntilMs(claim: ALWorkClaim): number {
        return Math.max(claim.leaseUntilMs, this.getClaimLeaseUntilMs(claim));
    }

    /**
     * The claim's row, on which a write that fences the claim's own row compares, once any renewal running has
     * answered: as last renewed while the claim is held (a renewal moves the row's reservation stamp), or as claimed
     * once it is not (lost, lapsed, replaced or released), which that fence refuses once the row has moved.
     */
    async readClaimEntry(claim: ALWorkClaim): Promise<ResourceEntry> {
        return await this.leases.readEntry(claim) ?? claim.entry;
    }

    /**
     * Called before a claim of the running batch that may commit work rows of this owner: the batch's
     * end restores no answer and the next round probes, as after any batch. It starts no batch of its
     * own: the running batch's end wakes the engine.
     */
    claimCommitted(): void {
        this.readiness.forget('batch');
    }

    /**
     * Drops the remembered answer and keeps a running probe from storing its own, so the next engine round
     * probes: another owner's commit may have written this owner's rows or moved what its answer rests on, or
     * the owner calls it during a probe whose answer must not stand.
     */
    forgetReadiness(): void {
        this.readiness.forget('external-wake');
    }

    private async hasReadyWork(): Promise<boolean> {
        if (this.shutdown.signal.aborted || this.batch !== undefined || this.dependencies.hold?.isHeld() === true) {
            return false;
        }
        const nowMs = this.dependencies.clock.nowMs();
        const next = await this.readReadyAtMs(nowMs);
        this.dependencies.queueEngine.wakeAt(this.dependencies.workerId, next);
        return next !== undefined && next <= nowMs;
    }

    /**
     * Storage answers only when memory cannot. A remembered "ready at T" answers every round until T
     * arrives without reading anything; a remembered "no work" stands until an invalidation empties it
     * or the memory ages out.
     */
    private async readReadyAtMs(nowMs: number): Promise<number | undefined> {
        const { clock, diagnostics, port, readNextReadyAtMs, workerId } = this.dependencies;
        const standing = this.readiness.getStandingAnswer(nowMs);
        if (standing !== undefined) {
            return standing.readyAtMs;
        }
        const probedAtMs = clock.nowMs();
        const probe = await this.readiness.readProbe(nowMs, () => readNextReadyAtMs(port, nowMs));
        diagnostics?.({
            kind: 'readiness-probe',
            workerId,
            cause: probe.cause,
            readyAtMs: probe.readyAtMs ?? 'none',
            durationMs: computeALWorkElapsedMs(probedAtMs, clock.nowMs())
        });
        return probe.readyAtMs;
    }

    /**
     * The batch's end settles the readiness memory: a commit and a batch both change the rows a probe
     * read, so the answer is dropped unless the batch restores the one its commit set aside. The other
     * ways a change reaches the memory are `committed()`, `claimCommitted()`, a retained claim's
     * settlement, and the engine wake every writer that is not this owner announces its row with.
     */
    private settleReadiness(ended: ALWorkBatchEnd): ALWorkReadinessAnswer | undefined {
        if (ended.run === undefined) {
            return this.readiness.settle(undefined);
        }
        const { claimedCount, completedCount, rejectedCount } = ended.progress;
        return this.readiness.settle({
            claimedCount,
            completedCount,
            rejectedCount,
            completedKeys: ended.completedKeys,
            pageSize: this.dependencies.pageSize,
            startedAtMs: ended.startedAtMs,
            commitPending: this.commitPending
        });
    }

    private runBatch(): Promise<void> {
        if (this.shutdown.signal.aborted || this.dependencies.hold?.isHeld() === true) {
            return Promise.resolve();
        }
        if (this.batch !== undefined) {
            return this.batch;
        }
        const observations = this.dependencies.batchObservations?.tryCreate();
        const deferObservation = this.dependencies.batchObservations === undefined
            ? undefined
            : observations?.defer ?? this.dependencies.batchObservations.discard;
        const { clock, workerId, diagnostics } = this.dependencies;
        const report = new ALWorkBatchReport({ clock, workerId, diagnostics, claimLeases: this.leases });
        this.turns.open();
        this.batch = this.runSelectedWork(deferObservation, report)
            .then((ended) => this.endBatch(ended))
            .catch((error) => this.failBatch(toError(error), report))
            .then(
                () => this.completeBatch(observations, undefined),
                (error) => this.completeBatch(observations, toError(error))
            );
        return this.batch;
    }

    /** Start the owed batch, publish this batch, then join the owed work even when either failed. */
    private async completeBatch(
        observations: ALWorkBatchObservations | undefined,
        primaryFailure: Error | undefined
    ): Promise<void> {
        this.batch = undefined;
        // A row named after the batch's last claim is claimed by the batch its commit owes.
        this.expedited.clear();
        this.expeditedRunsLeft.clear();
        this.expeditedRunsStarted.clear();
        this.dueRerunsStarted.clear();
        let following: Promise<void> | undefined;
        try {
            following = this.runOwedBatch();
        }
        catch (failure) {
            primaryFailure ??= toError(failure);
        }
        if (this.batch === undefined) {
            // No batch takes the turns still waiting: their callers' tasks start now.
            this.turns.close();
        }
        try {
            observations?.publish();
        }
        catch (failure) {
            primaryFailure ??= toError(failure);
        }
        try {
            await following;
        }
        catch (failure) {
            primaryFailure ??= toError(failure);
        }
        if (primaryFailure !== undefined) {
            throw primaryFailure;
        }
    }

    private endBatch(ended: ALWorkBatchEnd): void {
        const restored = this.settleReadiness(ended);
        if (ended.run !== undefined) {
            const { queueEngine, workerId } = this.dependencies;
            queueEngine.wakeAt(workerId, ended.run.selection.nextReadyAtMs ?? restored?.readyAtMs);
        }
        this.wakeAfterProgress(ended.progress);
    }

    private failBatch(error: Error, report: ALWorkBatchReport): void {
        this.readiness.settle(undefined);
        report.end('failed');
        // Handed to the batch that follows, the waiting turns would start batch after failing batch.
        this.turns.close();
        if (error instanceof ALAdmissionCorruptionError) {
            throw error;
        }
        this.reportBatchFailure(error);
    }

    /**
     * A batch that touched work may have written more the page read before it could not see. A batch
     * that touched none advertised its own next time through `wakeAt` and must not re-enter this tick.
     */
    private wakeAfterProgress(counts: ALWorkBatchReport.Progress): void {
        if (counts.claimedCount > 0 || counts.rejectedCount > 0) {
            this.dependencies.queueEngine.wake();
        }
    }

    /**
     * A commit that landed behind the batch earns the immediate re-run the page read missed, which also runs the turns
     * handed after the batch's last turns. With no commit owed, those turns run at once: a batch of their own would
     * cost a selection and could chain.
     */
    private runOwedBatch(): Promise<void> | undefined {
        if (!this.commitPending || this.shutdown.signal.aborted) {
            return;
        }
        this.commitPending = false;
        this.dependencies.queueEngine.wake();
        return this.runBatch().catch((error) => this.reportBatchFailure(toError(error)));
    }

    private async runSelectedWork(
        deferObservation: ALWorkObservationDeferral | undefined,
        report: ALWorkBatchReport
    ): Promise<ALWorkBatchEnd> {
        const { clock } = this.dependencies;
        const startedAtMs = clock.nowMs();
        const progress: ALWorkBatchReport.Progress = {
            claimedCount: 0,
            completedCount: 0,
            rescheduledCount: 0,
            rejectedCount: 0,
            expeditedCount: 0,
            runDurationMs: 0,
            releaseDurationMs: 0
        };
        // Reading work time may retire the connection synchronously when calibration expires.
        // No reservation may start after that callback disposed this loop.
        if (this.shutdown.signal.aborted) {
            return { progress, run: undefined, startedAtMs, completedKeys: new Set() };
        }
        const releases: ALWorkRelease[] = [...await this.finalizeExhaustedWork(progress)];
        let run: ALWorkClaimedRun | undefined;
        try {
            if (!this.shutdown.signal.aborted) {
                run = await this.runClaimedWork({
                    releases,
                    progress,
                    deferObservation,
                    batchStartedAtMs: startedAtMs,
                    report
                });
            }
        }
        finally {
            // The sweep's finalizations are reserved rows already: a selection or a claim that
            // throws must not leave them waiting for their leases to expire.
            this.turns.startStep();
            await this.flushReleases(releases, progress);
        }
        report.end(run === undefined ? 'aborted' : 'drained');
        return { progress, run, startedAtMs, completedKeys: toALWorkCompletedKeys(releases) };
    }

    /**
     * The selection this batch claimed from and the instant its run loop started, or nothing once
     * disposal ended the batch mid-claim, which leaves the wake to whichever batch resumes and ends
     * its report as aborted.
     */
    private async runClaimedWork(input: ALWorkClaimedRunInput): Promise<ALWorkClaimedRun | undefined> {
        const { releases, progress, deferObservation, batchStartedAtMs } = input;
        const { clock, port, pageSize, selectReady } = this.dependencies;
        const selection = await selectReady(port, pageSize, batchStartedAtMs);
        this.leases.hold(selection.claims);
        const selected = [...selection.claims];
        progress.claimedCount = selected.length;
        const runStartedAtMs = clock.nowMs();
        const run = { selection, runStartedAtMs, deferObservation };
        input.report.start({ batchStartedAtMs, selection, runStartedAtMs, progress });
        const grouped = this.startClaimGroup(selected, run);
        const queued: ALWorkBatchQueue = {
            expedited: [],
            selected,
            grouped: new Set(grouped.keys()),
            rerunInGap: false
        };
        for (
            let claim = await this.shiftClaim(queued, input);
            claim !== undefined;
            claim = await this.shiftClaim(queued, input)
        ) {
            const attempt = grouped.get(claim);
            await this.leases.renewIfDue();
            if (!this.leases.isHeld(claim) && attempt === undefined) {
                // Its renewal found the claim lost: running it could run the row twice, or run an ended row.
                continue;
            }
            if (this.shutdown.signal.aborted && attempt === undefined) {
                // Selection or successor reservation may finish after disposal. Release unstarted
                // work without spending an attempt; already started group members still settle below.
                this.oweRelease(releases, { claim, outcome: { status: 'not-ready', readyAtMs: clock.nowMs() } });
                progress.rescheduledCount += 1;
                continue;
            }
            const ran = await this.runOne(claim, progress, { ...run, attempt });
            if (ran === undefined || this.rerunsExpedited(ran.release, queued, progress)) {
                continue;
            }
            this.oweRelease(releases, ran.release);
            await this.queueSuccessors(ran, queued, input);
        }
        return this.shutdown.signal.aborted ? undefined : run;
    }

    /** Starts the attempts of the selection's claim group, unless disposed, and owes each one's release as it settles. */
    private startClaimGroup(
        selected: readonly ALWorkClaim[],
        run: ALWorkClaimedRun
    ): ReadonlyMap<ALWorkClaim, Promise<ALWorkAttemptResult<TSuccession>>> {
        const grouped = this.shutdown.signal.aborted
            ? undefined
            : this.dependencies.runClaimGroup?.(selected, run.runStartedAtMs, run.deferObservation);
        grouped?.forEach((attempt, claim) => this.oweGroupedRelease(claim, attempt));
        return grouped ?? new Map();
    }

    /**
     * Keeps a release for the batch's one release write, and states it to the leases: a renewal that would let the
     * claim lapse before that write releases it there instead.
     */
    private oweRelease(releases: ALWorkRelease[], release: ALWorkRelease): void {
        releases.push(release);
        this.leases.owe(release);
    }

    /**
     * A grouped claim's attempt settles before its turn, so the leases are owed its release from then, not from its
     * turn behind a slower claim; its turn still counts it and keeps its release. Groups start together: a later
     * rejection is observed here while an earlier attempt settles, and is owed the outcome its turn gives it.
     */
    private oweGroupedRelease(claim: ALWorkClaim, attempt: Promise<ALWorkAttemptResult<TSuccession>>): void {
        void attempt.then(
            (result) => {
                if (result.status !== 'retained') {
                    this.leases.owe({ claim, outcome: toALWorkOutcome(result) });
                }
            },
            (error) => this.leases.owe({ claim, outcome: toALWorkFailureOutcome(toError(error)) })
        );
    }

    /** Queues the successor a completed claim hands its place to behind every claim the batch holds, unless disposed. */
    private async queueSuccessors(
        ran: ALWorkSettledRun<TSuccession>,
        queued: ALWorkBatchQueue,
        input: ALWorkClaimedRunInput
    ): Promise<void> {
        const { progress, batchStartedAtMs } = input;
        if (this.shutdown.signal.aborted) {
            return;
        }
        const successors = await this.claimSuccessors(ran.handOn, progress.claimedCount, batchStartedAtMs);
        queued.selected.push(...successors);
        progress.claimedCount += successors.length;
    }

    /**
     * The batch's next claim: an expedited row still pending goes before every claim the batch selected, behind the
     * expedited rows named before it, so expedited rows run oldest first. With no expedited claim held, the turns
     * waiting run first, and a row one of them named is claimed ahead of the selection. The turns run are those
     * waiting when the batch reached them, so a stream of arrivals never holds the batch's own claims back. A claim
     * whose `not-ready` answer fell due runs again behind the expedited claims and ahead of the selection: it is looked
     * for ahead of the waiting turns and again behind them, which take time of their own, and one runs again at most
     * before the batch takes its next claim.
     */
    private async shiftClaim(queued: ALWorkBatchQueue, input: ALWorkClaimedRunInput): Promise<ALWorkClaim | undefined> {
        await this.queueExpedited(queued, input.progress);
        let rerun = this.takeDueRerun(queued, input);
        if (rerun === undefined && queued.expedited.length === 0 && await this.turns.runWaiting()) {
            await this.queueExpedited(queued, input.progress);
            rerun = this.takeDueRerun(queued, input);
        }
        queued.rerunInGap = rerun !== undefined;
        return rerun ?? queued.expedited.shift() ?? queued.selected.shift();
    }

    /**
     * The claim whose `not-ready` answer fell due earliest, taken back from the batch's releases to run again in the
     * batch: its row stays reserved, so the queue is asked nothing, and the batch's end releases its last answer as it
     * releases any. Only while the batch still has a selected claim to run, so a batch never outlasts its own claims
     * running a row again, and one such run between two of its claims, so a row that keeps answering `not-ready` holds
     * them back by one run each. A disposed loop runs none again.
     */
    private takeDueRerun(queued: ALWorkBatchQueue, input: ALWorkClaimedRunInput): ALWorkClaim | undefined {
        const { releases, progress } = input;
        if (
            queued.rerunInGap || queued.expedited.length > 0 || queued.selected.length === 0 ||
            this.shutdown.signal.aborted
        ) {
            return undefined;
        }
        const nowMs = this.dependencies.clock.nowMs();
        const due = releases
            .filter((release) => computeALWorkRerunAtMs(release) <= nowMs && this.isRerunnable(release.claim, queued))
            .reduce<ALWorkRelease | undefined>(resolveALWorkEarlierRerun, undefined);
        if (due === undefined || !this.leases.disown(due.claim)) {
            return undefined;
        }
        releases.splice(releases.indexOf(due), 1);
        progress.rescheduledCount -= 1;
        this.countDueRerun(due.claim);
        return due.claim;
    }

    /**
     * Whether the batch may run a claim that answered `not-ready` again: it is still held, its attempt was not its
     * claim group's, which is one run, and an expedited claim has a run left.
     */
    private isRerunnable(claim: ALWorkClaim, queued: ALWorkBatchQueue): boolean {
        return this.leases.isHeld(claim) && !queued.grouped.has(claim) &&
            this.expeditedRunsLeft.get(toKeyAsString(claim.entry.key)) !== 0;
    }

    /** An expedited claim spends one of its runs on the run its due `not-ready` answer gives it; any other counts it. */
    private countDueRerun(claim: ALWorkClaim): void {
        const key = toKeyAsString(claim.entry.key);
        const runsLeft = this.expeditedRunsLeft.get(key);
        if (runsLeft === undefined) {
            this.dueRerunsStarted.set(key, (this.dueRerunsStarted.get(key) ?? 0) + 1);
        }
        else {
            this.expeditedRunsLeft.set(key, runsLeft - 1);
        }
    }

    private async queueExpedited(queued: ALWorkBatchQueue, progress: ALWorkBatchReport.Progress): Promise<void> {
        const expedited = await this.claimExpedited();
        progress.claimedCount += expedited.length;
        progress.expeditedCount += expedited.length;
        queued.expedited.push(...expedited);
    }

    /**
     * An expedited claim that answered `retry` with runs left runs again in its own place instead of going to the
     * release: it was the oldest expedited claim, so it stays ahead of every row named after it.
     */
    private rerunsExpedited(
        release: ALWorkRelease,
        queued: ALWorkBatchQueue,
        progress: ALWorkBatchReport.Progress
    ): boolean {
        const key = toKeyAsString(release.claim.entry.key);
        const runsLeft = this.expeditedRunsLeft.get(key) ?? 0;
        if (release.outcome.status !== 'retry' || runsLeft === 0 || this.shutdown.signal.aborted) {
            return false;
        }
        this.expeditedRunsLeft.set(key, runsLeft - 1);
        progress.rescheduledCount -= 1;
        queued.expedited.unshift(release.claim);
        return true;
    }

    /**
     * At most a page of the expedited rows, each still new or retrying as read; the rest wait for the claim after.
     * One that cannot be claimed is left to the batch its commit owes, and the failure is stated as a batch failure
     * is, as a successor's is.
     */
    private async claimExpedited(): Promise<readonly ALWorkClaim[]> {
        if (this.expedited.size === 0 || this.shutdown.signal.aborted) {
            return [];
        }
        const { port, pageSize } = this.dependencies;
        const rows = [...this.expedited.values()].slice(0, pageSize);
        rows.forEach((row) => this.expedited.delete(toKeyAsString(row.key)));
        try {
            const entries = await Promise.all(rows.map((row) => port.readEntry(row.key)));
            const observed = entries.filter((entry) => entry !== undefined);
            const claims = observed.length === 0 ? [] : await port.claimObserved(observed);
            this.leases.hold(claims);
            const maxRuns = new Map(rows.map((row) => [toKeyAsString(row.key), row.maxRuns]));
            for (const claim of claims) {
                const key = toKeyAsString(claim.entry.key);
                this.expeditedRunsLeft.set(key, (maxRuns.get(key) ?? 1) - 1);
            }
            return claims;
        }
        catch (error) {
            this.reportBatchFailure(toError(error));
            return [];
        }
    }

    /**
     * The successor a completion that named a succession hands its place to, while the batch holds fewer than a
     * page and its age since `batchStartedAtMs` is below `untilBatchAgeMs`; both are decided before anything is read.
     * One that cannot be claimed is left to the next selection, and the failure is stated as a batch failure is:
     * throwing here would strand the claims this batch has not run yet.
     */
    private async claimSuccessors(
        handOn: ALWorkCompletedWithSuccession<TSuccession> | undefined,
        claimedCount: number,
        batchStartedAtMs: number
    ): Promise<readonly ALWorkClaim[]> {
        const { claimSuccessor, clock, pageSize, port } = this.dependencies;
        if (
            claimSuccessor === undefined || handOn === undefined || claimedCount >= pageSize ||
            computeALWorkElapsedMs(batchStartedAtMs, clock.nowMs()) >= claimSuccessor.untilBatchAgeMs
        ) {
            return [];
        }
        try {
            const successor = await claimSuccessor.claim(port, handOn.succession);
            const successors = successor === undefined ? [] : [successor];
            this.leases.hold(successors);
            return successors;
        }
        catch (error) {
            this.reportBatchFailure(toError(error));
            return [];
        }
    }

    private async finalizeExhaustedWork(
        progress: ALWorkBatchReport.Progress
    ): Promise<readonly ALWorkRelease[]> {
        const { port, pageSize } = this.dependencies;
        const releases: ALWorkRelease[] = [];
        const claims = await port.finalizeExhausted(pageSize);
        this.leases.hold(claims);
        for (const claim of claims) {
            // These rows were already reserved for finalization, even if disposal began during the read.
            this.oweRelease(releases, { claim, outcome: { status: 'non-retryable' } });
            progress.rejectedCount += 1;
        }
        return releases;
    }

    /** What the batch owes this claim: its release and the succession it named, or nothing for a retained one. */
    private async runOne(
        claim: ALWorkClaim,
        progress: ALWorkBatchReport.Progress,
        turn: ALWorkClaimTurn<TSuccession>
    ): Promise<ALWorkSettledRun<TSuccession> | undefined> {
        const { clock, runClaim } = this.dependencies;
        const runStartedAtMs = clock.nowMs();
        this.countExpeditedRun(claim);
        this.turns.startStep();
        let result: ALWorkAttemptResult<TSuccession>;
        try {
            result = await (turn.attempt ?? runClaim(claim, turn.runStartedAtMs, turn.deferObservation));
        }
        catch (error) {
            const failure = toError(error);
            this.reportCorruptClaim(claim, failure);
            result = toALWorkFailureOutcome(failure);
        }
        progress.runDurationMs += computeALWorkElapsedMs(runStartedAtMs, clock.nowMs());
        switch (result.status) {
            case 'retained':
                this.releaseRetainedClaim(claim, result.settled);
                return undefined;
            case 'completed':
            case 'completed-with-succession':
                progress.completedCount += 1;
                break;
            case 'non-retryable':
                progress.rejectedCount += 1;
                break;
            case 'retry':
            case 'not-ready':
                progress.rescheduledCount += 1;
                break;
        }
        const handOn = result.status === 'completed-with-succession' ? result : undefined;
        return { release: { claim, outcome: toALWorkOutcome(result) }, handOn };
    }

    private countExpeditedRun(claim: ALWorkClaim): void {
        const key = toKeyAsString(claim.entry.key);
        if (this.expeditedRunsLeft.has(key)) {
            this.expeditedRunsStarted.set(key, (this.expeditedRunsStarted.get(key) ?? 0) + 1);
        }
    }

    /** A claim that ends on a corrupt record drops its work for good, an accepted message's among it; this is its trace. */
    private reportCorruptClaim(claim: ALWorkClaim, error: Error): void {
        if (error instanceof ALAdmissionCorruptionError) {
            console.error('ALM work ended on a corrupt record', toKeyAsString(claim.entry.key), error);
        }
    }

    /**
     * Releases what the batch owes: a claim found lost releases nothing, and leaves the counts, so its batch completed
     * fewer claims than it claimed and restores no readiness answer. A claim a renewal already released where it would
     * have lapsed is written no second time and keeps its count.
     */
    private async flushReleases(
        releases: readonly ALWorkRelease[],
        progress: ALWorkBatchReport.Progress
    ): Promise<void> {
        const { clock, port, storageHealth } = this.dependencies;
        const { owed, lost } = await this.leases.takeReleases(releases);
        // Taken before the batch's write: one the store rejects would leave it to the next batch's count.
        progress.releaseDurationMs = this.leases.takeLapseReleaseDurationMs();
        // Read once any release a renewal had in flight was answered: its time is in the count above already.
        const startedAtMs = clock.nowMs();
        subtractALWorkLostOutcomes(progress, lost);
        // Every claim still held that is not retained is one this batch threw past: renewing it would hold its row for
        // the process's life.
        this.leases.dropUnretained();
        await port.releaseAll(owed);
        const endedAtMs = clock.nowMs();
        progress.releaseDurationMs += computeALWorkElapsedMs(startedAtMs, endedAtMs);
        if (releases.length > 0) {
            storageHealth?.recordRecoveryPoint(endedAtMs);
        }
    }

    /**
     * A rejected `settled` only logs here: the release never runs and renewal stops, so the claim is recovered solely
     * by lease expiry (the port's timeout-reservation path), and it is never added to the batch's counts on this path
     * or on the eventual release. Its renewal goes on until its release, which names the renewed row; a lost claim
     * releases nothing.
     */
    private releaseRetainedClaim(claim: ALWorkClaim, settled: Promise<ALWorkOutcome>): void {
        this.leases.retain(claim);
        const release = settled
            .then(async (outcome) => {
                const { owed } = await this.leases.takeReleases([{ claim, outcome }]);
                if (owed.length > 0) {
                    await this.dependencies.port.releaseAll(owed);
                }
            })
            .catch((error) => {
                this.leases.drop(claim);
                console.error('Retained ALM work failed', error);
            })
            .finally(() => {
                // This release lands after its batch ended, so it is the one row change no batch
                // boundary covers: the remembered answer still describes the row as reserved.
                this.readiness.forget('retained-release');
                this.dependencies.queueEngine.wake();
            });
        this.retainedReleases.add(release);
        void release.then(() => {
            this.retainedReleases.delete(release);
        });
    }

    /** A storage failure wrote nothing, so its rows wait for the next batch; the store's health states it. */
    private reportBatchFailure(error: Error): void {
        const unavailable = toALStorageUnavailable(error);
        const { storageHealth } = this.dependencies;
        if (unavailable === undefined || storageHealth === undefined) {
            console.error('ALM work batch failed', error);
            return;
        }
        storageHealth.recordFailure(unavailable);
    }
}

/** A row given no run would never meet the bound that sends its retry to the batch's release. */
function assertALWorkExpeditedRuns(maxRuns: number): void {
    if (!Number.isSafeInteger(maxRuns) || maxRuns < 1) {
        throw new RangeError('An expedited row is given at least one run');
    }
}

/** Each outcome leaves the count `runOne` and the release paths added it to. */
function subtractALWorkLostOutcomes(progress: ALWorkBatchReport.Progress, lost: readonly ALWorkRelease[]): void {
    for (const { outcome } of lost) {
        switch (outcome.status) {
            case 'completed':
                progress.completedCount -= 1;
                break;
            case 'non-retryable':
                progress.rejectedCount -= 1;
                break;
            case 'retry':
            case 'not-ready':
                progress.rescheduledCount -= 1;
                break;
        }
    }
}

/** When the claim of a release asked to run again: never, unless it answered `not-ready`. */
function computeALWorkRerunAtMs(release: ALWorkRelease): number {
    return release.outcome.status === 'not-ready' ? release.outcome.readyAtMs : Infinity;
}

function resolveALWorkEarlierRerun(earliest: ALWorkRelease | undefined, release: ALWorkRelease): ALWorkRelease {
    return earliest !== undefined && computeALWorkRerunAtMs(earliest) <= computeALWorkRerunAtMs(release)
        ? earliest
        : release;
}

function toALWorkCompletedKeys(releases: readonly ALWorkRelease[]): ReadonlySet<string> {
    return new Set(
        releases
            .filter((release) => release.outcome.status === 'completed')
            .map((release) => toKeyAsString(release.claim.entry.key))
    );
}

/** The one place a thrown claim becomes an outcome; the caught value is normalized before it. */
export function toALWorkFailureOutcome(error: Error): ALWorkOutcome {
    return error instanceof ALAdmissionCorruptionError || error instanceof NonRetryableException
        ? { status: 'non-retryable' }
        : { status: 'retry' };
}
