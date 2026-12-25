import { toKeyAsString } from '../../queuebox/ResourceEntry.ts';
import { createDefaultBackgroundTimers } from '../../resilience/timers.ts';
import type { InboxOutboxEngine } from '../../services/inbox-outbox-engine.ts';
import {
    computeALWorkLeaseSweepState,
    createLimitedALWorkLeaseRecovery,
    type ALWorkLeaseRecovery
} from '../work/al-work-lease-recovery.ts';
import { AL_WORK_READINESS_MEMORY_MS, ALWorkLoop, type ALWorkReadySelection } from '../work/al-work-loop.ts';
import {
    createALWorkQueuePort,
    isALWorkReleaseAbandoned,
    type ALWorkClaim,
    type ALWorkOutcome,
    type ALWorkQueuePort,
    type ALWorkRelease
} from '../work/al-work-queue-port.ts';
import { readALWorkReadyAt } from '../work/read-al-work-ready-at.ts';

import type { ALReceiptRecordRef } from './al-receipt-record-keys.ts';
import type { ALReceiptRecordEndedHead } from './al-receipt-record-rows.ts';
import type { ALReceiptRecordStores } from './al-receipt-record-stores.ts';
import {
    decodeALReceiptRecordWorkEntry,
    isALReceiptRecordEndedWorkEntry,
    toALReceiptRecordWorkKey,
    toALReceiptRecordWorkType,
    type ALReceiptRecordWork
} from './al-receipt-record-work-entry.ts';
import type { ALReceiptRecord } from './al-receipt-record.ts';

export const AL_RECEIPT_RECORD_WORK_LEASE_MS = 10_000;
const AL_RECEIPT_RECORD_WORK_PAGE_SIZE = 16;
/** The least a deadline row waits when the queue called it due and the record did not. */
export const AL_RECEIPT_RECORD_NOT_DUE_WAIT_MS = 250;

export namespace ALReceiptRecordWorker {
    export interface Dependencies {
        readonly record: ALReceiptRecord;
        readonly stores: ALReceiptRecordStores;
        readonly workerId: string;
        readonly queueEngine: InboxOutboxEngine;
        /** The clock `record` reads; the queue's own due check may read another. */
        readonly clock: { nowMs(): number; };
        readonly random: () => number;
        /** Delivers the terminal receipt of an ended head; a rejection retries the work row. */
        readonly writeEndedReceipt: (ended: ALReceiptRecordEndedHead) => Promise<void>;
        /**
         * A deadline pass found no head: the open head expired with the row, which lives as long, so no terminal
         * receipt is ever sent for it. Called once per such pass, which then completes the row.
         */
        readonly recordExpiredOpenReceipt: () => void;
        /** An ended row's claim read no ended head: the head expired first, so its terminal receipt is never written. */
        readonly recordAbsentEndedHead: () => void;
        /**
         * The work queue gave an ended row up once this instance's release of it was written: its delivery failed on
         * the row's last attempt, or its claim ended non-retryable (a corrupt row, or a lease that ran out on the last
         * attempt, which the finalization sweep releases).
         */
        readonly recordAbandonedEndedReceipt: () => void;
    }
}

const COMPLETED: ALWorkOutcome = { status: 'completed' };
const RETRY: ALWorkOutcome = { status: 'retry' };

/**
 * Claims the record's deadline and ended work on whichever instance runs it. Deadline work acts once: a second `end`
 * answers `conflict` or `head-absent`. Ended work delivers at least once: a row claimed again (its lease ran out
 * during a slow delivery, or a crash fell between the delivery and the release) delivers again, so the owner's
 * `writeEndedReceipt` must be safe to repeat.
 */
export class ALReceiptRecordWorker {
    private readonly dependencies: ALReceiptRecordWorker.Dependencies;
    private readonly work: ALWorkLoop;

    constructor(dependencies: ALReceiptRecordWorker.Dependencies) {
        this.dependencies = dependencies;
        const { clock, queueEngine, workerId } = dependencies;
        const leaseRecovery = createLimitedALWorkLeaseRecovery(AL_RECEIPT_RECORD_WORK_LEASE_MS, clock.nowMs());
        this.work = new ALWorkLoop({
            timers: createDefaultBackgroundTimers(),
            workerId,
            port: createALReceiptRecordWorkPort(dependencies, leaseRecovery),
            queueEngine,
            ownsQueueEngine: false,
            clock,
            pageSize: AL_RECEIPT_RECORD_WORK_PAGE_SIZE,
            readNextReadyAtMs: (port, nowMs) =>
                readALWorkReadyAt(port, {
                    nowMs,
                    pageSize: AL_RECEIPT_RECORD_WORK_PAGE_SIZE,
                    leaseMs: AL_RECEIPT_RECORD_WORK_LEASE_MS,
                    leaseSweeps: computeALWorkLeaseSweepState(leaseRecovery, nowMs),
                    readHeldUntilMs: () => undefined
                }),
            readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
            selectReady: (port, pageSize) => this.selectReady(port, pageSize),
            claimSuccessor: undefined,
            runClaim: (claim) => this.runClaim(claim),
            diagnostics: undefined
        });
    }

