import type { ALDeliveryCarrier } from '../../al-contracts/al-control-value-codec.ts';
import { EntityStatus, NOT_COMPLETED_RETRYABLE_STATUSES } from '../../queuebox/ResourceEntry.ts';
import { jsonEquals } from '../../repository/state-utils.ts';
import { toError } from '../../resilience/to-error.ts';
import type { ALAdmissionBackend } from '../al-admission-backend.ts';
import { ALAdmissionCorruptionError } from '../al-admission-decoder.ts';
import type {
    ALAdmissionReadSession,
    ALAdmissionWorkBackend,
    ALAdmissionWorkWriteContext
} from '../al-admission-work-backend.ts';
import {
    computeALInboundWaitedSeq,
    isALInboundDeliveryOwedBelow,
    isALInboundDeliveryReaching,
    type ALInboundDeliveryPosition
} from './admission/al-inbound-delivery-progress.ts';
import {
    computeALInboundSlotScan,
    toALInboundListedSlots,
    type ALInboundSlotRange,
    type ALOrderingObserver
} from './admission/resolve-al-ordering-observer-role.ts';
import {
    assertALInboundDeliveryOwner,
    decodeALInboundBufferedSnapshot,
    decodeALInboundDeliveryProgress,
    decodeALInboundOrderingSnapshot,
    readALInboundBufferedMessage,
    toALInboundBufferedSlot,
    toALInboundBufferedTrackPrefix,
    type ALInboundOrderedDeliverySnapshot,
    type ALInboundResolvedDeliverySnapshot,
    type ALStoredInboundBufferedSnapshot
} from './al-inbound-ordering-validation.ts';
import {
    decodeALInboundWorkEntry,
    toALInboundWorkKey,
    type ALInboundDurableEffectWrite
} from './al-inbound-work-entry.ts';
import { readALSessionUntoldWait } from './session-conversation/al-session-conversation-read.ts';

/** The ends of a delivery row no attempt follows: the attempts ran out, or one ended unretryable. */
const AL_INBOUND_UNFINISHED_STATUSES: ReadonlySet<EntityStatus> = new Set([
    EntityStatus.FAILED,
    EntityStatus.NON_RETRYABLE
]);

/** A delivery on its track, and which tracks the runtime reading it observes. */
interface ALInboundOrderedDeliveryInput {
    readonly trackKey: string;
    readonly seq: number;
    readonly observer: ALOrderingObserver;
}

export interface ALInboundOrderedDeliveryRead {
    readonly completedThrough: number;
    readonly predecessor: ALInboundDeliveryPredecessor | undefined;
}

/**
 * What a delivery waits on: a delivery row still to run (`effect`), a session's predecessor whose delivery ended for good
 * (`unfinished`), told in its place before the delivery goes on, or nothing this track can order (`resync-required`).
 */
export type ALInboundDeliveryPredecessor =
    | { readonly kind: 'effect'; }
    | ALInboundUnfinishedPredecessor
    | { readonly kind: 'resync-required'; };

/** A session's predecessor whose delivery row ended for good: its slot's track and sequence, and the row it names. */
export interface ALInboundUnfinishedPredecessor {
    readonly kind: 'unfinished';
    readonly trackKey: string;
    readonly seq: number;
    readonly effectId: string;
}

/** The delivery row a track's slot names, and the carrier whose lane claims it. */
export interface ALInboundOrderedSuccessor {
    readonly effectId: string;
    readonly carrier: ALDeliveryCarrier;
}

export namespace ALInboundDurableEffectStore {
    export interface Dependencies {
        readonly backend: ALAdmissionWorkBackend;
        readonly namespace: string;
    }
}

/** Admission writes work atomically; the work port alone owns reservations and retry state. */
export class ALInboundDurableEffectStore {
    private readonly backend: ALAdmissionWorkBackend;
    private readonly namespace: string;

    constructor(dependencies: ALInboundDurableEffectStore.Dependencies) {
        this.backend = dependencies.backend;
        this.namespace = dependencies.namespace;
    }

