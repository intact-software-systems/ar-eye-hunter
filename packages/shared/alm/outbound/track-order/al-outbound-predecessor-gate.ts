import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { toALOrderingTrackKey } from '../../../al-contracts/al-runtime.ts';
import {
    NEW_AND_RETRY_STATUSES,
    NOT_COMPLETED_RETRYABLE_STATUSES,
    toKeyAsString,
    type Key,
    type ResourceEntry
} from '../../../queuebox/ResourceEntry.ts';
import { ALAdmissionCorruptionError } from '../../al-admission-decoder.ts';
import type { ALWorkAttemptResult } from '../../work/al-work-loop.ts';
import type { ALWorkOutcome } from '../../work/al-work-queue-port.ts';
import type {
    ALOutboundAdmissionStore,
    ALOutboundDurableEffect,
    ALOutboundEffectSnapshot
} from '../admission/al-outbound-admission-store.ts';
import { isALOutboundSendOwed } from '../admission/read-al-outbound-send-guards.ts';
import { AL_SUBMISSION_NOT_READY_RETRY_MS, type ALOutboundDispatchPhase } from '../al-outbound-message-runtime.ts';
import { AL_OUTBOUND_WORK_PAGE_SIZE, toALOutboundWorkKey } from '../al-outbound-work-entry.ts';
import { hasALOutboundAttemptSend, toALOutboundAttemptIdentity } from '../to-al-outbound-effect-id.ts';

/** The identity a dispatch's sends carry when no repair or resend names its own. */
const FIRST_SEND_ATTEMPT_IDENTITY = toALOutboundAttemptIdentity({});

type ALOutboundPreparedSend<TPrepared> = Extract<ALOutboundDurableEffect<TPrepared>, { kind: 'send-prepared'; }>;

export namespace ALOutboundPredecessorGate {
    export interface Input<TPrepared> {
        readonly admissionStore: Pick<
            ALOutboundAdmissionStore<TPrepared>,
            'namespace' | 'readOrderingPredecessor' | 'readWork' | 'readWorkSnapshot' | 'readSendGuards'
        >;
        /** Whether this page ended the message, before its store row says so. */
        readonly isEnded: (msgId: string) => boolean;
        /**
         * Runs a row of this lane ahead of the batch's remaining claims, once a place opens, each row once a batch
         * (`ALOutboundBatchExpedite`).
         */
        readonly expediteRow: (effectId: string, maxRuns: number) => void;
        readonly nowMs: () => number;
    }
}

/** A first send's place on its track. */
interface ALOutboundTrackPosition {
    readonly trackKey: string;
    readonly seq: number;
}

/** One sequence of a send's track, and the recipients of the send no sequence between them served. */
interface ALOutboundTrackSequence {
    readonly trackKey: string;
    readonly seq: number;
    readonly phase: ALOutboundDispatchPhase;
    readonly uncovered: ReadonlySet<string> | null;
}

/** What a sequence's first sends serve (`all`: every recipient), and those of them still pending. */
interface ALOutboundSequenceFirstSends {
    readonly served: ReadonlySet<string> | 'all';
    readonly pending: readonly ALOutboundPendingFirstSend[];
}

/** One first send as the walk read it: whom it serves, and the send while it is pending to the walk's recipients. */
interface ALOutboundReadFirstSend {
    readonly served: readonly string[] | null;
    readonly pending: ALOutboundPendingFirstSend | undefined;
}

/**
 * A first send of the track still pending: its row, its message, whether the batch can claim it now, and when it is
 * due again while only a not-ready answer delays it (undefined while a claim holds it, or after a failed attempt).
 */
interface ALOutboundPendingFirstSend {
    readonly effectId: string;
    readonly message: ALMessage;
    readonly claimable: boolean;
    readonly notReadyUntilMs: number | undefined;
}

/** No sequence of this track is read: what the walk records for a sequence whose rows do not decode. */
const AL_OUTBOUND_UNREAD_SEQUENCE: ALOutboundSequenceFirstSends = { served: 'all', pending: [] };

