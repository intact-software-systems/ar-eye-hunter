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
import { ALInboundGapHoldEnd, NOTHING_RENEWED } from './al-inbound-gap-hold-end.ts';
import {
    computeALInboundSessionHeldGap,
    computeALInboundUntimedRanges,
    toALInboundUntimedRunRows
} from './compute-al-inbound-gap-hand-on.ts';
import {
    computeALGapRenewalDelayMs,
    computeALInboundStillMissingRanges,
    isALInboundGapRepairAsked,
    toALInboundGapRenewalEffectId,
    toALInboundWorkEntryDueAt
} from './compute-al-inbound-gap-renewal.ts';
import { readALInboundLiveGapTimers } from './read-al-inbound-live-gap-timers.ts';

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

/** A run's answer, and the timer and control rows it retains. */
interface ALInboundGapRenewalStep {
    readonly result: ALInboundGapRenewal.Result;
    readonly rows: readonly ALInboundDurableEffectWrite[];
}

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
            ? await this.readHandOn(effect, payload, NOTHING_RENEWED)
            : await this.readRenewal(effect, payload, position);
        for (const row of renewal.rows) {
            await this.dependencies.workPort.retainIfAbsent(row.entry);
        }
        return { outcome: renewal.result.outcome, wroteWork: renewal.rows.length > 0 || renewal.result.wroteWork };
    }

    /**
     * At a session, the hand-on of a timer whose range was filled or whose hold's end ran: each run of the gap the track
     * holds copies behind that no live timer covers gets a first timer, due as an arrival's first. Such a run is one no
     * arrival revealed: a sequence a held copy's record said was not this session's is missing again once that copy is
     * gone. While the timer itself runs again, its own range counts as covered. A covered run keeps its own timer alone,
     * so no gap is renewed twice.
     */
    private async readHandOn(
        effect: ALPersistedInboundEffect,
        payload: ALInboundGapRenewalEffect,
        result: ALInboundGapRenewal.Result
    ): Promise<ALInboundGapRenewalStep> {
        const { admissionStore, clock, orderingObserver, stretch, workQueue } = this.dependencies;
        if (orderingObserver === 'every-track') {
            return { result, rows: [] };
        }
        const nowMs = clock.nowMs();
        const position = await admissionStore.readOrderingSnapshot(payload.trackKey, nowMs);
        const held = position === undefined ? undefined : computeALInboundSessionHeldGap(position, orderingObserver);
        if (held === undefined) {
            return { result, rows: [] };
        }
        const timers = await readALInboundLiveGapTimers({
            workQueue,
            namespace: admissionStore.namespace,
            trackKey: payload.trackKey,
            nowMs,
            exceptEffectId: effect.effectId
        });
        const track = await admissionStore.readOrderingTrack({
            trackKey: payload.trackKey,
            message: payload.message,
            nowMs
        });
        const live = track.observations.ordering?.buffered ?? [];
        const timed = timers.map((timer) => timer.payload.range);
        const untimed = computeALInboundUntimedRanges(
            computeALInboundStillMissingRanges(held, position),
            result.outcome.status === 'completed' ? timed : [...timed, payload.range],
            live
        );
        if (untimed.length === 0) {
            return { result, rows: [] };
        }
        // Every lane handing on at once names the same row: the one the track's lowest timer would name.
        const named = [payload, ...timers.map((timer) => timer.payload)]
            .sort((left, right) => left.range.from - right.range.from)[0]!;
        const rows = toALInboundUntimedRunRows({
            namespace: admissionStore.namespace,
            payload: named,
            carrier: effect.carrier,
            untimed,
            buffered: live,
            orderingTrackTtlMs: track.orderingTrackTtlMs,
            stretch,
            nowMs
        });
        return { result, rows };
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
                return await this.readHandOn(effect, payload, ended);
            }
        }
        const toPeerId = this.resolveRenewalPeerId(payload, revealing);
        const asks = await this.readRepairAsked(payload, position, nowMs);
        const rows = await signALInboundReceiptEffects(
            this.computeRenewalWrites({ effect, payload, position, missingRanges, facts, toPeerId, asks }),
            {
                namespace: admissionStore.namespace,
                receiptProofs,
                signFailure: resolveALInboundSignFailurePolicy(revealing),
                diagnostics
            }
        );
        return { result: { outcome: { status: 'completed' }, wroteWork: false }, rows };
    }

    /**
     * Whether this run asks for its range: always at the WS server, which arms a timer only with a gap NACK. At a session
     * while a live copy held behind the range asks for repair (`isALInboundGapRepairAsked`), and, as on `main`, over the
     * track's start, before anything was delivered, while no live copy is held at all.
     */
    private async readRepairAsked(
        payload: ALInboundGapRenewalEffect,
        position: ALOrderingTrackSnapshot,
        nowMs: number
    ): Promise<boolean> {
        const { admissionStore, orderingObserver } = this.dependencies;
        if (orderingObserver === 'every-track') {
            return true;
        }
        const track = await admissionStore.readOrderingTrack({
            trackKey: payload.trackKey,
            message: payload.message,
            nowMs
        });
        const live = track.observations.ordering?.buffered ?? [];
        return isALInboundGapRepairAsked(payload.range, live) ||
            (live.length === 0 && position.lastContiguousSeq === 0 &&
                payload.range.from === position.lastContiguousSeq + 1);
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