    /**
     * A delivery waits on the slot after the completed progress when one exists. Without one, it waits on its own
     * slot's predecessor: `seq - 1`, or the prior its admission read past an omission or at an entry, so the sequences
     * between that predecessor and `beforeSeq` were never this session's to deliver. Once that predecessor completed, or
     * once the WS server's track passed one with no stored slot (`readOrderingPredecessor`), it waits on a delivery still
     * owed between the progress and `beforeSeq` (`isALInboundDeliveryOwedBelow`).
     */
    async readOrderedDelivery(
        trackKey: string,
        beforeSeq: number,
        observer: ALOrderingObserver
    ): Promise<ALInboundOrderedDeliveryRead> {
        return await this.backend.readWithin(async (session): Promise<ALInboundOrderedDeliveryRead> => {
            const progress = await session.read(
                `${this.namespace}:delivered:${trackKey}`,
                decodeALInboundDeliveryProgress
            );
            if (progress === undefined) {
                return { completedThrough: 0, predecessor: { kind: 'resync-required' } };
            }
            const completedThrough = progress.completedThrough;
            if (beforeSeq <= completedThrough + 1) {
                return { completedThrough, predecessor: undefined };
            }
            const next = await this.readSlotMessage(
                session,
                await this.readSlot(session, trackKey, completedThrough + 1)
            );
            return {
                completedThrough,
                predecessor: next === undefined
                    ? await this.readOwnPredecessor(session, { trackKey, seq: beforeSeq, observer, completedThrough })
                    : await this.readDeliveryPredecessor(session, next, observer)
            };
        });
    }

    /**
     * What the delivery at `delivery.seq` waits on when no slot follows the completed progress; `undefined` for nothing.
     * The WS server asks first for a delivery still owed below it, which the lowest slots above the progress answer in a
     * few reads; the sequence its own slot waits on can lie far below it.
     */
    private async readOwnPredecessor(
        session: ALAdmissionReadSession,
        delivery: ALInboundOrderedDeliveryInput & ALInboundDeliveryPosition
    ): Promise<ALInboundDeliveryPredecessor | undefined> {
        const owedFirst = delivery.observer === 'every-track';
        const owed = owedFirst ? await this.readOwedPredecessor(session, delivery) : undefined;
        if (owed !== undefined) {
            return owed;
        }
        const own = await this.readSlot(session, delivery.trackKey, delivery.seq);
        const predecessorSeq = own === undefined
            ? delivery.seq - 1
            : computeALInboundWaitedSeq(own.plan.orderingRuntime, delivery.seq);
        if (predecessorSeq > delivery.completedThrough) {
            const waitedSlot = { ...delivery, seq: predecessorSeq };
            const predecessor = await this.readReachingSlotMessage(session, waitedSlot);
            const waited = predecessor === undefined
                ? await this.readOrderingPredecessor(session, waitedSlot)
                : await this.readDeliveryPredecessor(session, predecessor, delivery.observer);
            if (waited !== undefined) {
                return waited;
            }
        }
        if (owedFirst) {
            return undefined;
        }
        const untoldKey = `${this.namespace}:ordering:${delivery.trackKey}`;
        return await this.readOwedPredecessor(session, delivery) ??
            await readALSessionUntoldWait(session, untoldKey, delivery);
    }

    private async readOwedPredecessor(
        session: ALAdmissionReadSession,
        delivery: ALInboundOrderedDeliveryInput & ALInboundDeliveryPosition
    ): Promise<ALInboundDeliveryPredecessor | undefined> {
        const owed = await this.readOwedSlotMessageBelow(session, delivery);
        return owed === undefined ? undefined : await this.readDeliveryPredecessor(session, owed, delivery.observer);
    }

    /**
     * The delivery row the track's slot after `completedThrough` names, and that slot's carrier. Where no slot stands
     * there, the WS server's next delivery is the lowest slot its track's position passed: a copy released past a
     * sequence with no stored slot (D1106), which no slot after the progress names.
     */
    async readOrderedSuccessor(
        trackKey: string,
        completedThrough: number,
        observer: ALOrderingObserver
    ): Promise<ALInboundOrderedSuccessor | undefined> {
        return await this.backend.readWithin(async (session) => {
            const next = await this.readSlot(session, trackKey, completedThrough + 1) ??
                (observer === 'every-track'
                    ? await this.readPassedSlotAbove(session, { trackKey, completedThrough, observer })
                    : undefined);
            return next?.delivery === undefined
                ? undefined
                : { effectId: next.delivery.effectId, carrier: next.carrier };
        });
    }

