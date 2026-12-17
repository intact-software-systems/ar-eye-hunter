import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALOrderingObservation, ALOrderingTrackSnapshot, ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import type { ALWorkOutcome, ALWorkQueuePort } from '../../work/al-work-queue-port.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import type {
    ALInboundAdmissionStore,
    ALInboundGapRenewalEffect,
    ALInboundPlanner
} from '../al-inbound-admission-store.ts';
import { toALInboundMessageReference } from '../al-inbound-canonical-message.ts';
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
    computeALGapRenewalDelayMs,
    computeALInboundFoundMissingRanges,
    computeALInboundStillMissingRanges,
    toALInboundGapRenewalEffectId,
    toALInboundWorkEntryDueAt
} from './compute-al-inbound-gap-renewal.ts';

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

/** What one run of a timer writes, before the counted recipient's NACK is signed. */
interface ALInboundGapRenewalRun {
    readonly effect: ALPersistedInboundEffect;
    readonly payload: ALInboundGapRenewalEffect;
    readonly position: ALOrderingTrackSnapshot;
    /** The runs the NACK and repair request ask for; none, and the run only arms the next timer. */
    readonly askedRanges: readonly ALSeqRange[];
    readonly facts: ALInboundEffectFacts;
    /** The peer this run asks: the origin over a direct link, the recorded peer while still routed over, or upstream. */
    readonly toPeerId: string;
}

/** A run's answer, and the timer and control rows it retains. */
interface ALInboundGapRenewalStep {
    readonly result: ALInboundGapRenewal.Result;
    readonly rows: readonly ALInboundDurableEffectWrite[];
}

/**
 * Runs one `renew-gap` timer. While some of its range is still missing it asks again, under the timer's number, for
 * what is still missing of it (at a session only what a live held copy asks repair of), and arms the next number's
 * timer; once nothing is missing, or the track is gone, it ends and writes nothing. A last timer that ends a hold (any
 * at a browser session; at the WS server only a held start range's, on a track that delivered nothing) gives the range
 * up instead of asking, since the request before it went unanswered for its whole interval, and the session states what
 * it skipped (D1109); it reads the track by its key, not the copy the timer names, which is retained only for its own
 * lifetime. At a session an end that does not reach past its range runs again. Every row has a fixed id, so a run that a
 * lease recovery repeats finds what the first run wrote.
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
            ? { result: NOTHING_RENEWED, rows: [] }
            : await this.readRenewal(effect, payload, position);
        for (const row of renewal.rows) {
            await this.dependencies.workPort.retainIfAbsent(row.entry);
        }
        return { outcome: renewal.result.outcome, wroteWork: renewal.rows.length > 0 || renewal.result.wroteWork };
    }

    /** The timer's last renewal ending the hold, or the signed rows of its next request and timer. */
    private async readRenewal(
        effect: ALPersistedInboundEffect,
        payload: ALInboundGapRenewalEffect,
        position: ALOrderingTrackSnapshot
    ): Promise<ALInboundGapRenewalStep> {
        const { admissionStore, clock, effectPreparation, receiptProofs, diagnostics } = this.dependencies;
        const nowMs = clock.nowMs();
        const revealing = (await admissionStore.readDeliverySurface(payload.message, nowMs))?.msg;
        const facts = readALInboundEffectFacts(nowMs, effectPreparation, () => this.readRelayHops(revealing));
        const lastTimer =
            computeALGapRenewalDelayMs(payload.requestNumber + 1, this.dependencies.stretch) === undefined;
        if (lastTimer && payload.heldStart) {
            const ended = await this.holdEnd.endHold(effect, payload, facts);
            if (ended !== undefined) {
                return this.computeHeldEnd(effect, payload, ended, facts);
            }
        }
        const toPeerId = this.resolveRenewalPeerId(payload, revealing);
        const askedRanges = await this.readAskedRanges(payload, position, nowMs);
        const rows = await signALInboundReceiptEffects(
            this.computeRenewalWrites({ effect, payload, position, askedRanges, facts, toPeerId }),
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
     * An end that waits for a copy it may not deliver yet, when this timer would expire before its next run, hands the
     * wait to a timer of the same range and number that names that copy and lives past it, so the copy is passed once it
     * expired; this timer then completes, leaving one timer over the range. Otherwise the end's own answer.
     */
    private computeHeldEnd(
        effect: ALPersistedInboundEffect,
        payload: ALInboundGapRenewalEffect,
        ended: ALInboundGapHoldEnd.Ended,
        facts: ALInboundEffectFacts
    ): ALInboundGapRenewalStep {
        const { result, waitsFor } = ended;
        if (
            waitsFor === undefined || result.outcome.status !== 'not-ready' ||
            result.outcome.readyAtMs < effect.expireAtTimestamp
        ) {
            return { result, rows: [] };
        }
        const handed: ALInboundGapRenewalEffect = { ...payload, message: toALInboundMessageReference(waitsFor.msg) };
        const write = computeALInboundWorkEntry({
            namespace: this.dependencies.admissionStore.namespace,
            effectId: toALInboundGapRenewalEffectId(handed, waitsFor.untilMs),
            payload: handed,
            observedAtMs: facts.observedAtEpochMs,
            expireAtTimestamp: waitsFor.untilMs,
            carrier: effect.carrier,
            signsForRecipient: false
        });
        return {
            result: { outcome: { status: 'completed' }, wroteWork: true },
            rows: [toALInboundWorkEntryDueAt(write, result.outcome.readyAtMs)]
        };
    }

    /**
     * What this run asks for of its still missing range: all of it at the WS server, which arms a timer only with a gap
     * NACK. At a session what a live held copy that asks for repair found missing when it arrived, whichever copy armed
     * the timer: a copy without repair never causes a request, a later copy that asks for repair is asked for by the
     * timer already running, and a sequence no arrival found missing (one a record said was not this session's) is never
     * asked for. Over the track's start, before anything was delivered, while no live copy is held at all, what the
     * arrival that armed the timer found missing, as on `main` (D1109).
     */
    private async readAskedRanges(
        payload: ALInboundGapRenewalEffect,
        position: ALOrderingTrackSnapshot,
        nowMs: number
    ): Promise<readonly ALSeqRange[]> {
        const { admissionStore, orderingObserver } = this.dependencies;
        const missing = computeALInboundStillMissingRanges(payload.range, position);
        if (orderingObserver === 'every-track') {
            return missing;
        }
        const track = await admissionStore.readOrderingTrack({
            trackKey: payload.trackKey,
            message: payload.message,
            nowMs
        });
        const live = track.observations.ordering?.buffered ?? [];
        const found = live.length === 0 && position.lastContiguousSeq === 0 && payload.range.from === 1
            ? payload.foundMissing ?? []
            : live.flatMap((copy) =>
                copy.plan.effective.repair.algo === 'none' ? [] : copy.plan.orderingRuntime.missingRanges
            );
        return computeALInboundFoundMissingRanges(missing, found);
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
            ...(run.askedRanges.length === 0
                ? []
                : [this.computeControlWrite(run, 'nack', 0), this.computeControlWrite(run, 'repair', 1)]),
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
    const { payload, position, askedRanges, toPeerId } = run;
    const ordering: ALOrderingObservation = {
        status: 'gap',
        trackKey: payload.trackKey,
        expectedSeq: position.lastContiguousSeq + 1,
        lastContiguousSeq: position.lastContiguousSeq,
        missingRanges: askedRanges,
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