/**
 * The sender resends a track's backlog oldest first (the maintainer's ruling), both ways round:
 * - It holds a first send of an ordered message while, for any of its recipients, the nearest lower message's first
 *   send to that recipient is still pending. Only what can still be sent holds it: a predecessor that ended, was
 *   superseded or has a complete receipt (its own send then completes unsent), or whose send row is gone, settled,
 *   expired, or completed by this batch's own claims, holds nothing. A held send is not attempted: it answers
 *   `not-ready`, which charges it no attempt. It is due again just after the sends that hold it, so the queue's due
 *   order meets the track in sequence order and the selection that takes the lowest pending send takes the sends
 *   behind it too, but no later than a not-ready carrier's retry delay, so a predecessor that ends or is superseded
 *   frees it as soon as before. A send held by one whose due time it cannot read (claimed, or backing off after a
 *   failed attempt) is due after that delay. Due after what holds it, it is claimed again only once that was, so it
 *   never spins. It names nothing: a held predecessor named in turn would only walk the backlog down one place at a
 *   time.
 * - It names the pending, due first sends of a completed first send's successor to the running batch, so a backlog
 *   drains from its lowest pending send up within one batch rather than one send per due time.
 * The walk reads at most a page of lower sequences: past them nothing holds, so a send can pass a pending one behind
 * more than a page of lower messages that all serve other recipients, or behind a lower sequence that does not decode.
 * A lower message with no `initial` first send (one dispatched at dequeue, whose sends this gate never holds) serves
 * nobody here, so the walk goes on below it: that can hold a send behind an older one, never let it pass a pending
 * `initial` send. A sequence whose rows do not decode (a settled row's canonical message already gone) holds nothing
 * and ends the walk, so another message's corrupt row never fails this claim; any other read failure fails it, as
 * every read before its attempt does, rather than let it pass a predecessor it could not read. Naming a successor is
 * best-effort: a failed read names nothing and never changes the result of the send that completed. Every row it
 * names goes through `ALOutboundBatchExpedite`, whose one bound holds it with every other named row and names it at
 * most once a batch, however many of the completed message's copies name it.
 */
export class ALOutboundPredecessorGate<TPrepared> {
    private readonly input: ALOutboundPredecessorGate.Input<TPrepared>;
    /**
     * How this batch's claims settled, by queue key: the batch releases them only as it ends, so until then the store
     * still reads them reserved.
     */
    private settledInBatch = new Map<string, ALWorkAttemptResult>();

    constructor(input: ALOutboundPredecessorGate.Input<TPrepared>) {
        this.input = input;
    }

    /** As a batch selects its claims: no claim of it settled yet. */
    startBatch(): void {
        this.settledInBatch = new Map();
    }

    recordSettled(key: Key, result: ALWorkAttemptResult): void {
        this.settledInBatch.set(toKeyAsString(key), result);
    }

    /**
     * Runs `sendAttempt` unless the send's predecessor holds it, then names a completed first send's successor. The
     * successor is named outside the attempt and its release, so naming it never changes the send's result.
     */
    async runInTrackOrder(
        effect: ALOutboundEffectSnapshot<TPrepared>,
        payload: ALOutboundPreparedSend<TPrepared>,
        sendAttempt: () => Promise<ALWorkAttemptResult>
    ): Promise<ALWorkAttemptResult> {
        const held = await this.readHold(effect, payload);
        if (held !== undefined) {
            return held;
        }
        const result = await sendAttempt();
        await this.expediteSuccessor(effect, payload, result);
        return result;
    }

    /** The outcome that holds the send for its predecessor, or undefined when nothing holds it. */
    async readHold(
        effect: ALOutboundEffectSnapshot<TPrepared>,
        payload: ALOutboundPreparedSend<TPrepared>
    ): Promise<ALWorkOutcome | undefined> {
        const pending = await this.readPendingPredecessorSends(effect, payload);
        if (pending.length === 0) {
            return undefined;
        }
        const notReadyUntilMs = pending.map((send) => send.notReadyUntilMs);
        const recheckAtMs = this.input.nowMs() + AL_SUBMISSION_NOT_READY_RETRY_MS;
        const readyAtMs = notReadyUntilMs.every((untilMs) => untilMs !== undefined)
            ? Math.min(recheckAtMs, Math.max(...notReadyUntilMs) + 1)
            : recheckAtMs;
        return { status: 'not-ready', readyAtMs: Math.min(readyAtMs, effect.expireAtTimestamp) };
    }

