import type { ALOrderingTrackSnapshot } from '../../../al-contracts/al-runtime.ts';
import { LatestRepository } from '../../../cache/LatestRepository.ts';
import type { Unsubscribe } from '../../../cache/RepositoryInterfaces.ts';
import { SynchronousNotifications } from '../../../cache/synchronous-notifications.ts';
import type { ALAdmissionBackend } from '../../al-admission-backend.ts';
import { toALAdmissionVerdictDecoder, type ALAdmissionCorruptionError } from '../../al-admission-decoder.ts';
import type { ALAdmissionWorkBackend, ALAdmissionWorkWriteContext } from '../../al-admission-work-backend.ts';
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
    decodeALInboundBufferedSnapshot,
    decodeALInboundDeliveryProgress,
    decodeALInboundOrderingSnapshot,
    toALInboundBufferedSlot,
    toALInboundBufferedTrackPrefix,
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
import { computeALOrderingRecordEndMs, isALOrderingRecordLive } from './is-al-ordering-record-live.ts';

/**
 * A track's stored position, or the corruption of one that does not decode, as a value: where a session reads its
 * conversation's record, so a record it cannot read is dropped (`writeALSessionBrokenConversation`) instead of thrown.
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

/** An ordering row the list left out, which the look drops (`ALSessionConversationStore.writeBrokenConversation`). */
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
     * Writes a session's broken record (`writeALSessionBrokenConversation`) where its conversation record does not
     * decode, or nothing where it does or is gone. The look calls it for a row its list left out, and an admission for
     * the record its read found unreadable. A conflict writes nothing: the next list or attempt finds the row again.
     */
    writeBrokenConversation(trackKey: string, nowMs: number): Promise<'committed' | 'conflict'>;

    /**
     * Each change a commit on this store object made to its conversation records, after the commit, to every lane over
     * it: the page's lanes of both carriers and its memory pair share the object, so each learns what the others wrote
     * without reading it. It is told after every bundle and every delivery completion that commits, also one that wrote
     * no conversation record: the lanes' readiness memory relies on that, as such a commit may write another lane's rows.
     */
    onConversationsChanged(listener: (change: ALSessionConversationChange) => void): Unsubscribe;
}

/** What one commit on a store changed of its conversation records. */
export interface ALSessionConversationChange {
    /**
     * The commit's place among the store object's commits, taken inside its write after the write read the rows it
     * guards: a later commit of one conversation's record, which read the earlier one's, holds a higher number however
     * late the earlier one is told.
     */
    readonly commitNumber: number;
    readonly written: readonly ALSessionConversationListing[];
    /** The tracks whose records the commit removed: the store's cap's pass after a commit that opened a track. */
    readonly removedTrackKeys: readonly string[];
}

