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
import { computeALGapRenewalDelayMs, computeALInboundStillMissingRanges } from './compute-al-inbound-gap-renewal.ts';
import {
    computeALInboundHeldTrackEntry,
    computeALInboundPassedTrack,
    computeALInboundPassingStart
} from './compute-al-inbound-held-track-entry.ts';
import { computeALOrderingHeldEntry, type ALOrderingHeldEntry } from './compute-al-ordering-held-entry.ts';

export const NOTHING_RENEWED: ALInboundGapRenewal.Result = { outcome: { status: 'completed' }, wroteWork: false };
const HELD_ENTRY_RETRIED: ALInboundGapRenewal.Result = { outcome: { status: 'retry' }, wroteWork: false };
const HELD_END_COMMITTED: ALInboundGapRenewal.Result = { outcome: { status: 'completed' }, wroteWork: true };

/**
 * One end at the position: `closed` once the timer's range is filled or its track is gone; else committed, or not:
 * `refused` where the WS server runs its timer again, `unended` where it sends its last request instead.
 */
type ALInboundHeldEndStep =
    | Readonly<{ kind: 'closed'; }>
    | Readonly<{ kind: 'committed'; entry: ALOrderingHeldEntry; }>
    | Readonly<{ kind: 'refused'; }>
    | Readonly<{ kind: 'unended'; }>;
const CLOSED: ALInboundHeldEndStep = { kind: 'closed' };
const REFUSED: ALInboundHeldEndStep = { kind: 'refused' };
const UNENDED: ALInboundHeldEndStep = { kind: 'unended' };

/** An end's step, with the lifetime of the track it read. */
interface ALInboundHeldEndRead {
    readonly step: ALInboundHeldEndStep;
    readonly trackTtlMs: number;
}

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
    >;

    /**
     * An end's answer. `handedUntilMs`: a session's end that waits late in its timer's row hands the wait to a timer of
     * the same range that lives to this time, the row's own expiry plus the track's lifetime, so that a run a lease
     * recovery repeats names the same row.
     */
    export interface Ended {
        readonly result: ALInboundGapRenewal.Result;
        readonly handedUntilMs: number | undefined;
    }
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
     * filled meanwhile ends nothing.
     *
     * At a session (D1109) one run ends every gap from the position through its own range, one after the other: a gap
     * below its range opened before it, so it is given up no earlier than 7 s after it opened. Only a filled range or a
     * gone track finishes the timer; every end it cannot commit, whatever the reason, waits without spending an
     * attempt, and a wait past the timer's row goes on in the timer it hands over to. So while any sequence of its
     * range is open a timer can still run, and a copy it may never deliver is passed once it expired.
     *
     * At the WS server the track keeps the behaviour before D1109: a refused end runs the timer again, spending an
     * attempt, and `undefined` sends the last request as before.
     */
    async endHold(
        effect: ALPersistedInboundEffect,
        payload: ALInboundGapRenewalEffect,
        facts: ALInboundEffectFacts
    ): Promise<ALInboundGapHoldEnd.Ended | undefined> {
        if (this.dependencies.orderingObserver === 'every-track') {
            const result = toServerHoldEnd((await this.endAtPosition(payload, facts)).step);
            return result === undefined ? undefined : { result, handedUntilMs: undefined };
        }
        let committed = false;
        for (;;) {
            const { step, trackTtlMs } = await this.endAtPosition(payload, facts);
            if (step.kind === 'closed') {
                return { result: committed ? HELD_END_COMMITTED : NOTHING_RENEWED, handedUntilMs: undefined };
            }
            if (step.kind !== 'committed') {
                return this.waitForHoldEnd(effect, facts, committed, trackTtlMs);
            }
            committed = true;
            this.recordHoldEnd(effect, step.entry);
        }
    }

    /** One end of the gap at the position, entered at the lowest live copy or passed, from the track read now. */
    private async endAtPosition(
        payload: ALInboundGapRenewalEffect,
        facts: ALInboundEffectFacts
    ): Promise<ALInboundHeldEndRead> {
        const track = await this.dependencies.admissionStore.readOrderingTrack({
            trackKey: payload.trackKey,
            message: payload.message,
            nowMs: facts.observedAtEpochMs
        });
        const read = (step: ALInboundHeldEndStep) => ({ step, trackTtlMs: track.orderingTrackTtlMs });
        const position = track.observations.ordering?.snapshot;
        if (position === undefined || computeALInboundStillMissingRanges(payload.range, position).length === 0) {
            return read(CLOSED);
        }
        const entry = this.computeHeldEntry(payload, track);
        if (entry === undefined) {
            return read(UNENDED);
        }
        if (entry.kind === 'entered') {
            return read(await this.enterHeldTrack(payload, entry.msg, facts));
        }
        // A passing end waits for the delivery at the position.
        const start = computeALInboundPassingStart(track, entry, this.dependencies.orderingObserver);
        if (start === undefined) {
            return read(REFUSED);
        }
        const passing = {
            ...entry,
            previousPosition: start.previousPosition,
            passedSeqs: [...start.steppedOverSeqs, ...entry.passedSeqs]
        };
        return read(
            await this.commitHoldEnd(computeALInboundPassedTrack(track, passing))
                ? { kind: 'committed', entry: passing }
                : REFUSED
        );
    }

    /**
     * A session's end that waits runs again without spending an attempt: at once after an end it committed, whose
     * delivery may already be done; else a first renewal interval later, so an absent listener, a copy that may not be
     * delivered yet or a refused commit costs one run an interval. A wait in the last half of its row's track lifetime is
     * handed over, so a run the page makes late, as a throttled tab does, still finds a row over the gap.
     */
    private waitForHoldEnd(
        effect: ALPersistedInboundEffect,
        facts: ALInboundEffectFacts,
        committed: boolean,
        trackTtlMs: number
    ): ALInboundGapHoldEnd.Ended {
        const delayMs = committed
            ? 0
            : computeALGapRenewalDelayMs(AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER, this.dependencies.stretch)!;
        const readyAtMs = facts.observedAtEpochMs + delayMs;
        return {
            result: { outcome: { status: 'not-ready', readyAtMs }, wroteWork: committed },
            handedUntilMs: readyAtMs < effect.expireAtTimestamp - trackTtlMs / 2
                ? undefined
                : effect.expireAtTimestamp + trackTtlMs
        };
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
    ): Promise<ALInboundHeldEndStep> {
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
            return entry === undefined ? UNENDED : REFUSED;
        }
        const plan = planIncomingMessage(surface.msg, read.source, {
            nowMs,
            copy: 'admitted',
            orderingObservation: entry.observation
        });
        // As an admission writes no position for a dropped plan, a copy the end may not deliver commits nothing.
        const dropped = [read.prePlan, plan].find((candidate) => candidate.dropReason !== undefined);
        if (dropped !== undefined) {
            return shouldRetryALInboundDelivery(dropped) ? REFUSED : UNENDED;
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

/** The WS server's answer to its one end: as before D1109. */
function toServerHoldEnd(step: ALInboundHeldEndStep): ALInboundGapRenewal.Result | undefined {
    switch (step.kind) {
        case 'closed':
            return NOTHING_RENEWED;
        case 'committed':
            return HELD_END_COMMITTED;
        case 'refused':
            return HELD_ENTRY_RETRIED;
        case 'unended':
            return undefined;
    }
}