    /**
     * After a send's own claim settled: a first send that completed hands the batch its track successor's pending
     * first sends, which would otherwise wait for their own due time and a later selection.
     */
    async expediteSuccessor(
        effect: ALOutboundEffectSnapshot<TPrepared>,
        payload: ALOutboundPreparedSend<TPrepared>,
        result: ALWorkAttemptResult
    ): Promise<void> {
        const position = toALOutboundTrackPosition(effect, payload);
        if (result.status !== 'completed' || position === undefined) {
            return;
        }
        const successor = await this.readSequenceFirstSends({
            trackKey: position.trackKey,
            seq: position.seq + 1,
            phase: payload.phase,
            uncovered: null
        }).catch(() => undefined);
        for (const send of successor?.pending ?? []) {
            if (send.claimable) {
                this.input.expediteRow(send.effectId, 1);
            }
        }
    }

    /**
     * Walks the track down from `seq - 1` to each recipient's nearest lower message, a page of sequences at most: a
     * send that serves every recipient the row records (`null`) stops at the first one, as does a lower message that
     * serves all of them.
     */
    private async readPendingPredecessorSends(
        effect: ALOutboundEffectSnapshot<TPrepared>,
        payload: ALOutboundPreparedSend<TPrepared>
    ): Promise<readonly ALOutboundPendingFirstSend[]> {
        const position = toALOutboundTrackPosition(effect, payload);
        if (position === undefined) {
            return [];
        }
        const { trackKey, seq } = position;
        const uncovered = payload.servedRecipientPeerIds === null ? null : new Set(payload.servedRecipientPeerIds);
        const lowestSeq = seq - AL_OUTBOUND_WORK_PAGE_SIZE;
        for (
            let lowerSeq = seq - 1;
            lowerSeq >= lowestSeq && (uncovered === null || uncovered.size > 0);
            lowerSeq -= 1
        ) {
            const lower = await this.readSequenceFirstSends({
                trackKey,
                seq: lowerSeq,
                phase: payload.phase,
                uncovered
            });
            if (lower === undefined || lower.pending.length > 0 || uncovered === null || lower.served === 'all') {
                return lower?.pending ?? [];
            }
            lower.served.forEach((peerId) => uncovered.delete(peerId));
        }
        return [];
    }

    /** One sequence's first sends; undefined when the track's live index holds no row for it. */
    private async readSequenceFirstSends(
        sequence: ALOutboundTrackSequence
    ): Promise<ALOutboundSequenceFirstSends | undefined> {
        try {
            return await this.readStoredSequenceFirstSends(sequence);
        }
        catch (error) {
            if (error instanceof ALAdmissionCorruptionError) {
                return AL_OUTBOUND_UNREAD_SEQUENCE;
            }
            throw error;
        }
    }

    private async readStoredSequenceFirstSends(
        sequence: ALOutboundTrackSequence
    ): Promise<ALOutboundSequenceFirstSends | undefined> {
        const predecessor = await this.input.admissionStore.readOrderingPredecessor(sequence.trackKey, sequence.seq);
        if (predecessor?.stored === undefined) {
            return undefined;
        }
        const attempt = {
            msgId: predecessor.msgId,
            phase: sequence.phase,
            attemptIdentity: FIRST_SEND_ATTEMPT_IDENTITY
        };
        const sends = await Promise.all(
            predecessor.stored.sendEffectIds
                .filter((effectId) => hasALOutboundAttemptSend([effectId], attempt))
                .map((effectId) => this.readFirstSend(effectId, sequence.uncovered))
        );
        const served = sends.some((send) => send.served === null)
            ? 'all'
            : new Set(sends.flatMap((send) => send.served ?? []));
        const pending = sends.flatMap((send) => send.pending === undefined ? [] : [send.pending]);
        const ended = predecessor.stored.ended || this.input.isEnded(predecessor.msgId);
        const held = pending.length > 0 && !ended && await this.isStillSent(pending[0]!.message);
        return { served, pending: held ? pending : [] };
    }

