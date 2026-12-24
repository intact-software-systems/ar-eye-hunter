import type { AlmSevereSchedule, AlmSevereStream, AlmSevereTimeSpan } from './alm-severe-run-record.ts';

export const ALM_SEVERE_SLOT_MS = 1000;

/** How long before its due time a message may leave and still be the one that was due, in intervals. */
const EARLIEST_OFFER_INTERVALS = 0.5;

export function isInAlmSevereSpan(atEpochMs: number, span: AlmSevereTimeSpan): boolean {
    return atEpochMs >= span.startsAtEpochMs && atEpochMs < span.endsAtEpochMs;
}

/** The whole seconds of the span, counted from its start. A last one that the span cuts short is left out. */
export function computeAlmSevereSlots(span: AlmSevereTimeSpan): readonly AlmSevereTimeSpan[] {
    const count = Math.max(0, Math.floor((span.endsAtEpochMs - span.startsAtEpochMs) / ALM_SEVERE_SLOT_MS));
    return Array.from({ length: count }, (_, index) => {
        const startsAtEpochMs = span.startsAtEpochMs + index * ALM_SEVERE_SLOT_MS;
        return { startsAtEpochMs, endsAtEpochMs: startsAtEpochMs + ALM_SEVERE_SLOT_MS };
    });
}

/** When the messages of the schedule were due within the span. */
export function computeAlmSevereDueTimes(schedule: AlmSevereSchedule, span: AlmSevereTimeSpan): readonly number[] {
    const { startsAtEpochMs, endsAtEpochMs, intervalMs } = schedule;
    const toPlace = (epochMs: number): number => Math.max(0, Math.ceil((epochMs - startsAtEpochMs) / intervalMs));
    const first = toPlace(span.startsAtEpochMs);
    const end = toPlace(Math.min(span.endsAtEpochMs, endsAtEpochMs));
    return Array.from(
        { length: Math.max(0, end - first) },
        (_, index) => startsAtEpochMs + (first + index) * intervalMs
    );
}

/**
 * Whether a message due in the slot was not offered: none left from half an interval before it was due until a whole one
 * after. The loop pauses one interval after each send returns, so its sends drift behind the schedule even on a good
 * network, and a slot now and then has none of its own; held to its slot or its sequence number, a healthy stream would
 * miss messages. The last one due is looked for that much earlier, because the loop ends before a late one could leave.
 */
export function hasAlmSevereUnofferedMessage(stream: AlmSevereStream, slot: AlmSevereTimeSpan): boolean {
    const { intervalMs, endsAtEpochMs } = stream.schedule;
    return computeAlmSevereDueTimes(stream.schedule, slot).some((dueAtEpochMs) => {
        const latest = Math.min(dueAtEpochMs + intervalMs, endsAtEpochMs);
        const window: AlmSevereTimeSpan = {
            startsAtEpochMs: latest - (1 + EARLIEST_OFFER_INTERVALS) * intervalMs,
            endsAtEpochMs: latest
        };
        return !stream.offered.some(({ sentAtEpochMs }) => isInAlmSevereSpan(sentAtEpochMs, window));
    });
}
