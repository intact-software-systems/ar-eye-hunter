import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALOrderingObservation, ALOrderingTrackSnapshot, ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import type { QueueBoxResourceEntryRepository } from '../../../queuebox/queue-box-types.ts';
import type { ALWorkOutcome, ALWorkQueuePort } from '../../work/al-work-queue-port.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import type {
    ALInboundAdmissionStore,
    ALInboundGapRenewalEffect,
    ALInboundPlanner
} from '../al-inbound-admission-store.ts';
import type { ALInboundEffectIntent } from '../al-inbound-effect-intent.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';
import type { ALInboundRuntimeDiagnosticsSink } from '../al-inbound-runtime-diagnostics.ts';
import {
    computeALInboundWorkEntry,
    toALInboundEffectId,
    type ALInboundDurableEffectWrite,
    type ALPersistedInboundEffect
} from '../al-inbound-work-entry.ts';
import {
    prepareALInboundDurableEffect,
    readALInboundEffectFacts,
    type ALInboundEffectFacts,
    type ALInboundEffectPreparationDependencies
} from '../prepare-al-inbound-commit-bundle.ts';
import { resolveALInboundSignFailurePolicy } from '../receipt-proof/is-al-inbound-recipient-receipt.ts';
import {
    signALInboundReceiptEffects,
    type ALInboundReceiptProofs
} from '../receipt-proof/sign-al-inbound-receipt-controls.ts';
import {
    ALInboundGapHoldEnd,
    HELD_END_COMMITTED,
    NOTHING_RENEWED
} from './al-inbound-gap-hold-end.ts';
import {
    computeALInboundSessionHeldGap,
    computeALInboundUntimedRanges,
    resolveALInboundDueLastGapTimer,
    toALInboundUntimedRunRows
} from './compute-al-inbound-gap-hand-on.ts';
import {
    computeALGapRenewalDelayMs,
    computeALInboundStillMissingRanges,
    isALInboundGapRepairAsked,
    toALInboundGapRenewalEffectId,
    toALInboundWorkEntryDueAt
} from './compute-al-inbound-gap-renewal.ts';
import { readALInboundLiveGapTimers, type ALInboundLiveGapTimer } from './read-al-inbound-live-gap-timers.ts';

export namespace ALInboundGapRenewal {
    export interface Dependencies {
        readonly admissionStore: Pick<
            ALInboundAdmissionStore,
            | 'namespace'
            | 'readOrderingSnapshot'
            | 'readOrderingTrack'
            | 'readDeliverySurface'
            | 'readIncomingMessage'
            | 'commitBundle'
        >;
        /** Which tracks the runtime observes, as its admissions read them. */
        readonly orderingObserver: ALOrderingObserver;
        /** Plans a bounded hold's lowest copy as the copy it enters at, as the runtime plans every admission. */
        readonly planIncomingMessage: ALInboundPlanner;
        /** Awaited on the copy before it is planned, as the runtime verifies every message object it plans; absent as there. */
        readonly verifyPublicationProof?: ALInboundMessageRuntime.Dependencies['verifyPublicationProof'];
        readonly workPort: Pick<ALWorkQueuePort, 'retainIfAbsent'>;
        /** Read at a session for the track's other live timers, on every carrier's lane of the namespace. */
        readonly workQueue: Pick<QueueBoxResourceEntryRepository, 'readWorkPage'>;
        readonly clock: ALInboundMessageRuntime.Clock;
        readonly effectPreparation: ALInboundEffectPreparationDependencies;
        /** The factor this lane stretches every renewal interval by, drawn once when the lane was built. */
        readonly stretch: number;
        readonly receiptProofs: ALInboundReceiptProofs;
        readonly diagnostics: ALInboundRuntimeDiagnosticsSink | undefined;
        readonly readUpstreamPeerId: ALInboundMessageRuntime.Dependencies['readUpstreamPeerId'];
        readonly readGapNackRelayHops: ALInboundMessageRuntime.Dependencies['readGapNackRelayHops'];
        readonly isRoutedPeerReady: ALInboundMessageRuntime.Dependencies['isRoutedPeerReady'];
        /** The lane's worker id, named on the position event a hold's end states. */
        readonly effectWorkerId: string;
    }

    export interface Result {
        readonly outcome: ALWorkOutcome;
        /** Rows were retained behind the page the claiming batch read, or found there from a run a lease recovery repeats. */
        readonly wroteWork: boolean;
    }
}