    /**
     * One first send: whom it serves (`null`: every recipient its row records, or a row gone, whose audience nobody can
     * read), and the send itself while its claim would still run it to one of `uncovered`.
     */
    private async readFirstSend(
        effectId: string,
        uncovered: ReadonlySet<string> | null
    ): Promise<ALOutboundReadFirstSend> {
        const key = toALOutboundWorkKey(this.input.admissionStore.namespace, effectId);
        const entry = await this.input.admissionStore.readWork(key);
        if (entry === undefined) {
            return { served: null, pending: undefined };
        }
        const snapshot = await this.input.admissionStore.readWorkSnapshot(entry, undefined);
        const served = snapshot.payload.kind === 'send-prepared' ? snapshot.payload.servedRecipientPeerIds : null;
        if (!this.isUnsettled(entry) || snapshot.canonicalMessage === undefined || !overlaps(served, uncovered)) {
            return { served, pending: undefined };
        }
        // A row not due yet is left to its own retry delay: the batch claims a named row only once it is due.
        const waiting = NEW_AND_RETRY_STATUSES.has(entry.status);
        const claimable = waiting && snapshot.retryAtMs <= this.input.nowMs();
        const notReadyUntilMs = this.readNotReadyUntilMs(entry, waiting && snapshot.attempts === 0, snapshot.retryAtMs);
        return { served, pending: { effectId, message: snapshot.canonicalMessage, claimable, notReadyUntilMs } };
    }

    /**
     * When a pending send is due again while only a not-ready answer delays it: as this batch's claim settled it, or as
     * its row waits with no attempt charged. A failed attempt's backoff is not the carrier's readiness, so a send held
     * by one rechecks on its own delay, as one held by a claimed send does.
     */
    private readNotReadyUntilMs(
        entry: ResourceEntry,
        waitsOnReadiness: boolean,
        retryAtMs: number
    ): number | undefined {
        const settled = this.settledInBatch.get(toKeyAsString(entry.key));
        if (settled !== undefined) {
            return settled.status === 'not-ready' ? settled.readyAtMs : undefined;
        }
        return waitsOnReadiness ? retryAtMs : undefined;
    }

    /** New, retrying or reserved, not completed by this batch's own claims, and before its deadline. */
    private isUnsettled(entry: ResourceEntry): boolean {
        return NOT_COMPLETED_RETRYABLE_STATUSES.has(entry.status) &&
            this.settledInBatch.get(toKeyAsString(entry.key))?.status !== 'completed' &&
            Number(entry.audit.expiryTs.epochMilliseconds) > this.input.nowMs();
    }

    /**
     * The guards the predecessor's own send reads before its carrier runs: a superseded or ended message, or one whose
     * receipt is complete, is not sent.
     */
    private async isStillSent(message: ALMessage): Promise<boolean> {
        return isALOutboundSendOwed(await this.input.admissionStore.readSendGuards(message, 'receipted'));
    }
}

/** Where a first send sits on its ordered track; undefined for any other send. */
function toALOutboundTrackPosition<TPrepared>(
    effect: ALOutboundEffectSnapshot<TPrepared>,
    payload: ALOutboundPreparedSend<TPrepared>
): ALOutboundTrackPosition | undefined {
    const message = effect.canonicalMessage;
    const trackKey = message === undefined ? undefined : toALOrderingTrackKey(message);
    const seq = message?.ordering?.seq;
    const firstSend = payload.attemptIdentity === FIRST_SEND_ATTEMPT_IDENTITY && payload.pastEnd !== true;
    return firstSend && trackKey !== undefined && seq !== undefined ? { trackKey, seq } : undefined;
}

/** `null` on either side is every recipient the row records, so it overlaps any audience. */
function overlaps(served: readonly string[] | null, uncovered: ReadonlySet<string> | null): boolean {
    return served === null || uncovered === null || served.some((peerId) => uncovered.has(peerId));
}
