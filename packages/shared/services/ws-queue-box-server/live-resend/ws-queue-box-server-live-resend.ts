import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALQosEffectivePolicy } from '../../../al-contracts/al-policy.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type { ALInboundStoredPlanningRead } from '../../../alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageReference } from '../../../alm/inbound/al-inbound-canonical-message.ts';
import type { ALInboundMessageRuntime } from '../../../alm/inbound/al-inbound-message-runtime.ts';
import type { ALOutboundMessageRuntime } from '../../../alm/outbound/al-outbound-message-runtime.ts';
import type { ALReceiptRecordRef } from '../../../alm/receipt-record/al-receipt-record-keys.ts';
import type { ALReceiptRecord } from '../../../alm/receipt-record/al-receipt-record.ts';
import { RateLimiter } from '../../../resilience/rate-limiter.ts';
import { BoundedDueSchedule } from '../../../resilience/timing/bounded-due-schedule.ts';
import { toError } from '../../../resilience/to-error.ts';
import type { InboxOutboxEngine } from '../../inbox-outbox-engine.ts';
import type { WsDeliveryDiagnosticsEvent } from '../ws-queue-box-server-contracts.ts';
import type { WsQueueBoxServerDeliveryReporting } from '../ws-queue-box-server-delivery-reporting.ts';

import {
    computeWsQueueBoxServerLiveResendEntry,
    type WsQueueBoxServerFirstLivePublicationDto,
    type WsQueueBoxServerLiveResendEntry,
    type WsQueueBoxServerLiveResendEntryRefusal
} from './compute-ws-queue-box-server-live-resend-entry.ts';
import {
    computeWsQueueBoxServerLiveResendNextEntry,
    computeWsQueueBoxServerLiveResendTick,
    resolveWsQueueBoxServerLiveResendNextEntry,
    type WsQueueBoxServerLiveResendRepublication
} from './compute-ws-queue-box-server-live-resend-tick.ts';

export namespace WsQueueBoxServerLiveResend {
    export interface Dependencies {
        /** The engine the service's queues run on; the owner includes one task in it. */
        readonly engine: InboxOutboxEngine;
        /** The epoch-millisecond clock `engine` schedules by. */
        readonly clock: ALOutboundMessageRuntime.Clock;
        /** The service's guarded diagnostics sink, told one `live-resend` event for each thing the owner does. */
        readonly deliveryReporting: WsQueueBoxServerDeliveryReporting;
        /** The one policy the server holds a client's message to, the receipt's terms included. */
        readonly resolvePolicy: (message: ALMessage, originPeerId: string) => ALQosEffectivePolicy;
        /** The receipt record's `read`, absent when no head exists. */
        readonly readReceipt: (ref: ALReceiptRecordRef) => Promise<ALReceiptRecord.View | undefined>;
        /** The shared inbound store's read of the stored send. */
        readonly readStoredSend: (
            reference: ALInboundMessageReference,
            nowMs: number
        ) => Promise<Pick<ALInboundStoredPlanningRead, 'msg' | 'source'> | undefined>;
    }

    /** The stored send to publish again, to the recipients it is owed, by a republication that clamps it. */
    export interface DueResend {
        readonly message: ALMessage;
        readonly source: Extract<ALInboundMessageRuntime.Source, { kind: 'ws-client'; }>;
        /**
         * In the send's room: the recipients its receipt owes, or, for a send nobody was written, the audience it was
         * admitted to, its sender included, whom the republication leaves out. Undefined for a send that names no room.
         */
        readonly recipientPeerIds: readonly string[] | undefined;
        /** The member the resend's sender is judged as (D1); undefined when the first hand-on named none. */
        readonly senderPrincipalId: string | undefined;
        /** The message's deadline under its policy, at or before the one the first hand-on clamped it to. */
        readonly deadlineAtMs: number;
    }

    /**
     * Invoked by the engine's pass, one due resend at a time, at most the entry's attempts per message. It answers what
     * its notice met; its rejection spends the attempt and is reported, and is never retried inside the pass.
     */
    export type Republish = (resend: DueResend) => Promise<WsQueueBoxServerLiveResendRepublication>;