    /** The lowest slot above `completedThrough` that the track's position passed; none to read while it passed none. */
    private async readPassedSlotAbove(
        session: ALAdmissionReadSession,
        range: Omit<ALInboundSlotRange, 'beforeSeq'>
    ): Promise<ALStoredInboundBufferedSnapshot | undefined> {
        const ordering = await session.read(
            `${this.namespace}:ordering:${range.trackKey}`,
            decodeALInboundOrderingSnapshot
        );
        const passedThrough = ordering?.lastContiguousSeq ?? range.completedThrough;
        return await this.findSlotAbove(session, { ...range, beforeSeq: passedThrough + 1 }, async (slot) => slot);
    }

    /**
     * The first slot that `find` answers for, with its answer, in the order `computeALInboundSlotScan` gives: point reads
     * of the first sequences above the progress at the WS server, then the track's listed slots where it needs them.
     */
    private async findSlotAbove<T>(
        session: ALAdmissionReadSession,
        range: ALInboundSlotRange,
        find: (slot: ALStoredInboundBufferedSnapshot) => Promise<T | undefined>
    ): Promise<T | undefined> {
        const scan = computeALInboundSlotScan(range);
        for (const seq of scan.pointReadSeqs) {
            const slot = await this.readSlot(session, range.trackKey, seq);
            const found = slot === undefined ? undefined : await find(slot);
            if (found !== undefined) {
                return found;
            }
        }
        const listed = scan.lists ? toALInboundListedSlots(await this.readSlots(session, range.trackKey), range) : [];
        for (const slot of listed) {
            const found = await find(slot);
            if (found !== undefined) {
                return found;
            }
        }
        return undefined;
    }

    private async readSlot(
        session: ALAdmissionReadSession,
        trackKey: string,
        seq: number
    ): Promise<ALStoredInboundBufferedSnapshot | undefined> {
        const slot = toALInboundBufferedSlot(this.namespace, trackKey, seq);
        return await session.read(slot.key, (value) => decodeALInboundBufferedSnapshot(value, slot));
    }

    /**
     * The message of the slot whose completed delivery reaches `seq`: its own slot, read by its key, or when that is
     * absent, or left with its message during the read, one whose reach a bounded hold extended past it, found among
     * the track's slots.
     */
    private async readReachingSlotMessage(
        session: ALAdmissionReadSession,
        waited: ALInboundOrderedDeliveryInput & ALInboundDeliveryPosition
    ): Promise<ALInboundResolvedDeliverySnapshot | undefined> {
        const own = await this.readSlotMessage(session, await this.readSlot(session, waited.trackKey, waited.seq));
        if (own !== undefined) {
            return own;
        }
        const reaching = await this.findSlotAbove(
            session,
            { ...waited, beforeSeq: waited.seq },
            async (slot) => isALInboundDeliveryReaching(slot, waited.seq) ? slot : undefined
        );
        return await this.readSlotMessage(session, reaching);
    }

    /**
     * The message of a slot whose delivery the one at `delivery.seq` follows (`isALInboundDeliveryOwedBelow`), past any
     * that expired with its message during the read.
     */
    private async readOwedSlotMessageBelow(
        session: ALAdmissionReadSession,
        delivery: ALInboundOrderedDeliveryInput & ALInboundDeliveryPosition
    ): Promise<ALInboundResolvedDeliverySnapshot | undefined> {
        return await this.findSlotAbove(
            session,
            { ...delivery, beforeSeq: delivery.seq },
            async (slot) =>
                isALInboundDeliveryOwedBelow(slot, delivery) ? await this.readSlotMessage(session, slot) : undefined
        );
    }

