import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { toALOrderingTrackKey } from '../../../al-contracts/al-runtime.ts';
import {
    NEW_AND_RETRY_STATUSES,
    NOT_COMPLETED_RETRYABLE_STATUSES,
    toKeyAsString,
    type Key
} from '../../../queuebox/ResourceEntry.ts';
import type { ALWorkAttemptResult } from '../../work/al-work-loop.ts';
import type { ALWorkOutcome } from '../../work/al-work-queue-port.ts';
import type {
    ALOutboundAdmissionStore,
    ALOutboundDurableEffect,
    ALOutboundEffectSnapshot
} from '../admission/al-outbound-admission-store.ts';
import { AL_SUBMISSION_NOT_READY_RETRY_MS } from '../al-outbound-message-runtime.ts';
import { toALOutboundWorkKey } from '../al-outbound-work-entry.ts';
import { AL_OUTBOUND_INITIAL_ATTEMPT_IDENTITY, isALOutboundAttemptSend } from '../to-al-outbound-effect-id.ts';

type ALOutboundPreparedSend<TPrepared> = Extract<ALOutboundDurableEffect<TPrepared>, { kind: 'send-prepared'; }>;

export namespace ALOutboundPredecessorGate {
    export interface Input<TPrepared> {
        readonly admissionStore: Pick<
            ALOutboundAdmissionStore<TPrepared>,
            'namespace' | 'readOrderingPredecessor' | 'readWork' | 'readWorkSnapshot' | 'readSendGuards'
        >;
        /** Whether this page ended the message, before its store row says so. */
        readonly isEnded: (msgId: string) => boolean;
        /** Runs a row of this lane ahead of the batch's remaining claims, once a place opens (`ALOutboundRepairExpedite`). */
        readonly expediteRow: (effectId: string, maxRuns: number) => void;
        readonly nowMs: () => number;
    }
}

/** A predecessor's first send its successor waits for: its row, its message, and whether the batch can claim it now. */
interface ALOutboundPendingFirstSend {
    readonly effectId: string;
    readonly message: ALMessage;
    readonly claimable: boolean;
}

/**
 * The sender resends a track's backlog oldest first (the maintainer's ruling): a first send of an ordered message
 * waits while its predecessor's first send to an overlapping audience is still pending, and names that send to the
 * running batch. Only what can still be sent holds it: a predecessor that ended or was superseded, or whose send row
 * is gone, settled, or completed by this batch's own claims, holds nothing. An expired predecessor holds nothing
 * either: its track's index row expires with it, so the read finds no predecessor. A held send is not attempted: it
 * answers `not-ready`, which charges it no attempt, and is due again no sooner than a not-ready carrier's retry delay,
 * so a held send never spins.
 */
export class ALOutboundPredecessorGate<TPrepared> {
    private readonly input: ALOutboundPredecessorGate.Input<TPrepared>;
    /**
     * The rows this batch's claims settled `completed`: the batch releases them only as it ends, so until then the
     * store still reads them reserved.
     */
    private completedInBatch = new Set<string>();

    constructor(input: ALOutboundPredecessorGate.Input<TPrepared>) {
        this.input = input;
    }

    /** As a batch selects its claims: no claim of it settled yet. */
    startBatch(): void {
        this.completedInBatch = new Set();
    }

    recordSettled(key: Key, result: ALWorkAttemptResult): void {
        if (result.status === 'completed') {
            this.completedInBatch.add(toKeyAsString(key));
        }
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
        pending.filter((send) => send.claimable).forEach((send) => this.input.expediteRow(send.effectId, 1));
        const readyAtMs = this.input.nowMs() + AL_SUBMISSION_NOT_READY_RETRY_MS;
        return { status: 'not-ready', readyAtMs: Math.min(readyAtMs, effect.expireAtTimestamp) };
    }

    private async readPendingPredecessorSends(
        effect: ALOutboundEffectSnapshot<TPrepared>,
        payload: ALOutboundPreparedSend<TPrepared>
    ): Promise<readonly ALOutboundPendingFirstSend[]> {
        const message = effect.canonicalMessage;
        const trackKey = message === undefined ? undefined : toALOrderingTrackKey(message);
        const seq = message?.ordering?.seq;
        const firstSend = payload.attemptIdentity === AL_OUTBOUND_INITIAL_ATTEMPT_IDENTITY && payload.pastEnd !== true;
        if (!firstSend || trackKey === undefined || seq === undefined) {
            return [];
        }
        const predecessor = await this.input.admissionStore.readOrderingPredecessor(trackKey, seq - 1);
        if (predecessor?.stored === undefined || predecessor.stored.ended || this.input.isEnded(predecessor.msgId)) {
            return [];
        }
        const attempt = {
            msgId: predecessor.msgId,
            phase: payload.phase,
            attemptIdentity: AL_OUTBOUND_INITIAL_ATTEMPT_IDENTITY
        };
        const firstSends = predecessor.stored.sendEffectIds.filter((effectId) =>
            isALOutboundAttemptSend(effectId, attempt)
        );
        const pending = (await Promise.all(
            firstSends.map((effectId) => this.readPendingSend(effectId, payload.servedRecipientPeerIds))
        )).filter((send) => send !== undefined);
        return pending.length > 0 && await this.isStillSent(pending[0]!.message) ? pending : [];
    }

    /** A send row its claim would still run: settled neither in the store nor by this batch's own claims. */
    private async readPendingSend(
        effectId: string,
        servedRecipientPeerIds: readonly string[] | null
    ): Promise<ALOutboundPendingFirstSend | undefined> {
        const key = toALOutboundWorkKey(this.input.admissionStore.namespace, effectId);
        if (this.completedInBatch.has(toKeyAsString(key))) {
            return undefined;
        }
        const entry = await this.input.admissionStore.readWork(key);
        if (entry === undefined || !NOT_COMPLETED_RETRYABLE_STATUSES.has(entry.status)) {
            return undefined;
        }
        const snapshot = await this.input.admissionStore.readWorkSnapshot(entry, undefined);
        if (snapshot.canonicalMessage === undefined || !servesAny(snapshot.payload, servedRecipientPeerIds)) {
            return undefined;
        }
        // A row not due yet is left to its own retry delay: the batch claims a named row only once it is due.
        const claimable = NEW_AND_RETRY_STATUSES.has(entry.status) && snapshot.retryAtMs <= this.input.nowMs();
        return { effectId, message: snapshot.canonicalMessage, claimable };
    }

    /** The guards the predecessor's own send reads before its carrier runs: a superseded or ended message is not sent. */
    private async isStillSent(message: ALMessage): Promise<boolean> {
        return (await this.input.admissionStore.readSendGuards(message, 'receipted')).kind === 'current';
    }
}

/** `null` on either side is every recipient the row records, so it overlaps any audience. */
function servesAny<TPrepared>(
    payload: ALOutboundDurableEffect<TPrepared>,
    servedRecipientPeerIds: readonly string[] | null
): boolean {
    if (
        servedRecipientPeerIds === null || payload.kind !== 'send-prepared' || payload.servedRecipientPeerIds === null
    ) {
        return true;
    }
    const served = new Set(payload.servedRecipientPeerIds);
    return servedRecipientPeerIds.some((peerId) => served.has(peerId));
}
