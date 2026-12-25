import type {
    AlmSevereJudgedPhaseName,
    AlmSevereMessageKind,
    AlmSevereRunRecord,
    AlmSevereStream,
    AlmSevereTimeSpan
} from './alm-severe-run-record.ts';
import { computeAlmSevereAge, type AlmSevereAge } from './compute-alm-severe-age.ts';
import type { AlmSevereDelivery, AlmSevereRunDeliveries } from './compute-alm-severe-deliveries.ts';
import { computeAlmSevereMissingMeasure, type AlmSevereMissingMeasure } from './compute-alm-severe-missing-measure.ts';
import { computeAlmSevereShare, type AlmSevereShare } from './compute-alm-severe-share.ts';
import { computeAlmSevereDueTimes, isInAlmSevereSpan } from './compute-alm-severe-slots.ts';

export const ALM_SEVERE_JUDGED_PHASES: readonly AlmSevereJudgedPhaseName[] = ['settled', 'bad', 'recovery'];

/** The messages one player sent another in one phase, by send time; one sent in the judging tail is in none. */
export interface AlmSevereDeliveryMeasure {
    readonly phase: AlmSevereJudgedPhaseName;
    readonly kind: AlmSevereMessageKind;
    readonly sender: string;
    readonly receiver: string;
    readonly scheduled: number;
    /** A message due just before the phase and sent in it counts here and not in `scheduled`, so this can be more. */
    readonly offered: number;
    readonly arrived: number;
    /** Before the message's own deadline; every arrival of a message without one. */
    readonly arrivedInTime: number;
    /** While this is above 0 the shares are floors. */
    readonly canStillArrive: number;
    /** With the arrived and those that can still arrive, every offered message. */
    readonly missing: AlmSevereMissingMeasure;
    readonly arrivedOverOffered: AlmSevereShare;
    readonly inTimeOverOffered: AlmSevereShare;
    readonly inTimeOverScheduled: AlmSevereShare;
    readonly copiesReceivedTwice: number;
    /** Of every message that arrived, the late ones too, from when it was offered. */
    readonly ageMs: AlmSevereAge;
}

export interface AlmSevereChargedRetryMeasure {
    readonly phase: AlmSevereJudgedPhaseName;
    readonly kind: AlmSevereMessageKind;
    readonly sender: string;
    readonly retriesCharged: number;
}

export function computeAlmSevereDeliveryMeasures(
    { record, deliveries }: AlmSevereRunDeliveries
): readonly AlmSevereDeliveryMeasure[] {
    return ALM_SEVERE_JUDGED_PHASES.flatMap((phase) =>
        record.streams.flatMap((stream) => {
            const scheduled = computeAlmSevereDueTimes(stream.schedule, record.phases[phase]).length;
            const sent = deliveries.filter(({ kind, sender, sentAtEpochMs }) =>
                kind === stream.kind && sender === stream.sender &&
                isInAlmSevereSpan(sentAtEpochMs, record.phases[phase])
            );
            return record.players
                .filter(({ playerId }) => playerId !== stream.sender)
                .map(({ playerId }) => ({
                    phase,
                    kind: stream.kind,
                    sender: stream.sender,
                    receiver: playerId,
                    ...computeFigures(scheduled, sent.filter(({ receiver }) => receiver === playerId), record.stalls)
                }));
        })
    );
}

function computeFigures(
    scheduled: number,
    deliveries: readonly AlmSevereDelivery[],
    stalls: readonly AlmSevereTimeSpan[]
): Omit<AlmSevereDeliveryMeasure, 'phase' | 'kind' | 'sender' | 'receiver'> {
    const offered = deliveries.length;
    const arrivals = deliveries.flatMap(({ fate }) => fate.kind === 'arrived' ? [fate] : []);
    const arrivedInTime = arrivals.filter(({ inTime }) => inTime).length;
    return {
        scheduled,
        offered,
        arrived: arrivals.length,
        arrivedInTime,
        canStillArrive: deliveries.filter(({ fate }) => fate.kind === 'can-still-arrive').length,
        missing: computeAlmSevereMissingMeasure(deliveries, stalls),
        arrivedOverOffered: computeAlmSevereShare(arrivals.length, offered),
        inTimeOverOffered: computeAlmSevereShare(arrivedInTime, offered),
        inTimeOverScheduled: computeAlmSevereShare(arrivedInTime, scheduled),
        copiesReceivedTwice: deliveries.reduce((sum, delivery) => sum + delivery.copiesReceivedTwice, 0),
        ageMs: computeAlmSevereAge(arrivals.map(({ ageMs }) => ageMs))
    };
}

/**
 * Of a sender alone: a retry is one decision, whichever players it was for. It is charged when its receipt wait ends, and
 * a page whose channel is full then holds the copy back, so a retry charged is no copy sent.
 */
export function computeAlmSevereChargedRetryMeasures(
    record: AlmSevereRunRecord
): readonly AlmSevereChargedRetryMeasure[] {
    return ALM_SEVERE_JUDGED_PHASES.flatMap((phase) =>
        record.streams.map((stream) => ({
            phase,
            kind: stream.kind,
            sender: stream.sender,
            retriesCharged: computeChargedRetries(stream, phase, record)
        }))
    );
}

function computeChargedRetries(
    stream: AlmSevereStream,
    phase: AlmSevereJudgedPhaseName,
    record: AlmSevereRunRecord
): number {
    return stream.offered
        .filter(({ sentAtEpochMs }) => isInAlmSevereSpan(sentAtEpochMs, record.phases[phase]))
        .reduce(
            (sum, { outcome }) => sum + (outcome.kind === 'admitted' ? outcome.retriesCharged : 0),
            0
        );
}
