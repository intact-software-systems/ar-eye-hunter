import type {
    AlmSevereArrival,
    AlmSevereMessageKind,
    AlmSevereOfferedMessage,
    AlmSeverePlayerRecord,
    AlmSevereReceivedCopy,
    AlmSevereRefusal,
    AlmSevereRunRecord,
    AlmSevereStream
} from './alm-severe-run-record.ts';

/**
 * What became of one offered message at one other player. Its age runs from when it was offered, whenever its page
 * admitted it. `arrived` is in time before the message's deadline, and late at it. A message that did not arrive is `missing` once its deadline is no later than the end of the record, or when
 * its send was not admitted; until then it `can-still-arrive`.
 */
export type AlmSevereDeliveryFate =
    | Readonly<{ kind: 'arrived'; ageMs: number; inTime: boolean; }>
    | Readonly<{ kind: 'missing'; trace: AlmSevereMissingTrace; }>
    | Readonly<{ kind: 'can-still-arrive'; }>;

/**
 * How far a missing message got. A copy the receiver's page took in counts before one it refused, and the first refusal
 * before a later one.
 */
export type AlmSevereMissingTrace =
    | Readonly<{ kind: 'never-admitted' | 'kept-back' | 'no-trace'; }>
    /** Below 0 when the message was refused after its own deadline. */
    | Readonly<{ kind: 'refused'; reason: string; beforeDeadlineMs: number; }>;

/** One offered message at one other player. It belongs to the phase and slot of its send time, wherever it arrived. */
export interface AlmSevereDelivery {
    readonly kind: AlmSevereMessageKind;
    readonly sender: string;
    readonly receiver: string;
    readonly sentAtEpochMs: number;
    readonly fate: AlmSevereDeliveryFate;
    /** Copies refused as duplicates, whenever the refusal was recorded, and copies handed over after the first. */
    readonly copiesReceivedTwice: number;
}

export interface AlmSevereRunDeliveries {
    readonly record: AlmSevereRunRecord;
    /** Every offered message for every player but its sender. */
    readonly deliveries: readonly AlmSevereDelivery[];
}

/** What one player got, by message id. */
interface PlayerReceipts {
    readonly player: AlmSeverePlayerRecord;
    readonly arrivals: ReadonlyMap<string, readonly AlmSevereArrival[]>;
    readonly refusedDuplicates: ReadonlyMap<string, readonly AlmSevereReceivedCopy[]>;
    readonly refusals: ReadonlyMap<string, readonly AlmSevereRefusal[]>;
    readonly keptBack: ReadonlySet<string>;
}

export function computeAlmSevereRunDeliveries(record: AlmSevereRunRecord): AlmSevereRunDeliveries {
    const receipts = record.players.map((player): PlayerReceipts => ({
        player,
        arrivals: Map.groupBy(player.arrivals, ({ messageId }) => messageId),
        refusedDuplicates: Map.groupBy(player.refusedDuplicates, ({ messageId }) => messageId),
        refusals: Map.groupBy(player.refusals, ({ messageId }) => messageId),
        keptBack: new Set(player.keptBack.map(({ messageId }) => messageId))
    }));
    return {
        record,
        deliveries: record.streams.flatMap((stream) =>
            receipts
                .filter(({ player }) => player.playerId !== stream.sender)
                .flatMap((receiver) =>
                    stream.offered.map((message) =>
                        computeDelivery(stream, message, {
                            receiver,
                            recordEndsAtEpochMs: record.phases.tail.endsAtEpochMs
                        })
                    )
                )
        )
    };
}

function computeDelivery(
    stream: AlmSevereStream,
    { sentAtEpochMs, outcome }: AlmSevereOfferedMessage,
    { receiver, recordEndsAtEpochMs }: Readonly<{ receiver: PlayerReceipts; recordEndsAtEpochMs: number; }>
): AlmSevereDelivery {
    const delivery = { kind: stream.kind, sender: stream.sender, receiver: receiver.player.playerId, sentAtEpochMs };
    if (outcome.kind === 'not-admitted') {
        return { ...delivery, fate: { kind: 'missing', trace: { kind: 'never-admitted' } }, copiesReceivedTwice: 0 };
    }
    const arrivals = receiver.arrivals.get(outcome.messageId) ?? [];
    const refused = receiver.refusedDuplicates.get(outcome.messageId) ?? [];
    const deadlineAtEpochMs = outcome.deadlineAtEpochMs ?? Infinity;
    const copiesReceivedTwice = refused.length + Math.max(0, arrivals.length - 1);
    if (arrivals.length === 0) {
        const fate: AlmSevereDeliveryFate = deadlineAtEpochMs > recordEndsAtEpochMs
            ? { kind: 'can-still-arrive' }
            : { kind: 'missing', trace: resolveMissingTrace(receiver, outcome.messageId, deadlineAtEpochMs) };
        return { ...delivery, fate, copiesReceivedTwice };
    }
    const arrivedAtEpochMs = Math.min(...arrivals.map(({ atEpochMs }) => atEpochMs));
    return {
        ...delivery,
        fate: {
            kind: 'arrived',
            ageMs: arrivedAtEpochMs - sentAtEpochMs,
            inTime: arrivedAtEpochMs < deadlineAtEpochMs
        },
        copiesReceivedTwice
    };
}

/** A page refuses a copy as a duplicate only of a message it took in. */
function resolveMissingTrace(
    { keptBack, refusedDuplicates, refusals }: PlayerReceipts,
    messageId: string,
    deadlineAtEpochMs: number
): AlmSevereMissingTrace {
    if (keptBack.has(messageId) || refusedDuplicates.has(messageId)) {
        return { kind: 'kept-back' };
    }
    const [refusal] = refusals.get(messageId) ?? [];
    return refusal === undefined
        ? { kind: 'no-trace' }
        : { kind: 'refused', reason: refusal.reason, beforeDeadlineMs: deadlineAtEpochMs - refusal.atEpochMs };
}
