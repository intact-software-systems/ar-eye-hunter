import type { ALOrderingTrackSnapshot } from '../../../al-contracts/al-runtime.ts';
import type { ALAdmissionBackend } from '../../al-admission-backend.ts';
import { toALAdmissionVerdictDecoder, type ALAdmissionCorruptionError } from '../../al-admission-decoder.ts';
import type { ALAdmissionWorkBackend } from '../../al-admission-work-backend.ts';
import {
    computeALInboundWaitedSeq,
    type ALInboundDeliveryPosition
} from '../admission/al-inbound-delivery-progress.ts';
import type { ALInboundDeliveryCompletion } from '../admission/al-inbound-delivery-progress.ts';
import type {
    ALInboundAdmissionMutation,
    ALInboundCommitBundle,
    ALInboundDeliveryProgress,
    ALInboundOrderingTrackRead
} from '../al-inbound-admission-store.ts';
import {
    decodeALInboundOrderingSnapshot,
    type ALInboundResolvedDeliverySnapshot,
    type ALStoredInboundBufferedSnapshot
} from '../al-inbound-ordering-validation.ts';
import type { ALInboundDurableEffectWrite } from '../al-inbound-work-entry.ts';
import {
    isALSessionConversation,
    toALSessionNotices,
    type ALSessionBrokenConversation,
    type ALSessionConversation
} from './al-session-conversation.ts';
import { isALOrderingRecordLive } from './is-al-ordering-record-live.ts';

/**
 * A track's stored position, or the corruption of one that does not decode, as a value: where a session reads its
 * conversation's record, so a record it cannot read is dropped (`dropUnreadableConversation`) instead of thrown.
 */
export const decodeALInboundOrderingRecord = toALAdmissionVerdictDecoder(decodeALInboundOrderingSnapshot);

/** A session's conversation as a look reads it: its record, its held copies and its delivery progress, read together. */
export interface ALSessionConversationRead {
    readonly trackKey: string;
    readonly nowMs: number;
    /** The live record; `undefined` for none, or for a position row the version before wrote. */
    readonly conversation: ALSessionConversation | undefined;
    /** The track's live slots, held and released, lowest first. */
    readonly buffered: readonly ALInboundResolvedDeliverySnapshot[];
    readonly deliveryProgress: ALInboundDeliveryProgress | undefined;
}

/** What one look at a conversation writes: its record, the slots and progress it changes, and its release and ask rows. */
export interface ALSessionConversationStep {
    readonly mutations: readonly ALInboundAdmissionMutation[];
    readonly durableEffects: readonly ALInboundDurableEffectWrite[];
}

/** A conversation the store holds, by its track. */
export interface ALSessionConversationListing {
    readonly trackKey: string;
    readonly conversation: ALSessionConversation;
}

/** One list of a session's conversations: every live record, and the ordering rows left out because they do not decode. */
export interface ALSessionConversationList {
    readonly conversations: readonly ALSessionConversationListing[];
    readonly refused: readonly ALSessionRefusedListing[];
}

/** An ordering row the list left out, which the look drops (`ALSessionConversationStore.dropUnreadableConversation`). */
export interface ALSessionRefusedListing {
    readonly trackKey: string;
    readonly error: ALAdmissionCorruptionError;
}

/** What a session's look lists and commits through the inbound store. */
export interface ALSessionConversationStore {
    /** Every live conversation record a session holds, in one list of the ordering rows. */
    listConversations(nowMs: number): Promise<ALSessionConversationList>;

    /**
     * A look's step, guarded by the track read it was computed from and validated as an admission's bundle is, but for
     * its progress, which moves past the sequences the look gives up (`ALInboundProgressMoves` `passed`).
     */
    commitConversationStep(step: ALInboundCommitBundle): Promise<'committed' | 'conflict' | 'expired'>;

    /**
     * Drops a session's conversation record that does not decode, with the copies held under it, and leaves its broken
     * record (`ALSessionBrokenConversation`) in one commit; a record that decodes, or is gone, is left as it is. The
     * look calls it for a row its list left out, and an admission for the record its read found unreadable.
     */
    dropUnreadableConversation(trackKey: string, nowMs: number): Promise<void>;
}

/** The conversation a track read by its key holds. */
export function toALSessionConversationRead(
    trackKey: string,
    track: ALInboundOrderingTrackRead
): ALSessionConversationRead {
    const { observations, nowMs, orderingTrackTtlMs } = track;
    const snapshot = observations.ordering?.snapshot;
    const live = isALOrderingRecordLive(snapshot, orderingTrackTtlMs, nowMs);
    return {
        trackKey,
        nowMs,
        conversation: live && isALSessionConversation(snapshot) ? snapshot : undefined,
        buffered: observations.ordering?.buffered ?? [],
        deliveryProgress: observations.deliveryProgress?.value
    };
}