    export type ScheduleResult =
        | WsQueueBoxServerLiveResendEntryRefusal
        | BoundedDueSchedule.ScheduleResult
        | 'no-republication'
        | 'disposed'
        /** The policy or the engine threw; the send is not scheduled and the failure is logged. */
        | 'failed';
}

const TASK_ID = 'ws-queue-box-server-live-resend';
/** C3: the scheduled messages a process holds at once. */
const MAX_SCHEDULED = 4_096;
/** D5: one origin session's share, the caps design's 20 receipted sends a second scheduled about 6 s each. */
const MAX_SCHEDULED_PER_ORIGIN = 128;
/** C3: the republications a process makes a second, sustained; the bucket starts full. */
const MAX_REPUBLICATIONS_PER_SECOND = 50;
/** How long the limiter takes to refill one token: 20 ms at 50 a second. */
const TOKEN_INTERVAL_MS = Math.ceil(1_000 / MAX_REPUBLICATIONS_PER_SECOND);
/** A tick taken more than this after its entry was due is reported as late. */
const LATE_RESEND_AFTER_MS = 1_000;

/**
 * Remembers in process memory each receipted send the WS server handed on over the live path, and each send whose
 * first notice the transport refused, and publishes the stored copy again to the recipients its receipt has not
 * counted, or to whom it was first published, one due entry at a time on the service's engine. The router decides what
 * a resend does by the republication it registers; this owner decides when and how often.
 */
export class WsQueueBoxServerLiveResend {
    private readonly dependencies: WsQueueBoxServerLiveResend.Dependencies;
    /** Asked before a tick reads anything, spent when it republishes; nobody else spends it. */
    private readonly rateLimiter: RateLimiter;
    private readonly dueResends = new BoundedDueSchedule<WsQueueBoxServerLiveResendEntry>({
        capacity: MAX_SCHEDULED,
        capacityPerOwner: MAX_SCHEDULED_PER_ORIGIN
    });
    private republish: WsQueueBoxServerLiveResend.Republish | undefined;
    private disposed = false;

    constructor(dependencies: WsQueueBoxServerLiveResend.Dependencies) {
        this.dependencies = dependencies;
        this.rateLimiter = RateLimiter.initWithTs(1_000, MAX_REPUBLICATIONS_PER_SECOND, dependencies.clock.nowMs());
        dependencies.engine.includeTask(TASK_ID, {
            name: TASK_ID,
            maxConcurrency: () => 1,
            isWork: () => this.isTickReady(dependencies.clock.nowMs()),
            runnable: () => this.runDueTicks(),
            ongoingTasks: []
        });
    }

    /** Registers the router's republication once; a send is scheduled only after it. */
    onResendDueDo(republish: WsQueueBoxServerLiveResend.Republish): void {
        if (this.republish !== undefined) {
            throw new Error('The WS live resend already has a republication.');
        }
        this.republish = republish;
    }

    /**
     * Schedules a first publication the router reports, published now; nothing when the router's path is not one the
     * resend serves. Never throws: the router calls it inside the delivery work, which a throw would fail and run again.
     */
    schedule(
        publication: WsQueueBoxServerFirstLivePublicationDto | undefined
    ): WsQueueBoxServerLiveResend.ScheduleResult {
        const scheduled = this.scheduleOrRefuse(publication);
        const notScheduled = toNotScheduledEvent(scheduled);
        if (notScheduled !== undefined) {
            this.dependencies.deliveryReporting.recordDiagnostics(notScheduled);
        }
        return scheduled;
    }

    /** Clears the schedule and removes the task; a pass in flight stops before its next entry. Nothing is flushed. */
    dispose(): void {
        this.disposed = true;
        this.dependencies.engine.excludeTask(TASK_ID);
        this.dueResends.clear();
    }