/** The session conversation records among a commit's mutations. */
export function toALSessionWrittenConversations(
    mutations: readonly ALInboundAdmissionMutation[]
): readonly ALSessionConversationListing[] {
    return mutations.flatMap((mutation) =>
        mutation.kind === 'set-ordering' && isALSessionConversation(mutation.snapshot)
            ? [{ trackKey: mutation.trackKey, conversation: mutation.snapshot }]
            : []
    );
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

/** What a session's drop of a record it could not read writes: the broken record, and the slots it deletes. */
export interface ALSessionDroppedConversation {
    readonly record: ALSessionBrokenConversation;
    readonly heldSeqs: readonly number[];
}

/**
 * What dropping a conversation record the session cannot read leaves: its held copies, whose slots name no delivery,
 * deleted, and a broken record whose position passes the progress and every released copy, which keeps its delivery
 * and so waits on nothing the dropped record held. The record names the highest copy deleted, so the next copy entered
 * tells it too.
 */
export function toALSessionBrokenConversation(
    input: Readonly<{
        /** A slot that does not decode names no delivery: deleted as a held copy. */
        slots: readonly Pick<ALStoredInboundBufferedSnapshot, 'seq' | 'delivery'>[];
        /** `undefined` where the page delivered nothing of the conversation, or its progress ended or is unreadable. */
        deliveryProgress: ALInboundDeliveryProgress | undefined;
        nowMs: number;
    }>
): ALSessionDroppedConversation {
    const released = input.slots.filter((slot) => slot.delivery !== undefined).map((slot) => slot.seq);
    const heldSeqs = input.slots.filter((slot) => slot.delivery === undefined).map((slot) => slot.seq);
    const lastContiguousSeq = Math.max(input.deliveryProgress?.completedThrough ?? 0, ...released);
    return {
        record: {
            lastContiguousSeq,
            bufferedSeqs: [],
            updatedAtMs: input.nowMs,
            broken: true,
            droppedThrough: Math.max(lastContiguousSeq, ...heldSeqs)
        },
        heldSeqs
    };
}

export interface WriteALSessionBrokenConversationInput {
    readonly trackKey: string;
    readonly namespace: string;
    /** The key of the track's ordering record. */
    readonly recordKey: string;
    /** The key of the track's delivery progress. */
    readonly progressKey: string;
    readonly orderingTrackTtlMs: number;
    readonly nowMs: number;
}

/**
 * Drops a session's conversation record that does not decode, with the copies held under it, and leaves its broken
 * record (`ALSessionBrokenConversation`) in `transaction`; a record that decodes, or is gone, is left as it is. It
 * decodes nothing it deletes: a slot that does not decode is deleted by its key, and a progress that does not decode
 * is deleted and reads as none, as one that ended does, so the break is told from 1.
 */
export async function writeALSessionBrokenConversation(
    transaction: Pick<ALAdmissionWorkWriteContext, 'read' | 'list' | 'remove' | 'setFence'>,
    input: WriteALSessionBrokenConversationInput
): Promise<void> {
    const { trackKey } = input;
    if ((await transaction.read(input.recordKey, decodeALInboundOrderingRecord))?.left === undefined) {
        return;
    }
    const prefix = toALInboundBufferedTrackPrefix(input.namespace, trackKey);
    const decodeSlot = toALAdmissionVerdictDecoder((value, key) =>
        decodeALInboundBufferedSnapshot(value, { trackKey, prefix, key })
    );
    const slots = await transaction.list(prefix, decodeSlot);
    const progress = await transaction.read(
        input.progressKey,
        toALAdmissionVerdictDecoder(decodeALInboundDeliveryProgress)
    );
    const dropped = toALSessionBrokenConversation({
        slots: slots.map((slot) =>
            slot.value.right ?? { seq: Number(slot.key.slice(prefix.length)), delivery: undefined }
        ),
        deliveryProgress: progress?.right,
        nowMs: input.nowMs
    });
    for (const seq of dropped.heldSeqs) {
        await transaction.remove(toALInboundBufferedSlot(input.namespace, trackKey, seq).key);
    }
    if (progress?.left !== undefined) {
        await transaction.remove(input.progressKey);
    }
    const endMs = computeALOrderingRecordEndMs(dropped.record, input.orderingTrackTtlMs);
    await transaction.setFence(input.recordKey, dropped.record, endMs);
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

/**
 * What one inbound store object tells the lanes over it of its commits to conversation records, each change with the
 * commit's number (`ALSessionConversationChange.commitNumber`).
 */
export class ALSessionConversationChanges {
    private readonly notifications = new SynchronousNotifications<ALSessionConversationChange>((error) =>
        console.error('Conversation change listener failed', error)
    );
    private commitNumber = 0;

    subscribe(listener: (change: ALSessionConversationChange) => void): Unsubscribe {
        return this.notifications.subscribe(listener);
    }

    /**
     * Taken inside a write once it read the rows it guards, so of two commits of one record the later, which read the
     * earlier's, takes the higher number: a write that read the same rows conflicts instead of committing.
     */
    takeCommitNumber(): number {
        this.commitNumber += 1;
        return this.commitNumber;
    }

    /** The conversation records commit `commitNumber` wrote among `mutations`. */
    publishWritten(commitNumber: number, mutations: readonly ALInboundAdmissionMutation[]): void {
        this.publish({ commitNumber, written: toALSessionWrittenConversations(mutations), removedTrackKeys: [] });
    }

    publish(change: ALSessionConversationChange | undefined): void {
        if (change !== undefined) {
            this.notifications.capture([change]).publish();
        }
    }
}

/** The newest change a lane was told of a track's record, and when, by the lane's count of changes told. */
interface ALSessionToldChange {
    readonly commitNumber: number;
    readonly toldAt: number;
}

/**
 * Which change of each track's record a lane was told last (`ALSessionConversationChange.commitNumber`), so an older one
 * told late is refused, and a read or list started at a count leaves a track told of since then alone.
 */
export class ALSessionToldChanges {
    private readonly told = new LatestRepository<string, ALSessionToldChange>();
    private count = 0;

    /** The count of changes told so far: a read started now compares against it. */
    getCount(): number {
        return this.count;
    }

    /** Whether `commitNumber` is newer than every change told of the track: if so, it is told now. */
    tellNewer(trackKey: string, commitNumber: number): boolean {
        const told = this.told.read(trackKey);
        if (told !== undefined && told.commitNumber >= commitNumber) {
            return false;
        }
        this.count += 1;
        this.told.set(trackKey, { commitNumber, toldAt: this.count });
        return true;
    }

    /** How many tracks it holds a change of: every track told since a list last dropped those the store no longer holds. */
    getTrackCount(): number {
        return this.told.size();
    }

    wasToldSince(trackKey: string, count: number): boolean {
        return (this.told.read(trackKey)?.toldAt ?? Number.NEGATIVE_INFINITY) > count;
    }

    /**
     * The tracks a list started at `count` dropped: those of `trackKeys` and of every change told that it did not
     * hold, but for those told of since. Their changes are forgotten, so one told later is new again.
     */
    forgetUnlisted(trackKeys: readonly string[], listed: ReadonlySet<string>, count: number): readonly string[] {
        const known = [...trackKeys, ...[...this.told.entriesView()].map(([trackKey]) => trackKey)];
        const dropped = known.filter((trackKey) => !listed.has(trackKey) && !this.wasToldSince(trackKey, count));
        dropped.forEach((trackKey) => this.told.delete(trackKey));
        return dropped;
    }
}
