import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALOrderingObservation, ALOrderingTrackSnapshot, ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import type { ALWorkOutcome, ALWorkQueuePort } from '../../work/al-work-queue-port.ts';
import { computeALInboundWaitedSeq } from '../admission/al-inbound-delivery-progress.ts';
import { recordALInboundOrderingPosition } from '../admission/record-al-inbound-ordering-position.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import type {
    ALInboundAdmissionStore,
    ALInboundCommitBundle,
    ALInboundGapRenewalEffect,
    ALInboundOrderingTrackRead,
    ALInboundPlanner
} from '../al-inbound-admission-store.ts';
import { toALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import { shouldRetryALInboundDelivery, type ALInboundEffectIntent } from '../al-inbound-effect-intent.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';
import { computeALInboundStoredPlanningObservations } from '../al-inbound-planner-snapshot.ts';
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
    recordALInboundOrderingSkips,
    toALInboundOrderingSkips
} from '../track-break/record-al-inbound-ordering-skips.ts';
import {
    computeALGapRenewalDelayMs,
    computeALInboundStillMissingRanges,
    toALInboundGapRenewalEffectId,
    toALInboundWorkEntryDueAt
} from './compute-al-inbound-gap-renewal.ts';
import { computeALInboundHeldTrackEntry, computeALInboundPassedTrack } from './compute-al-inbound-held-track-entry.ts';
import { computeALOrderingHeldEntry, type ALOrderingHeldEntry } from './compute-al-ordering-held-entry.ts';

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

/** The last timer's run that ends a hold: the track's position and the timer's still-missing ranges as it read them. */
interface ALInboundHoldEndRun {
    readonly effect: ALPersistedInboundEffect;
    readonly payload: ALInboundGapRenewalEffect;
    readonly position: ALOrderingTrackSnapshot;
    readonly missingRanges: readonly ALSeqRange[];
    readonly facts: ALInboundEffectFacts;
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
}