/** What one run of a timer writes, before the counted recipient's NACK is signed. */
interface ALInboundGapRenewalRun {
    readonly effect: ALPersistedInboundEffect;
    readonly payload: ALInboundGapRenewalEffect;
    readonly position: ALOrderingTrackSnapshot;
    readonly missingRanges: readonly ALSeqRange[];
    readonly facts: ALInboundEffectFacts;
    /** The peer this run asks: the origin over a direct link, the recorded peer while still routed over, or upstream. */
    readonly toPeerId: string;
    /** Whether the run sends its NACK and repair request, or only arms the next timer. */
    readonly asks: boolean;
}

/** A run's end, or the timer rows it retains; `heldEnded` when it also committed a hold's end first. */
type ALInboundGapRenewalStep =
    | { readonly kind: 'ended'; readonly result: ALInboundGapRenewal.Result; }
    | { readonly kind: 'renewed'; readonly rows: readonly ALInboundDurableEffectWrite[]; readonly heldEnded: boolean; };

/**
 * Runs one `renew-gap` timer. While some of its range is still missing it asks again, under the timer's number, for
 * exactly that, and arms the next number's timer; once nothing is missing, or the track is gone, it ends and writes
 * nothing. A last timer that ends a hold (any at a browser session; at the WS server only a held start range's, on a
 * track that delivered nothing) gives the range up instead of asking, since the request before it went unanswered for
 * its whole interval, and the session states what it skipped (D1109); it reads the track by its key, not the copy the
 * timer names, which is retained only for its own lifetime. An end that does not commit, or that leaves its range
 * missing above the position it reached, runs again. Every row has a fixed id, so a run that a lease recovery repeats
 * finds what the first run wrote.
 */
export class ALInboundGapRenewal {
    private readonly dependencies: ALInboundGapRenewal.Dependencies;
    private readonly holdEnd: ALInboundGapHoldEnd;

    constructor(dependencies: ALInboundGapRenewal.Dependencies) {
        this.dependencies = dependencies;
        this.holdEnd = new ALInboundGapHoldEnd(dependencies);
    }

    async renew(
        effect: ALPersistedInboundEffect,
        payload: ALInboundGapRenewalEffect
    ): Promise<ALInboundGapRenewal.Result> {
        const nowMs = this.dependencies.clock.nowMs();
        const position = await this.dependencies.admissionStore.readOrderingSnapshot(payload.trackKey, nowMs);
        if (position === undefined || effect.expireAtTimestamp <= nowMs) {
            return NOTHING_RENEWED;
        }
        const renewal = computeALInboundStillMissingRanges(payload.range, position).length === 0
            ? await this.handOver(effect, payload, position)
            : await this.readRenewal(effect, payload, position);
        if (renewal.kind === 'ended') {
            return renewal.result;
        }
        for (const row of renewal.rows) {
            await this.dependencies.workPort.retainIfAbsent(row.entry);
        }
        return { outcome: { status: 'completed' }, wroteWork: renewal.rows.length > 0 || renewal.heldEnded };
    }

    /**
     * Once the timer's range is filled, at a session, the gap the track holds copies behind is handed on. While its
     * lowest run's own last timer is due, this run ends that hold for it, so stacked gaps end together rather than one
     * wait apart. Then each run no other live timer covers gets a first timer, due as an arrival's first: a sequence a
     * held copy's record said was not this session's, or a held copy that filled a timer's range, is missing again once
     * that copy is gone, and no arrival revealed it. A covered run keeps its own timer alone, so no gap is renewed
     * twice or ended before its own time.
     */
    private async handOver(
        effect: ALPersistedInboundEffect,
        payload: ALInboundGapRenewalEffect,
        filled: ALOrderingTrackSnapshot
    ): Promise<ALInboundGapRenewalStep> {
        const { admissionStore, clock, orderingObserver, workQueue } = this.dependencies;
        let position: ALOrderingTrackSnapshot | undefined = filled;
        let ended = false;
        while (position !== undefined) {
            const held = computeALInboundSessionHeldGap(position, orderingObserver);
            if (held === undefined) {
                break;
            }
            const nowMs = clock.nowMs();
            const missing = computeALInboundStillMissingRanges(held, position);
            const timers = await readALInboundLiveGapTimers({
                workQueue,
                namespace: admissionStore.namespace,
                trackKey: payload.trackKey,
                nowMs,
                exceptEffectId: effect.effectId
            });
            const due = resolveALInboundDueLastGapTimer(timers, missing[0]!, this.dependencies.stretch);
            if (due === undefined) {
                const rows = await this.readUntimedRunRows(effect, payload, missing, timers, nowMs);
                return { kind: 'renewed', rows, heldEnded: ended };
            }
            const result = await this.holdEnd.endHold(
                due.effect,
                due.payload,
                await this.readFacts(due.payload, nowMs)
            );
            if (result?.wroteWork !== true) {
                break;
            }
            ended = true;
            position = await admissionStore.readOrderingSnapshot(payload.trackKey, clock.nowMs());
        }
        return { kind: 'ended', result: ended ? HELD_END_COMMITTED : NOTHING_RENEWED };
    }

