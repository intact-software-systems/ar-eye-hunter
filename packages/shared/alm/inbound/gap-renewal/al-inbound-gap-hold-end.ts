import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER } from '../../../al-contracts/al-message-resource-limits.ts';
import { recordALInboundOrderingPosition } from '../admission/record-al-inbound-ordering-position.ts';
import type {
    ALInboundCommitBundle,
    ALInboundGapRenewalEffect,
    ALInboundOrderingTrackRead
} from '../al-inbound-admission-store.ts';
import { toALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import { shouldRetryALInboundDelivery } from '../al-inbound-effect-intent.ts';
import { computeALInboundStoredPlanningObservations } from '../al-inbound-planner-snapshot.ts';
import type { ALPersistedInboundEffect } from '../al-inbound-work-entry.ts';
import type { ALInboundEffectFacts } from '../prepare-al-inbound-commit-bundle.ts';
import {
    recordALInboundOrderingSkips,
    toALInboundOrderingSkips
} from '../track-break/record-al-inbound-ordering-skips.ts';
import type { ALInboundGapRenewal } from './al-inbound-gap-renewal.ts';
import { isALInboundGapTimerPastLast, isALInboundSeqSteppedOver } from './compute-al-inbound-gap-hand-on.ts';
import { computeALGapRenewalDelayMs, computeALInboundStillMissingRanges } from './compute-al-inbound-gap-renewal.ts';
import {
    computeALInboundHeldTrackEntry,
    computeALInboundPassedTrack,
    computeALInboundPassingStart
} from './compute-al-inbound-held-track-entry.ts';
import { computeALOrderingHeldEntry, type ALOrderingHeldEntry } from './compute-al-ordering-held-entry.ts';
import { readALInboundLiveGapTimers } from './read-al-inbound-live-gap-timers.ts';

export const NOTHING_RENEWED: ALInboundGapRenewal.Result = { outcome: { status: 'completed' }, wroteWork: false };
const HELD_ENTRY_RETRIED: ALInboundGapRenewal.Result = { outcome: { status: 'retry' }, wroteWork: false };
export const HELD_END_COMMITTED: ALInboundGapRenewal.Result = { outcome: { status: 'completed' }, wroteWork: true };

/** One end at the position: committed, waiting for the delivery there, or refused and run again. */
type ALInboundHeldEndStep =
    | Readonly<{ kind: 'committed'; entry: ALOrderingHeldEntry; }>
    | Readonly<{ kind: 'waits'; }>
    | Readonly<{ kind: 'refused'; }>;
const WAITS: ALInboundHeldEndStep = { kind: 'waits' };
const REFUSED: ALInboundHeldEndStep = { kind: 'refused' };

export namespace ALInboundGapHoldEnd {
    export type Dependencies = Pick<
        ALInboundGapRenewal.Dependencies,
        | 'admissionStore'
        | 'orderingObserver'
        | 'planIncomingMessage'
        | 'verifyPublicationProof'
        | 'effectPreparation'
        | 'stretch'
        | 'diagnostics'
        | 'effectWorkerId'
        | 'workQueue'
    >;
}

/** The bounded hold's end a gap timer's last run commits, at a session at any position (D1109). */
export class ALInboundGapHoldEnd {
    private readonly dependencies: ALInboundGapHoldEnd.Dependencies;

    constructor(dependencies: ALInboundGapHoldEnd.Dependencies) {
        this.dependencies = dependencies;
    }

    /**
     * Ends the bounded hold from the track alone, read by its key: with no live copy it reaches, the track passes the
     * buffered sequences; otherwise the end reads that copy's admission surface and enters there. The timer's range is
     * read again with the track, so a sequence that arrived since the timer's first read is not given up, and a range
     * filled meanwhile ends nothing. At a session one run ends every gap from the position through its own range, one
     * after the other (D1109); it waits, without spending an attempt, while a gap below its range has no timer or one
     * that has not reached its own last run, and while a passing end waits for the delivery at the position. A refused
     * commit runs the timer again, spending an attempt only when nothing committed before it. `undefined` at the WS
     * server when the track keeps the behaviour before D1109, so the last request goes out as before.
     */
    async endHold(
        effect: ALPersistedInboundEffect,
        payload: ALInboundGapRenewalEffect,
        facts: ALInboundEffectFacts
    ): Promise<ALInboundGapRenewal.Result | undefined> {
        const session = this.dependencies.orderingObserver !== 'every-track';
        let committed = false;
        for (;;) {
            const track = await this.dependencies.admissionStore.readOrderingTrack({
                trackKey: payload.trackKey,
                message: payload.message,
                nowMs: facts.observedAtEpochMs
            });
            const position = track.observations.ordering?.snapshot;
            if (position === undefined || computeALInboundStillMissingRanges(payload.range, position).length === 0) {
                return committed ? HELD_END_COMMITTED : NOTHING_RENEWED;
            }
            const entry = this.computeHeldEntry(payload, track);
            if (entry === undefined) {
                return committed ? this.waitForHoldEnd(facts, committed) : undefined;
            }
            if (session && await this.isEndWaited(effect, payload, entry, track)) {
                return this.waitForHoldEnd(facts, committed);
            }
            const step = await this.endAtPosition(payload, track, entry, facts);
            if (step === undefined) {
                return committed ? this.waitForHoldEnd(facts, committed) : undefined;
            }
            if (step.kind !== 'committed') {
                return (session && step.kind === 'waits') || committed
                    ? this.waitForHoldEnd(facts, committed)
                    : HELD_ENTRY_RETRIED;
            }
            committed = true;
            if (!session) {
                return HELD_END_COMMITTED;
            }
            this.recordHoldEnd(effect, step.entry);
        }
    }

    /**
     * Whether a session's end waits before giving up a sequence outside its own range: one that is not another page's
     * (a live copy's record steps over it) is given up here only once every timer over it has run its own last request,
     * so no gap is given up before 7 s after it opened. A sequence no timer covers, one a record said was another page's
     * and missing again once that copy expired, gets its first timer from the run's hand-on
     * (`ALInboundGapRenewal.renew`) and is waited for too.
     */
    private async isEndWaited(
        effect: ALPersistedInboundEffect,
        payload: ALInboundGapRenewalEffect,
        entry: ALOrderingHeldEntry,
        track: ALInboundOrderingTrackRead
    ): Promise<boolean> {
        const live = track.observations.ordering?.buffered ?? [];
        const others = entry.gaveUpSeqs.filter((seq) =>
            (seq < payload.range.from || seq > payload.range.to) && !isALInboundSeqSteppedOver(seq, live)
        );
        if (others.length === 0) {
            return false;
        }
        const timers = await readALInboundLiveGapTimers({
            workQueue: this.dependencies.workQueue,
            namespace: this.dependencies.admissionStore.namespace,
            trackKey: payload.trackKey,
            nowMs: track.nowMs,
            exceptEffectId: effect.effectId
        });
        return others.some((seq) => {
            const covering = timers.filter((timer) => timer.payload.range.from <= seq && timer.payload.range.to >= seq);
            return covering.length === 0 ||
                covering.some((timer) => !isALInboundGapTimerPastLast(timer, this.dependencies.stretch));
        });
    }

    /** One end of the gap at the position, entered at the lowest live copy or passed; `undefined` as `endHold`'s. */
    private async endAtPosition(
        payload: ALInboundGapRenewalEffect,
        track: ALInboundOrderingTrackRead,
        entry: ALOrderingHeldEntry,
        facts: ALInboundEffectFacts
    ): Promise<ALInboundHeldEndStep | undefined> {
        if (entry.kind === 'entered') {
            return await this.enterHeldTrack(payload, entry.msg, facts);
        }
        const start = computeALInboundPassingStart(track, entry, this.dependencies.orderingObserver);
        if (start === undefined) {
            return WAITS;
        }
        const passing = {
            ...entry,
            previousPosition: start.previousPosition,
            passedSeqs: [...start.steppedOverSeqs, ...entry.passedSeqs]
        };
        return await this.commitHoldEnd(computeALInboundPassedTrack(track, passing))
            ? { kind: 'committed', entry: passing }
            : REFUSED;
    }

    /**
     * A session's end that waits, for a gap below or for the delivery at the position (which waits for a listener), runs
     * again a first renewal interval later without spending an attempt, so the wait lasts while the timer lives, the
     * track's lifetime from the reveal.
     */
    private waitForHoldEnd(facts: ALInboundEffectFacts, wroteWork: boolean): ALInboundGapRenewal.Result {
        const delayMs = computeALGapRenewalDelayMs(AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER, this.dependencies.stretch)!;
        return { outcome: { status: 'not-ready', readyAtMs: facts.observedAtEpochMs + delayMs }, wroteWork };
    }

    /**
     * States, at a session, the sequences a committed end passed (D1109), as its own read derived them: those it gave
     * up, and each held copy that expired. A copy a newer message of its key replaced was stated by the admission that
     * deleted it.
     */
    private recordHoldEnd(effect: ALPersistedInboundEffect, entry: ALOrderingHeldEntry): void {
        recordALInboundOrderingSkips(this.dependencies.diagnostics, {
            workerId: this.dependencies.effectWorkerId,
            carrier: effect.carrier,
            skips: [
                ...toALInboundOrderingSkips(entry.trackKey, entry.gaveUpSeqs, 'gave-up'),
                ...toALInboundOrderingSkips(entry.trackKey, entry.passedSeqs, 'held-message-expired')
            ]
        });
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
    ): Promise<ALInboundHeldEndStep | undefined> {
        const { admissionStore, effectPreparation, orderingObserver, planIncomingMessage } = this.dependencies;
        const nowMs = facts.observedAtEpochMs;
        const surface = await admissionStore.readDeliverySurface(toALInboundMessageReference(lowest), nowMs);
        if (surface === undefined) {
            return REFUSED;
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
            return entry === undefined ? undefined : REFUSED;
        }
        const plan = planIncomingMessage(surface.msg, read.source, {
            nowMs,
            copy: 'admitted',
            orderingObservation: entry.observation
        });
        // As an admission writes no position for a dropped plan, a copy the end may not deliver commits nothing.
        const dropped = [read.prePlan, plan].find((candidate) => candidate.dropReason !== undefined);
        if (dropped !== undefined) {
            return shouldRetryALInboundDelivery(dropped) ? REFUSED : undefined;
        }
        const held = computeALInboundHeldTrackEntry({ read, entry, plan, facts });
        if (!await this.commitHoldEnd(held.bundle)) {
            return REFUSED;
        }
        // Above a position the end enters nothing new: the copy follows the one there, and the skip is stated instead.
        if (entry.previousPosition === 0) {
            recordALInboundOrderingPosition(this.dependencies.diagnostics, {
                workerId: this.dependencies.effectWorkerId,
                ...held.entered
            });
        }
        return { kind: 'committed', entry };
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
    private async commitHoldEnd(bundle: ALInboundCommitBundle): Promise<boolean> {
        return await this.dependencies.admissionStore.commitBundle(bundle) === 'committed';
    }
}