/** What a session's drop of a record it could not read writes: the broken record, and the held copies it deletes. */
export interface ALSessionDroppedConversation {
    readonly record: ALSessionBrokenConversation;
    readonly heldSeqs: readonly number[];
}

/**
 * What dropping a conversation record the session cannot read leaves: its held copies, whose slots name no delivery,
 * deleted, and a broken record whose position passes the progress and every released copy, which keeps its delivery
 * and so waits on nothing the dropped record held.
 */
export function toALSessionBrokenConversation(
    input: Readonly<{
        slots: readonly Pick<ALStoredInboundBufferedSnapshot, 'seq' | 'delivery'>[];
        /** `undefined` where the page delivered nothing of the conversation, or its progress row ended. */
        deliveryProgress: ALInboundDeliveryProgress | undefined;
        nowMs: number;
    }>
): ALSessionDroppedConversation {
    const released = input.slots.filter((slot) => slot.delivery !== undefined).map((slot) => slot.seq);
    return {
        record: {
            lastContiguousSeq: Math.max(input.deliveryProgress?.completedThrough ?? 0, ...released),
            bufferedSeqs: [],
            updatedAtMs: input.nowMs,
            broken: true
        },
        heldSeqs: input.slots.filter((slot) => slot.delivery === undefined).map((slot) => slot.seq)
    };
}

/** The sequence each held copy waits on, by the copy's sequence: what a session's due and arrival rules read of them. */
export function toALSessionLiveHeldWaitedSeqs(
    buffered: readonly Pick<ALInboundResolvedDeliverySnapshot, 'seq' | 'plan'>[]
): Readonly<Record<number, number>> {
    return Object.fromEntries(
        buffered.map((copy) => [copy.seq, computeALInboundWaitedSeq(copy.plan.orderingRuntime, copy.seq)])
    );
}

/** The live conversation records among a store's ordering rows, each by the track its key names after `prefix`. */
export async function readALSessionConversationListings(
    backend: Pick<ALAdmissionWorkBackend, 'readWithin'>,
    input: Readonly<{ prefix: string; orderingTrackTtlMs: number; nowMs: number; }>
): Promise<ALSessionConversationList> {
    const { prefix, orderingTrackTtlMs, nowMs } = input;
    const rows = await backend.readWithin((session) => session.list(prefix, decodeALInboundOrderingRecord));
    const decoded = rows.map((row) => ({ trackKey: row.key.slice(prefix.length), verdict: row.value }));
    return {
        conversations: decoded.flatMap(({ trackKey, verdict }) =>
            isALSessionConversation(verdict.right) && isALOrderingRecordLive(verdict.right, orderingTrackTtlMs, nowMs)
                ? [{ trackKey, conversation: verdict.right }]
                : []
        ),
        refused: decoded.flatMap(({ trackKey, verdict }) =>
            verdict.left === undefined ? [] : [{ trackKey, error: verdict.left }]
        )
    };
}

/** What a session's delivery waits on while its record holds a skip below it the app has not heard of: a delivery row. */
export interface ALSessionUntoldWait {
    readonly kind: 'effect';
}

/**
 * The wait of a session's delivery at `position.seq` while its conversation's record holds something below it the app
 * has not heard of: a notice, untold, or a copy stored above the completed progress, neither delivered nor told; else
 * `undefined`. The app hears of a skip in its place, before the deliveries after it, though the look that tells a gone
 * copy's skip has not stored it yet.
 */
export async function readALSessionUntoldWait(
    database: Pick<ALAdmissionBackend, 'read'>,
    recordKey: string,
    position: ALInboundDeliveryPosition
): Promise<ALSessionUntoldWait | undefined> {
    const record = await database.read(recordKey, decodeALInboundOrderingSnapshot);
    const untold = toALSessionNotices(record).some((notice) => notice.fromSeq < position.seq) ||
        isALSessionConversation(record) &&
            record.arrived.some((each) => each.seq > position.completedThrough && each.seq < position.seq);
    return untold ? { kind: 'effect' } : undefined;
}

/** The track's record, read in the transaction of a completion that stores the notice of its dropped copy in it. */
export async function readALSessionNoticedRecord(
    database: Pick<ALAdmissionBackend, 'read'>,
    recordKey: string,
    completion: Pick<ALInboundDeliveryCompletion, 'dropped'>
): Promise<ALOrderingTrackSnapshot | undefined> {
    return completion.dropped === null ? undefined : await database.read(recordKey, decodeALInboundOrderingSnapshot);
}