    /** A first timer over each of `missing`'s runs no live timer covers, named for the lowest live copy behind it. */
    private async readUntimedRunRows(
        effect: ALPersistedInboundEffect,
        payload: ALInboundGapRenewalEffect,
        missing: readonly ALSeqRange[],
        timers: readonly ALInboundLiveGapTimer[],
        nowMs: number
    ): Promise<readonly ALInboundDurableEffectWrite[]> {
        const { admissionStore, stretch } = this.dependencies;
        const untimed = computeALInboundUntimedRanges(missing, timers.map((timer) => timer.payload.range));
        if (untimed.length === 0) {
            return [];
        }
        const track = await admissionStore.readOrderingTrack({
            trackKey: payload.trackKey,
            message: payload.message,
            nowMs
        });
        return toALInboundUntimedRunRows({
            namespace: admissionStore.namespace,
            payload,
            carrier: effect.carrier,
            untimed,
            buffered: track.observations.ordering?.buffered ?? [],
            orderingTrackTtlMs: track.orderingTrackTtlMs,
            stretch,
            nowMs
        });
    }

    private async readFacts(payload: ALInboundGapRenewalEffect, nowMs: number): Promise<ALInboundEffectFacts> {
        const revealing = (await this.dependencies.admissionStore.readDeliverySurface(payload.message, nowMs))?.msg;
        return readALInboundEffectFacts(
            nowMs,
            this.dependencies.effectPreparation,
            () => this.readRelayHops(revealing)
        );
    }

    /** The timer's last renewal ending the hold, or the signed rows of its next request and timer. */
    private async readRenewal(
        effect: ALPersistedInboundEffect,
        payload: ALInboundGapRenewalEffect,
        position: ALOrderingTrackSnapshot
    ): Promise<ALInboundGapRenewalStep> {
        const { admissionStore, clock, effectPreparation, receiptProofs, diagnostics } = this.dependencies;
        const nowMs = clock.nowMs();
        const missingRanges = computeALInboundStillMissingRanges(payload.range, position);
        const revealing = (await admissionStore.readDeliverySurface(payload.message, nowMs))?.msg;
        const facts = readALInboundEffectFacts(nowMs, effectPreparation, () => this.readRelayHops(revealing));
        const lastTimer =
            computeALGapRenewalDelayMs(payload.requestNumber + 1, this.dependencies.stretch) === undefined;
        if (lastTimer && payload.heldStart) {
            const ended = await this.holdEnd.endHold(effect, payload, facts);
            if (ended !== undefined) {
                return { kind: 'ended', result: ended };
            }
        }
        const toPeerId = this.resolveRenewalPeerId(payload, revealing);
        const asks = await this.readRepairAsked(payload, nowMs);
        const rows = await signALInboundReceiptEffects(
            this.computeRenewalWrites({ effect, payload, position, missingRanges, facts, toPeerId, asks }),
            {
                namespace: admissionStore.namespace,
                receiptProofs,
                signFailure: resolveALInboundSignFailurePolicy(revealing),
                diagnostics
            }
        );
        return { kind: 'renewed', rows, heldEnded: false };
    }

    /**
     * Whether this run asks for its range: always at the WS server, which arms a timer only with a gap NACK; at a session
     * only while a live copy held behind the range asks for repair (`isALInboundGapRepairAsked`).
     */
    private async readRepairAsked(payload: ALInboundGapRenewalEffect, nowMs: number): Promise<boolean> {
        if (this.dependencies.orderingObserver === 'every-track') {
            return true;
        }
        const track = await this.dependencies.admissionStore.readOrderingTrack({
            trackKey: payload.trackKey,
            message: payload.message,
            nowMs
        });
        return isALInboundGapRepairAsked(payload.range, track.observations.ordering?.buffered ?? []);
    }