    private scheduleOrRefuse(
        publication: WsQueueBoxServerFirstLivePublicationDto | undefined
    ): WsQueueBoxServerLiveResend.ScheduleResult {
        if (this.disposed) {
            return 'disposed';
        }
        if (this.republish === undefined) {
            return 'no-republication';
        }
        if (publication === undefined) {
            return 'not-covered';
        }
        try {
            const { message } = publication;
            const effective = this.dependencies.resolvePolicy(message, message.id.senderId);
            return computeWsQueueBoxServerLiveResendEntry(publication, effective, this.dependencies.clock.nowMs())
                .fold<WsQueueBoxServerLiveResend.ScheduleResult>(
                    (refusal) => refusal,
                    (entry) => this.scheduleEntry(entry)
                );
        }
        catch (error) {
            console.error(`WS live resend of ${publication.message.id.msgId} could not be scheduled:`, toError(error));
            return 'failed';
        }
    }

    private scheduleEntry(entry: WsQueueBoxServerLiveResendEntry): BoundedDueSchedule.ScheduleResult {
        const scheduled = this.dueResends.schedule({
            key: toScheduleKey(entry.ref),
            owner: entry.ref.originPeerId,
            dueAtMs: entry.dueAtMs,
            value: entry
        });
        this.dependencies.engine.wakeAt(TASK_ID, this.dueResends.getNextDueAtMs());
        return scheduled;
    }

    /** A held pass starts nothing, so a settle loop on a hand clock ends while the limiter has no token. */
    private isTickReady(nowMs: number): boolean {
        const nextDueAtMs = this.dueResends.getNextDueAtMs();
        return nextDueAtMs !== undefined && nextDueAtMs <= nowMs && this.rateLimiter.isAllowedAt(nowMs);
    }

    /** Drains every due entry in due order, then wakes the engine at the next due time or the next token. */
    private async runDueTicks(): Promise<void> {
        const { engine, clock, deliveryReporting } = this.dependencies;
        while (!this.disposed) {
            const nowMs = clock.nowMs();
            const nextDueAtMs = this.dueResends.getNextDueAtMs();
            if (nextDueAtMs === undefined || nextDueAtMs > nowMs) {
                engine.wakeAt(TASK_ID, nextDueAtMs);
                return;
            }
            if (!this.rateLimiter.isAllowedAt(nowMs)) {
                deliveryReporting.recordDiagnostics({ kind: 'live-resend', outcome: 'held-pass' });
                engine.wakeAt(TASK_ID, nowMs + TOKEN_INTERVAL_MS);
                return;
            }
            const due = this.dueResends.takeDue(nowMs);
            if (due === undefined) {
                return;
            }
            await this.runTick(due.value, nowMs);
        }
    }

    private async runTick(entry: WsQueueBoxServerLiveResendEntry, nowMs: number): Promise<void> {
        if (nowMs - entry.dueAtMs > LATE_RESEND_AFTER_MS) {
            this.dependencies.deliveryReporting.recordDiagnostics({ kind: 'live-resend', outcome: 'late-resend' });
        }
        const next = await this.resendOrSpend(entry, nowMs);
        if (next !== undefined && !this.disposed) {
            this.scheduleEntry(next);
        }
    }

    /** Never rejects: a failed read or republication spends the attempt, and the next tick reads afresh. */
    private async resendOrSpend(
        entry: WsQueueBoxServerLiveResendEntry,
        nowMs: number
    ): Promise<WsQueueBoxServerLiveResendEntry | undefined> {
        try {
            return await this.resendOnce(entry, nowMs);
        }
        catch (error) {
            console.error(
                `WS live resend of ${entry.ref.msgId} from ${entry.ref.originPeerId} failed:`,
                toError(error)
            );
            this.dependencies.deliveryReporting.recordDiagnostics({ kind: 'live-resend', outcome: 'failed' });
            return computeWsQueueBoxServerLiveResendNextEntry(entry, nowMs);
        }
    }