const NOTHING_RENEWED: ALInboundGapRenewal.Result = { outcome: { status: 'completed' }, wroteWork: false };
const HELD_ENTRY_RETRIED: ALInboundGapRenewal.Result = { outcome: { status: 'retry' }, wroteWork: false };
const HELD_END_COMMITTED: ALInboundGapRenewal.Result = { outcome: { status: 'completed' }, wroteWork: true };
const HELD_END_RETRIED_AFTER_COMMIT: ALInboundGapRenewal.Result = { outcome: { status: 'retry' }, wroteWork: true };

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

    constructor(dependencies: ALInboundGapRenewal.Dependencies) {
        this.dependencies = dependencies;
    }

    async renew(
        effect: ALPersistedInboundEffect,
        payload: ALInboundGapRenewalEffect
    ): Promise<ALInboundGapRenewal.Result> {
        const { admissionStore, clock, effectPreparation, workPort, receiptProofs, diagnostics } = this.dependencies;
        const nowMs = clock.nowMs();
        const position = await admissionStore.readOrderingSnapshot(payload.trackKey, nowMs);
        const missingRanges = computeALInboundStillMissingRanges(payload.range, position);
        if (position === undefined || missingRanges.length === 0 || effect.expireAtTimestamp <= nowMs) {
            return NOTHING_RENEWED;
        }
        const revealing = (await admissionStore.readDeliverySurface(payload.message, nowMs))?.msg;
        const facts = readALInboundEffectFacts(nowMs, effectPreparation, () => this.readRelayHops(revealing));
        const lastTimer =
            computeALGapRenewalDelayMs(payload.requestNumber + 1, this.dependencies.stretch) === undefined;
        if (lastTimer && payload.heldStart) {
            const ended = await this.endHold({ effect, payload, position, missingRanges, facts });
            if (ended !== undefined) {
                return ended;
            }
        }
        const toPeerId = this.resolveRenewalPeerId(payload, revealing);
        const rows = await signALInboundReceiptEffects(
            this.computeRenewalWrites({ effect, payload, position, missingRanges, facts, toPeerId }),
            {
                namespace: admissionStore.namespace,
                receiptProofs,
                signFailure: resolveALInboundSignFailurePolicy(revealing),
                diagnostics
            }
        );
        for (const row of rows) {
            await workPort.retainIfAbsent(row.entry);
        }
        return { outcome: { status: 'completed' }, wroteWork: rows.length > 0 };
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

    /**
     * Ends the bounded hold from the track alone, read by its key: with no live copy it reaches, the track passes the
     * buffered sequences; otherwise the end reads that copy's admission surface and enters there. A session's gap above
     * a lower one waits for that one to end first, and a passing end waits for the delivery at the position. A commit
     * refused as a conflict or for an expired copy runs the timer again, as does one that left more of the timer's range
     * missing above the new position. `undefined` when the track keeps today's behaviour, so the last request goes out
     * as before.
     */
    private async endHold(run: ALInboundHoldEndRun): Promise<ALInboundGapRenewal.Result | undefined> {
        const { payload, position, missingRanges, facts } = run;
        const session = this.dependencies.orderingObserver !== 'every-track';
        if (session && missingRanges[0]!.from > position.lastContiguousSeq + 1) {
            return HELD_ENTRY_RETRIED;
        }
        const track = await this.dependencies.admissionStore.readOrderingTrack({
            trackKey: payload.trackKey,
            message: payload.message,
            nowMs: facts.observedAtEpochMs
        });
        const entry = this.computeHeldEntry(payload, track);
        if (entry === undefined) {
            return undefined;
        }
        if (entry.kind === 'entered') {
            const entered = await this.enterHeldTrack(payload, entry.msg, facts);
            return entered === HELD_END_COMMITTED ? this.recordHoldEnd(run, entry, track) : entered;
        }
        const completedThrough = track.observations.deliveryProgress?.value?.completedThrough ?? 0;
        if (completedThrough < entry.previousPosition) {
            return HELD_ENTRY_RETRIED;
        }
        const passed = await this.commitHoldEnd(computeALInboundPassedTrack(track, entry));
        return passed === HELD_END_COMMITTED ? this.recordHoldEnd(run, entry, track) : passed;
    }

    /**
     * States, at a session, the sequences a committed end passed: the timer's missing ones it gave up, and each held copy
     * that expired. A copy a newer message of its key replaced was stated by the admission that deleted it: a stored
     * copy waits past it. The timer runs again while its range is still missing above the new position.
     */
    private recordHoldEnd(
        run: ALInboundHoldEndRun,
        entry: ALOrderingHeldEntry,
        track: ALInboundOrderingTrackRead
    ): ALInboundGapRenewal.Result {
        const nextPosition = entry.nextSnapshot.lastContiguousSeq;
        if (this.dependencies.orderingObserver !== 'every-track') {
            const live = track.observations.ordering?.buffered ?? [];
            const expiredSeqs = entry.passedSeqs.filter((seq) =>
                !live.some((copy) =>
                    computeALInboundWaitedSeq(copy.plan.orderingRuntime, copy.seq) < seq && seq < copy.seq
                )
            );
            const gaveUpSeqs = run.missingRanges.flatMap(({ from, to }) =>
                Array.from({ length: Math.min(to, nextPosition) - from + 1 }, (_, offset) => from + offset)
            );
            recordALInboundOrderingSkips(this.dependencies.diagnostics, {
                workerId: this.dependencies.effectWorkerId,
                carrier: run.effect.carrier,
                skips: [
                    ...toALInboundOrderingSkips(entry.trackKey, gaveUpSeqs, 'gave-up'),
                    ...toALInboundOrderingSkips(entry.trackKey, expiredSeqs, 'held-message-expired')
                ]
            });
        }
        const stillMissing = run.missingRanges.some((range) => range.to > nextPosition);
        return stillMissing ? HELD_END_RETRIED_AFTER_COMMIT : HELD_END_COMMITTED;
    }

    /**
     * Reads the lowest live copy, planned as it was admitted, with the track's live copies, and enters there, stating
     * that copy's `ordering-position` after the commit as an entered admission states its own. The copy is one this
     * session admitted and holds for its local delivery, so the hop it arrived over is not judged again.
     */
    private async enterHeldTrack(
        payload: ALInboundGapRenewalEffect,
        lowest: ALMessage,
        facts: ALInboundEffectFacts
    ): Promise<ALInboundGapRenewal.Result | undefined> {
        const { admissionStore, effectPreparation, orderingObserver, planIncomingMessage } = this.dependencies;
        const nowMs = facts.observedAtEpochMs;
        const surface = await admissionStore.readDeliverySurface(toALInboundMessageReference(lowest), nowMs);
        if (surface === undefined) {
            return HELD_ENTRY_RETRIED;
        }
        // A carrier that signs its copies reads the proof verdict of the very object it plans; every plan below is of it.
        await this.dependencies.verifyPublicationProof?.(surface.msg);
        const read = await admissionStore.readIncomingMessage({
            msg: surface.msg,
            source: surface.source,
            nowMs,
            prePlan: planIncomingMessage(
                surface.msg,
                surface.source,
                computeALInboundStoredPlanningObservations(surface, 'admitted')
            ),
            selfPeerId: effectPreparation.selfPeerId,
            orderingObserver
        });
        const entry = this.computeHeldEntry(payload, read);
        // The commit is guarded by this copy's read: a lower copy buffered since the track's read waits for the next run.
        if (entry?.kind !== 'entered' || entry.msg.id.msgId !== surface.msg.id.msgId) {
            return entry === undefined ? undefined : HELD_ENTRY_RETRIED;
        }
        const plan = planIncomingMessage(surface.msg, read.source, {
            nowMs,
            copy: 'admitted',
            orderingObservation: entry.observation
        });
        // As an admission writes no position for a dropped plan, a copy the end may not deliver commits nothing.
        const dropped = [read.prePlan, plan].find((candidate) => candidate.dropReason !== undefined);
        if (dropped !== undefined) {
            return shouldRetryALInboundDelivery(dropped) ? HELD_ENTRY_RETRIED : undefined;
        }
        const held = computeALInboundHeldTrackEntry({ read, entry, plan, facts });
        const ended = await this.commitHoldEnd(held.bundle);
        // Above a position the end enters nothing new: the copy follows the one there, and the skip is stated instead.
        if (ended === HELD_END_COMMITTED && entry.previousPosition === 0) {
            recordALInboundOrderingPosition(this.dependencies.diagnostics, {
                workerId: this.dependencies.effectWorkerId,
                ...held.entered
            });
        }
        return ended;
    }

    /** The one held-entry rule, over the track as a read found it. */
    private computeHeldEntry(
        payload: ALInboundGapRenewalEffect,
        read: ALInboundOrderingTrackRead
    ): ALOrderingHeldEntry | undefined {
        const ordering = read.observations.ordering;
        return computeALOrderingHeldEntry({
            trackKey: payload.trackKey,
            heldStart: payload.heldStart,
            selfPeerId: this.dependencies.effectPreparation.selfPeerId,
            observer: this.dependencies.orderingObserver,
            snapshot: ordering?.snapshot,
            live: ordering?.buffered ?? [],
            nowMs: read.nowMs,
            trackTtlMs: read.orderingTrackTtlMs
        });
    }

    /** A copy that expired between the read and the commit is no longer live when the timer runs again. */
    private async commitHoldEnd(bundle: ALInboundCommitBundle): Promise<ALInboundGapRenewal.Result> {
        const status = await this.dependencies.admissionStore.commitBundle(bundle);
        return status === 'committed' ? HELD_END_COMMITTED : HELD_ENTRY_RETRIED;
    }

    /** The NACK and the repair request, built as an admission builds its own, and the next number's timer. */
    private computeRenewalWrites(run: ALInboundGapRenewalRun): readonly ALInboundDurableEffectWrite[] {
        const { payload, facts } = run;
        const nextDelayMs = computeALGapRenewalDelayMs(payload.requestNumber + 1, this.dependencies.stretch);
        const successor: ALInboundGapRenewalEffect = { ...payload, requestNumber: payload.requestNumber + 1 };
        return [
            this.computeControlWrite(run, 'nack', 0),
            this.computeControlWrite(run, 'repair', 1),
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
