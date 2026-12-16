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
import { computeALInboundSessionHeldGap } from './compute-al-inbound-gap-hand-on.ts';
import { computeALGapRenewalDelayMs, computeALInboundStillMissingRanges } from './compute-al-inbound-gap-renewal.ts';
import {
    computeALInboundHeldTrackEntry,
    computeALInboundPassedTrack,
    computeALInboundPassingStart
} from './compute-al-inbound-held-track-entry.ts';
import { computeALOrderingHeldEntry, type ALOrderingHeldEntry } from './compute-al-ordering-held-entry.ts';

/** A held end's entry as the read its commit was guarded by computed it, or the timer's answer when it did not commit. */
type ALInboundHeldEntryCommit =
    | Extract<ALOrderingHeldEntry, { readonly kind: 'entered'; }>
    | Readonly<{ kind: 'retry'; result: ALInboundGapRenewal.Result; }>;

export const NOTHING_RENEWED: ALInboundGapRenewal.Result = { outcome: { status: 'completed' }, wroteWork: false };
const HELD_ENTRY_RETRIED: ALInboundGapRenewal.Result = { outcome: { status: 'retry' }, wroteWork: false };
export const HELD_END_COMMITTED: ALInboundGapRenewal.Result = { outcome: { status: 'completed' }, wroteWork: true };
const HELD_END_RETRIED_AFTER_COMMIT: ALInboundGapRenewal.Result = {
    outcome: { status: 'retry' },
    wroteWork: true
};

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
     * filled meanwhile ends nothing. A session's gap above a lower one waits for that one to end first, and a passing end
     * waits for the delivery at the position, without spending attempts (`waitForHoldEnd`). A commit refused as a conflict or for an expired copy runs the timer again.
     * `undefined` when the track keeps today's behaviour, so the last request goes out as before.
     */
    async endHold(
        effect: ALPersistedInboundEffect,
        payload: ALInboundGapRenewalEffect,
        facts: ALInboundEffectFacts
    ): Promise<ALInboundGapRenewal.Result | undefined> {
        const track = await this.dependencies.admissionStore.readOrderingTrack({
            trackKey: payload.trackKey,
            message: payload.message,
            nowMs: facts.observedAtEpochMs
        });
        const position = track.observations.ordering?.snapshot;
        const missingRanges = computeALInboundStillMissingRanges(payload.range, position);
        if (position === undefined || missingRanges.length === 0) {
            return NOTHING_RENEWED;
        }
        const session = this.dependencies.orderingObserver !== 'every-track';
        if (session && missingRanges[0]!.from > position.lastContiguousSeq + 1) {
            return this.waitForHoldEnd(facts);
        }
        const entry = this.computeHeldEntry(payload, track);
        if (entry === undefined) {
            return undefined;
        }
        if (entry.kind === 'entered') {
            const entered = await this.enterHeldTrack(payload, entry.msg, facts);
            return entered?.kind === 'entered' ? this.recordHoldEnd(effect, payload, entered) : entered?.result;
        }
        const start = computeALInboundPassingStart(track, entry, this.dependencies.orderingObserver);
        if (start === undefined) {
            return session ? this.waitForHoldEnd(facts) : HELD_ENTRY_RETRIED;
        }
        const passing = {
            ...entry,
            previousPosition: start.previousPosition,
            passedSeqs: [...start.steppedOverSeqs, ...entry.passedSeqs]
        };
        const passed = await this.commitHoldEnd(computeALInboundPassedTrack(track, passing));
        return passed === HELD_END_COMMITTED ? this.recordHoldEnd(effect, payload, passing) : passed;
    }

    /**
     * A session's end that waits, for a lower gap's end or for the delivery at the position (which waits for a
     * listener), runs again a first renewal interval later without spending an attempt, so the wait lasts while the
     * timer lives, the track's lifetime from the reveal.
     */
    private waitForHoldEnd(facts: ALInboundEffectFacts): ALInboundGapRenewal.Result {
        const delayMs = computeALGapRenewalDelayMs(AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER, this.dependencies.stretch)!;
        return { outcome: { status: 'not-ready', readyAtMs: facts.observedAtEpochMs + delayMs }, wroteWork: false };
    }

    /**
     * States, at a session, the sequences a committed end passed (D1109), as its own read derived them: those it gave
     * up, and each held copy that expired. A copy a newer message of its key replaced was stated by the admission that
     * deleted it. At a session the timer runs again while its range is still missing above the new position.
     */
    private recordHoldEnd(
        effect: ALPersistedInboundEffect,
        payload: ALInboundGapRenewalEffect,
        entry: ALOrderingHeldEntry
    ): ALInboundGapRenewal.Result {
        if (this.dependencies.orderingObserver === 'every-track') {
            return HELD_END_COMMITTED;
        }
        recordALInboundOrderingSkips(this.dependencies.diagnostics, {
            workerId: this.dependencies.effectWorkerId,
            carrier: effect.carrier,
            skips: [
                ...toALInboundOrderingSkips(entry.trackKey, entry.gaveUpSeqs, 'gave-up'),
                ...toALInboundOrderingSkips(entry.trackKey, entry.passedSeqs, 'held-message-expired')
            ]
        });
        const stillMissing = computeALInboundStillMissingRanges(payload.range, entry.nextSnapshot).length > 0;
        return stillMissing ||
                computeALInboundSessionHeldGap(entry.nextSnapshot, this.dependencies.orderingObserver) !== undefined
            ? HELD_END_RETRIED_AFTER_COMMIT
            : HELD_END_COMMITTED;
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
    ): Promise<ALInboundHeldEntryCommit | undefined> {
        const { admissionStore, effectPreparation, orderingObserver, planIncomingMessage } = this.dependencies;
        const nowMs = facts.observedAtEpochMs;
        const surface = await admissionStore.readDeliverySurface(toALInboundMessageReference(lowest), nowMs);
        if (surface === undefined) {
            return { kind: 'retry', result: HELD_ENTRY_RETRIED };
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
            return entry === undefined ? undefined : { kind: 'retry', result: HELD_ENTRY_RETRIED };
        }
        const plan = planIncomingMessage(surface.msg, read.source, {
            nowMs,
            copy: 'admitted',
            orderingObservation: entry.observation
        });
        // As an admission writes no position for a dropped plan, a copy the end may not deliver commits nothing.
        const dropped = [read.prePlan, plan].find((candidate) => candidate.dropReason !== undefined);
        if (dropped !== undefined) {
            return shouldRetryALInboundDelivery(dropped) ? { kind: 'retry', result: HELD_ENTRY_RETRIED } : undefined;
        }
        const held = computeALInboundHeldTrackEntry({ read, entry, plan, facts });
        if (await this.commitHoldEnd(held.bundle) !== HELD_END_COMMITTED) {
            return { kind: 'retry', result: HELD_ENTRY_RETRIED };
        }
        // Above a position the end enters nothing new: the copy follows the one there, and the skip is stated instead.
        if (entry.previousPosition === 0) {
            recordALInboundOrderingPosition(this.dependencies.diagnostics, {
                workerId: this.dependencies.effectWorkerId,
                ...held.entered
            });
        }
        return entry;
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
}
