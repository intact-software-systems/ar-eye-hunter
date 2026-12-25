import type { AlmSevereMessageKind, AlmSevereRunRecord, AlmSevereTimeSpan } from './alm-severe-run-record.ts';
import { computeAlmSevereAge } from './compute-alm-severe-age.ts';
import type { AlmSevereDelivery, AlmSevereRunDeliveries } from './compute-alm-severe-deliveries.ts';
import { computeAlmSevereSlots, hasAlmSevereUnofferedMessage, isInAlmSevereSpan } from './compute-alm-severe-slots.ts';

/**
 * To the start of the first ten normal slots in a row that end within the recovery phase. `not-recovered` says there
 * are none, and `not-judged` that a message still under way could change that, or that nothing arrived while settled.
 */
export type AlmSevereTimeUntilNormal =
    | Readonly<{ kind: 'back-to-normal'; afterMs: number; }>
    | Readonly<{ kind: 'not-recovered' | 'not-judged'; }>;

/** The messages of one kind for one player, from every sender together. */
export interface AlmSevereReceiverStream {
    readonly receiver: string;
    readonly kind: AlmSevereMessageKind;
}

export interface AlmSevereReceiverTimeUntilNormal extends AlmSevereReceiverStream {
    /** The rule adds its tolerance to this. */
    readonly settledMedianMs: number | 'nothing-to-count';
    readonly untilNormal: AlmSevereTimeUntilNormal;
}

/** `silent` is a slot in which nothing left and no publisher missed a message that was due. */
type SlotState = 'normal' | 'not-normal' | 'not-judged' | 'silent';

interface JudgedSlot extends AlmSevereTimeSpan {
    readonly state: SlotState;
}

const NORMAL_SLOTS_IN_A_ROW = 10;
/**
 * How far above the settled median a slot's median age may be. The settled 95th percentile is no reference: over ws
 * a healthy network has a tail, which on the in-memory API was so long that 100 ms more on each message stayed within
 * it. What the tolerance gives up is a lasting delay of less than about 50 ms, which reads as normal.
 */
export const ALM_SEVERE_NORMAL_TOLERANCE_MS = 50;

/** Each kind and player that another player publishes to. */
export function toAlmSevereReceiverStreams(record: AlmSevereRunRecord): readonly AlmSevereReceiverStream[] {
    return (['live', 'command'] as const).flatMap((kind) =>
        record.players
            .filter(({ playerId }) =>
                record.streams.some((stream) => stream.kind === kind && stream.sender !== playerId)
            )
            .map(({ playerId }) => ({ receiver: playerId, kind }))
    );
}

/**
 * From the instant and in slots counted from it. A silent slot neither counts towards the ten nor breaks the row: the
 * publisher's pace leaves one now and then on a good network, and it has no median to judge.
 */
export function computeAlmSevereReceiverTimeUntilNormal(
    run: AlmSevereRunDeliveries,
    receiverStream: AlmSevereReceiverStream,
    fromEpochMs: number
): AlmSevereReceiverTimeUntilNormal {
    const { phases } = run.record;
    const received = run.deliveries.filter(({ kind, receiver }) =>
        kind === receiverStream.kind && receiver === receiverStream.receiver
    );
    const settled = computeAlmSevereAge(toAgesMs(resolveSent(received, phases.settled)));
    if (settled.kind === 'no-samples') {
        return { ...receiverStream, settledMedianMs: 'nothing-to-count', untilNormal: { kind: 'not-judged' } };
    }
    const normalUpToMs = settled.median + ALM_SEVERE_NORMAL_TOLERANCE_MS;
    const slots = computeAlmSevereSlots({
        startsAtEpochMs: fromEpochMs,
        endsAtEpochMs: phases.recovery.endsAtEpochMs
    }).map((slot): JudgedSlot => {
        const sent = resolveSent(received, slot);
        if (hasSilencedPublisher(run.record, receiverStream, slot)) {
            return { ...slot, state: 'not-normal' };
        }
        return { ...slot, state: sent.length === 0 ? 'silent' : computeSentSlotState(sent, normalUpToMs) };
    });
    return {
        ...receiverStream,
        settledMedianMs: settled.median,
        untilNormal: computeTimeUntilNormal(slots, fromEpochMs)
    };
}

/** That of the slowest receiver: none is slower than one that did not recover. */
export function computeAlmSevereSlowestTimeUntilNormal(
    receivers: readonly AlmSevereTimeUntilNormal[]
): AlmSevereTimeUntilNormal {
    if (receivers.some(({ kind }) => kind === 'not-recovered')) {
        return { kind: 'not-recovered' };
    }
    const times = receivers.flatMap((receiver) => receiver.kind === 'back-to-normal' ? [receiver.afterMs] : []);
    return times.length === 0 || times.length < receivers.length
        ? { kind: 'not-judged' }
        : { kind: 'back-to-normal', afterMs: Math.max(...times) };
}

function computeTimeUntilNormal(slots: readonly JudgedSlot[], fromEpochMs: number): AlmSevereTimeUntilNormal {
    const counted = slots.filter(({ state }) => state !== 'silent');
    const row = counted
        .map((_, index) => counted.slice(index, index + NORMAL_SLOTS_IN_A_ROW))
        .find((candidate) =>
            candidate.length === NORMAL_SLOTS_IN_A_ROW && candidate.every(({ state }) => state !== 'not-normal')
        );
    if (row === undefined) {
        return { kind: 'not-recovered' };
    }
    return row.every(({ state }) => state === 'normal')
        ? { kind: 'back-to-normal', afterMs: row[0].startsAtEpochMs - fromEpochMs }
        : { kind: 'not-judged' };
}

function computeSentSlotState(sent: readonly AlmSevereDelivery[], normalUpToMs: number): SlotState {
    if (sent.some(({ fate }) => fate.kind === 'missing')) {
        return 'not-normal';
    }
    if (sent.some(({ fate }) => fate.kind === 'can-still-arrive')) {
        return 'not-judged';
    }
    const age = computeAlmSevereAge(toAgesMs(sent));
    return age.kind === 'recorded' && age.median <= normalUpToMs ? 'normal' : 'not-normal';
}

/**
 * Whether a publisher sent the receiver nothing in the slot though a message was due: what another publisher sent does
 * not make up for it. One late message of a publisher that sent others in the slot is its loop's pace, not silence.
 */
function hasSilencedPublisher(
    record: AlmSevereRunRecord,
    { receiver, kind }: AlmSevereReceiverStream,
    slot: AlmSevereTimeSpan
): boolean {
    return record.streams.some((stream) =>
        stream.kind === kind && stream.sender !== receiver &&
        !stream.offered.some(({ sentAtEpochMs }) => isInAlmSevereSpan(sentAtEpochMs, slot)) &&
        hasAlmSevereUnofferedMessage(stream, slot)
    );
}

function resolveSent(deliveries: readonly AlmSevereDelivery[], span: AlmSevereTimeSpan): readonly AlmSevereDelivery[] {
    return deliveries.filter(({ sentAtEpochMs }) => isInAlmSevereSpan(sentAtEpochMs, span));
}

function toAgesMs(deliveries: readonly AlmSevereDelivery[]): readonly number[] {
    return deliveries.flatMap(({ fate }) => fate.kind === 'arrived' ? [fate.ageMs] : []);
}