    private async readSlots(
        session: ALAdmissionReadSession,
        trackKey: string
    ): Promise<readonly ALStoredInboundBufferedSnapshot[]> {
        const prefix = toALInboundBufferedTrackPrefix(this.namespace, trackKey);
        const slots = await session.list(
            prefix,
            (value, key) => decodeALInboundBufferedSnapshot(value, { trackKey, prefix, key })
        );
        return slots.map((slot) => slot.value);
    }

    /** The slot's message, or `undefined` for no slot: none was read, or it expired with its message meanwhile. */
    private async readSlotMessage(
        session: ALAdmissionReadSession,
        stored: ALStoredInboundBufferedSnapshot | undefined
    ): Promise<ALInboundResolvedDeliverySnapshot | undefined> {
        return stored === undefined
            ? undefined
            : await readALInboundBufferedMessage({
                database: session,
                backend: this.backend,
                namespace: this.namespace,
                stored
            });
    }

    /**
     * What a delivery waits on when the sequence it waits on, `waited.seq`, has no stored slot: that sequence while the
     * track has not reached it. Once the track passed it, no delivery will complete it: a newer message of its key
     * deleted it, or it expired. Either observer steps over it (`undefined`, D1106), a session once it told its app of
     * it (`readALSessionUntoldWait`); either is answered `resync-required` once the track itself is gone.
     */
    private async readOrderingPredecessor(
        database: Pick<ALAdmissionBackend, 'read'>,
        waited: ALInboundOrderedDeliveryInput
    ): Promise<ALInboundDeliveryPredecessor | undefined> {
        const ordering = await database.read(
            `${this.namespace}:ordering:${waited.trackKey}`,
            decodeALInboundOrderingSnapshot
        );
        if (ordering === undefined) {
            return { kind: 'resync-required' };
        }
        return ordering.lastContiguousSeq < waited.seq ? { kind: 'effect' } : undefined;
    }

    /**
     * What the delivery after a slot waits on, by the row the slot names: that row while it may still run. A session
     * cannot tell why a delivery ended for good, nor whether its app received the copy, so a row `FAILED` or
     * `NON_RETRYABLE` is `unfinished`, its copy told in its place by its status alone, as when the tab that held its last
     * attempt died; and a row gone while its slot lives is waited on, as the look tells the copy once its slot ends.
     */
    private async readDeliveryPredecessor(
        session: ALAdmissionReadSession,
        snapshot: ALInboundOrderedDeliverySnapshot,
        observer: ALOrderingObserver
    ): Promise<ALInboundDeliveryPredecessor> {
        if (snapshot.delivery === undefined) {
            return { kind: 'effect' };
        }
        const { effectId } = snapshot.delivery;
        const entry = await session.readWork(toALInboundWorkKey(this.namespace, effectId));
        const addressed = observer === 'addressed';
        if (entry === undefined) {
            return { kind: addressed ? 'effect' : 'resync-required' };
        }
        if (addressed && AL_INBOUND_UNFINISHED_STATUSES.has(entry.status)) {
            return { kind: 'unfinished', trackKey: snapshot.trackKey, seq: snapshot.seq, effectId };
        }
        if (!NOT_COMPLETED_RETRYABLE_STATUSES.has(entry.status) && entry.status !== EntityStatus.COMPLETED) {
            return { kind: 'resync-required' };
        }
        const effect = decodeALInboundWorkEntry(entry, this.namespace);
        try {
            assertALInboundDeliveryOwner(effect.payload, snapshot);
        }
        catch (error) {
            throw new ALAdmissionCorruptionError(JSON.stringify(entry.key), toError(error));
        }
        return { kind: NOT_COMPLETED_RETRYABLE_STATUSES.has(entry.status) ? 'effect' : 'resync-required' };
    }

    async persistEffect(tx: ALAdmissionWorkWriteContext, effect: ALInboundDurableEffectWrite): Promise<void> {
        const existing = await tx.readWork(effect.entry.key);
        if (existing !== undefined) {
            const stored = decodeALInboundWorkEntry(existing, this.namespace);
            if (!jsonEquals(stored.payload, effect.payload)) {
                throw new ALAdmissionCorruptionError(
                    JSON.stringify(effect.entry.key),
                    new TypeError('Stored inbound work differs from its computed identity')
                );
            }
            return;
        }
        tx.writeWork(effect.entry);
    }
}