    /**
     * The origin itself once the accepted layout links this peer to it, since a direct link is always served; else the
     * recorded peer while this lane still routes over it, so a reshape's overlap asks the relay that still forwards;
     * once it is gone the track's upstream peer, and with none resolvable the recorded peer again.
     */
    private resolveRenewalPeerId(payload: ALInboundGapRenewalEffect, revealing: ALMessage | undefined): string {
        const { isRoutedPeerReady, readUpstreamPeerId } = this.dependencies;
        if (revealing === undefined) {
            return payload.toPeerId;
        }
        const upstreamPeerId = readUpstreamPeerId(revealing);
        if (upstreamPeerId !== revealing.id.senderId && isRoutedPeerReady(revealing, payload.toPeerId)) {
            return payload.toPeerId;
        }
        return upstreamPeerId ?? payload.toPeerId;
    }

    /** Read again at every renewal, since the room's sessions change; with the revealing message gone, the wire limit. */
    private readRelayHops(revealing: ALMessage | undefined): number {
        return revealing === undefined
            ? AL_GAP_NACK_RELAY_HOP_LIMIT
            : this.dependencies.readGapNackRelayHops(revealing, []);
    }

    /** The NACK and the repair request when the run asks, built as an admission builds its own, and the next timer. */
    private computeRenewalWrites(run: ALInboundGapRenewalRun): readonly ALInboundDurableEffectWrite[] {
        const { payload, facts } = run;
        const nextDelayMs = computeALGapRenewalDelayMs(payload.requestNumber + 1, this.dependencies.stretch);
        const successor: ALInboundGapRenewalEffect = { ...payload, requestNumber: payload.requestNumber + 1 };
        return [
            ...(run.asks ? [this.computeControlWrite(run, 'nack', 0), this.computeControlWrite(run, 'repair', 1)] : []),
            ...(nextDelayMs === undefined ? [] : [
                toALInboundWorkEntryDueAt(
                    this.computeWrite(run, toALInboundGapRenewalEffectId(successor), successor, false),
                    facts.observedAtEpochMs + nextDelayMs
                )
            ])
        ];
    }

    private computeControlWrite(
        run: ALInboundGapRenewalRun,
        type: 'nack' | 'repair',
        index: number
    ): ALInboundDurableEffectWrite {
        const { effect, payload, facts, toPeerId } = run;
        const { message, range, requestNumber } = payload;
        const control = prepareALInboundDurableEffect({
            payload: toRenewalIntent(run, type),
            facts,
            traceId: payload.traceId,
            originPeerId: message.senderId,
            index,
            carrier: effect.carrier
        });
        const effectId = toALInboundEffectId([
            type,
            message.senderId,
            message.msgId,
            toPeerId,
            'renewal',
            range.from,
            range.to,
            requestNumber
        ]);
        return this.computeWrite(run, effectId, control, type === 'nack' && payload.signsForRecipient);
    }

    private computeWrite(
        run: ALInboundGapRenewalRun,
        effectId: string,
        payload: ALInboundDurableEffectWrite['payload'],
        signsForRecipient: boolean
    ): ALInboundDurableEffectWrite {
        return computeALInboundWorkEntry({
            namespace: this.dependencies.admissionStore.namespace,
            effectId,
            payload,
            observedAtMs: run.facts.observedAtEpochMs,
            expireAtTimestamp: run.effect.expireAtTimestamp,
            carrier: run.effect.carrier,
            signsForRecipient
        });
    }
}

/** A renewal names the arrival the timer records, the track's next expected sequence and only what is missing. */
function toRenewalIntent(run: ALInboundGapRenewalRun, type: 'nack' | 'repair'): ALInboundEffectIntent['payload'] {
    const { payload, position, missingRanges, toPeerId } = run;
    const ordering: ALOrderingObservation = {
        status: 'gap',
        trackKey: payload.trackKey,
        expectedSeq: position.lastContiguousSeq + 1,
        lastContiguousSeq: position.lastContiguousSeq,
        missingRanges,
        releasableSeqs: []
    };
    const request = {
        toPeerId,
        msgId: payload.message.msgId,
        ordering,
        gapRequestNumber: payload.requestNumber
    };
    return type === 'nack'
        ? { kind: 'send-nack', reason: 'gap', ...request }
        : { kind: 'send-repair', reason: 'missing-seq', ...request };
}