    /** After an `open` or `end` this instance committed: the row it wrote and when it comes due. */
    committed(work: ALReceiptRecordWork, dueAtMs: number): void {
        const key = toALReceiptRecordWorkKey(this.dependencies.stores.namespace, work.kind, work.ref);
        this.work.committed({ dueByMs: dueAtMs, writtenKeys: [toKeyAsString(key)] });
    }

    async dispose(): Promise<void> {
        await this.work.dispose();
    }

    /** The record reserves straight from the queue, so it reads no page and observes no row's wait. */
    private async selectReady(port: ALWorkQueuePort, pageSize: number): Promise<ALWorkReadySelection> {
        const { clock } = this.dependencies;
        const startedAtMs = clock.nowMs();
        const claims = await port.claim({ maxCount: pageSize, observedEntries: undefined, heldTypes: new Set() });
        return {
            claims,
            nextReadyAtMs: undefined,
            selectionDurationMs: 0,
            claimDurationMs: Math.max(0, clock.nowMs() - startedAtMs),
            earliestDueAtMs: undefined
        };
    }

    private async runClaim(claim: ALWorkClaim): Promise<ALWorkOutcome> {
        const work = decodeALReceiptRecordWorkEntry(claim.entry, this.dependencies.stores.namespace);
        return work.kind === 'deadline' ? await this.endAtDeadline(work.ref) : await this.writeEnded(work.ref);
    }

    private async endAtDeadline(ref: ALReceiptRecordRef): Promise<ALWorkOutcome> {
        this.work.claimCommitted();
        const ended = await this.dependencies.record.end(ref);
        return ended.left === undefined ? COMPLETED : await this.toDeadlineRefusalOutcome(ref, ended.left);
    }

    /**
     * No head leaves nothing to do but count it: on one clock an ended head outlives the deadline row, so a head gone
     * at its deadline pass expired open. A conflict is re-read: an ended head was ended elsewhere, an absent one expired, and
     * one still open lost a fence another write held, so the row is retried. `not-due` means the queue's clock ran
     * ahead of the record's, so the row waits what the record still lacks.
     */
    private async toDeadlineRefusalOutcome(
        ref: ALReceiptRecordRef,
        refusal: ALReceiptRecord.HeadAbsent | ALReceiptRecord.NotDue | ALReceiptRecord.Conflict
    ): Promise<ALWorkOutcome> {
        switch (refusal.kind) {
            case 'conflict': {
                const head = (await this.dependencies.record.read(ref)).right?.head;
                if (head === undefined) {
                    this.dependencies.recordExpiredOpenReceipt();
                    return COMPLETED;
                }
                return head.phase === 'open' ? RETRY : COMPLETED;
            }
            case 'head-absent':
                this.dependencies.recordExpiredOpenReceipt();
                return COMPLETED;
            case 'not-due': {
                const nowMs = this.dependencies.clock.nowMs();
                const { deadlineAtMs } = refusal.view.head.opening;
                return {
                    status: 'not-ready',
                    readyAtMs: nowMs + Math.max(deadlineAtMs - nowMs, AL_RECEIPT_RECORD_NOT_DUE_WAIT_MS)
                };
            }
        }
    }

    /**
     * The transaction that wrote the ended row ended the head, so a claim that reads no ended head (none, or an open one
     * under the same ref) found it expired, and the terminal receipt is lost with it.
     */
    private async writeEnded(ref: ALReceiptRecordRef): Promise<ALWorkOutcome> {
        const head = (await this.dependencies.record.read(ref)).right?.head;
        if (head === undefined || head.phase === 'open') {
            this.dependencies.recordAbsentEndedHead();
            return COMPLETED;
        }
        await this.dependencies.writeEndedReceipt(head);
        return COMPLETED;
    }
}

function createALReceiptRecordWorkPort(
    dependencies: ALReceiptRecordWorker.Dependencies,
    leaseRecovery: ALWorkLeaseRecovery
): ALWorkQueuePort {
    const { stores, clock, random, recordAbandonedEndedReceipt } = dependencies;
    const port = createALWorkQueuePort({
        queue: stores.backend.workQueue,
        workTypes: new Set([toALReceiptRecordWorkType(stores.namespace)]),
        leaseMs: AL_RECEIPT_RECORD_WORK_LEASE_MS,
        nowMs: () => clock.nowMs(),
        random,
        leaseRecovery
    });
    return {
        ...port,
        releaseAll: (releases) => releaseALReceiptRecordWork(port, releases, recordAbandonedEndedReceipt)
    };
}

/**
 * Every release of the record's work passes here, the finalization sweep's among them, so an ended row the queue
 * gives up on is counted once its release is written. A release the queue drops because another instance recovered
 * that row is counted too. A claim the loop's renewal found lost (taken over, ended or expired) never reaches
 * here: an owner that took the row over counts it on its own release.
 */
async function releaseALReceiptRecordWork(
    port: ALWorkQueuePort,
    releases: readonly ALWorkRelease[],
    recordAbandonedEndedReceipt: () => void
): Promise<void> {
    await port.releaseAll(releases);
    for (const release of releases) {
        if (isALReceiptRecordEndedWorkEntry(release.claim.entry) && isALWorkReleaseAbandoned(release)) {
            recordAbandonedEndedReceipt();
        }
    }
}