    /**
     * Resolves to the entry to schedule again, or nothing when the tick dropped it. Only an `unconfirmed` entry reads its
     * receipt. A tick still reading at dispose republishes nothing.
     */
    private async resendOnce(
        entry: WsQueueBoxServerLiveResendEntry,
        nowMs: number
    ): Promise<WsQueueBoxServerLiveResendEntry | undefined> {
        const { readReceipt, readStoredSend, deliveryReporting } = this.dependencies;
        const view = entry.kind === 'unconfirmed' ? await readReceipt(entry.ref) : undefined;
        const tick = computeWsQueueBoxServerLiveResendTick(entry, view, nowMs);
        if (tick.kind === 'drop') {
            if (tick.reason === 'deadline') {
                deliveryReporting.recordDiagnostics({ kind: 'live-resend', outcome: 'dropped-at-deadline' });
            }
            return undefined;
        }
        const reference = { senderId: entry.ref.originPeerId, msgId: entry.ref.msgId };
        const stored = toResendableStoredSend(await readStoredSend(reference, nowMs), nowMs);
        if (stored === undefined || this.republish === undefined || this.disposed) {
            return undefined;
        }
        // The token asked for before the reads is still there: only this owner spends the limiter, one tick at a time.
        // The check holds that invariant; were it ever broken, the entry would keep its attempts and wait for a token.
        if (!this.rateLimiter.allowAt(nowMs)) {
            return entry;
        }
        const recipientPeerIds = tick.kind === 'resend' ? tick.recipientPeerIds : stored.source.groupRecipientPeerIds;
        const republication = await this.republish({
            ...stored,
            recipientPeerIds,
            senderPrincipalId: entry.senderPrincipalId,
            deadlineAtMs: entry.deadlineAtMs
        });
        const republicationEvent = toRepublicationEvent(republication);
        if (republicationEvent !== undefined) {
            deliveryReporting.recordDiagnostics(republicationEvent);
        }
        return resolveWsQueueBoxServerLiveResendNextEntry(tick, republication);
    }
}

/** A schedule refused for its own bounds or a thrown policy is reported; a send it holds or does not serve is not. */
function toNotScheduledEvent(
    scheduled: WsQueueBoxServerLiveResend.ScheduleResult
): WsDeliveryDiagnosticsEvent | undefined {
    switch (scheduled) {
        case 'full':
        case 'owner-full':
        case 'reference-too-long':
        case 'member-id-too-long':
        case 'failed':
            return { kind: 'live-resend', outcome: 'not-scheduled', reason: scheduled };
        case 'scheduled':
        case 'already-scheduled':
        case 'not-covered':
        case 'no-republication':
        case 'disposed':
            return undefined;
    }
}

/**
 * Only a copy published is a republication, counted with the recipients the router published it to. A notice whose
 * transport threw again is a failure; a resend refused at authorization or owed to nobody live wrote nobody a copy and
 * failed at nothing, so it is reported as neither.
 */
function toRepublicationEvent(
    republication: WsQueueBoxServerLiveResendRepublication
): WsDeliveryDiagnosticsEvent | undefined {
    switch (republication.outcome) {
        case 'published':
            return { kind: 'live-resend', outcome: 'republished', recipientCount: republication.recipientCount };
        case 'transport-failed':
            return { kind: 'live-resend', outcome: 'failed' };
        case 'refused':
        case 'owed-to-nobody':
            return undefined;
    }
}

/** A stored send that is gone, past its own deadline or not a WS client's is not sent again. */
function toResendableStoredSend(
    stored: Pick<ALInboundStoredPlanningRead, 'msg' | 'source'> | undefined,
    nowMs: number
): Pick<WsQueueBoxServerLiveResend.DueResend, 'message' | 'source'> | undefined {
    if (stored === undefined || stored.source.kind !== 'ws-client') {
        return undefined;
    }
    const storedDeadlineAtMs = resolveALMessageExpireAtMs(stored.msg);
    if (storedDeadlineAtMs !== undefined && storedDeadlineAtMs <= nowMs) {
        return undefined;
    }
    return { message: stored.msg, source: stored.source };
}

/**
 * The origin's length first makes the key injective without escaping, so a reference of 256 code units keys in at
 * most about 260, where the receipt's JSON token can escape a control character to six.
 */
function toScheduleKey(ref: ALReceiptRecordRef): string {
    return `${ref.originPeerId.length}:${ref.originPeerId}${ref.msgId}`;
}
