import type { AlmSevereRunRecord } from '../measures/alm-severe-run-record.ts';
import { ALM_SEVERE_JUDGED_PHASES } from '../measures/compute-alm-severe-delivery-measures.ts';
import type { AlmSevereLinkEstimateReading } from './alm-severe-run-evidence.ts';
import { ALM_SEVERE_PLAYER_ROLES } from './create-alm-severe-stream-recipes.ts';

type Carrier = 'rtc' | 'ws';
type Count = number | 'not-measured';

/** Messages whose last receipt wait ran out on a carrier, as the pages' own counters tell them. */
export interface AlmSevereSpentReceipts {
    /** By the phase in which the wait ran out; `not-measured` where the pages' counts do not settle it. */
    readonly phases: readonly (Readonly<{ phase: AlmSevereLinkEstimateReading['phase']; }> & CountByCarrier)[];
    /** A lowest number, since a page counts such messages and does not name them, while no publisher relays for another. */
    readonly reachedEveryReceiverAtLeast: Count;
}

type CountByCarrier = Readonly<Record<Carrier, Count>>;
type PageReadings = readonly (AlmSevereLinkEstimateReading | undefined)[];

export function computeAlmSevereSpentReceipts(
    readings: readonly AlmSevereLinkEstimateReading[],
    record: AlmSevereRunRecord
): AlmSevereSpentReceipts {
    const pages = ALM_SEVERE_PLAYER_ROLES.map((playerId) => {
        const ofPage = ALM_SEVERE_JUDGED_PHASES.map((phase) =>
            readings.find((reading) => reading.phase === phase && reading.playerId === playerId)
        );
        const connects = computeLaterConnects(record, playerId);
        return {
            playerId,
            rtc: computePageCounts(ofPage, connects, 'rtc'),
            ws: computePageCounts(ofPage, connects, 'ws')
        };
    });
    // A message that ran out on rtc and then on ws is in both counts of its page.
    const messages = pages.map(({ playerId, rtc, ws }) => {
        const count = computeHigher(sumCounts(rtc), sumCounts(ws));
        const sends = record.streams.some(({ sender }) => sender === playerId);
        // A page that sends nothing counts only what it relays, and its sender may have counted that too.
        return sends || count === 0 ? count : 'not-measured';
    });
    const total = sumCounts(messages);
    return {
        phases: ALM_SEVERE_JUDGED_PHASES.map((phase, index) => ({
            phase,
            rtc: sumCounts(pages.map(({ rtc }) => rtc[index])),
            ws: sumCounts(pages.map(({ ws }) => ws[index]))
        })),
        reachedEveryReceiverAtLeast: total === 'not-measured'
            ? total
            : Math.max(0, total - countCommandsNotEverywhere(record))
    };
}

/** When the page connected anew, after the connection it formed the room with. */
function computeLaterConnects({ players, phases }: AlmSevereRunRecord, playerId: string): readonly number[] {
    const connected = players.find((player) => player.playerId === playerId)?.connected ?? [];
    return connected.map(({ startsAtEpochMs }) => startsAtEpochMs)
        .filter((startsAtEpochMs) => startsAtEpochMs > phases.settled.startsAtEpochMs);
}

/**
 * What the page counted in each phase. It counts from its last connect, so one within a phase hides what was before,
 * unless the page had no connection as the phase began.
 */
function computePageCounts(
    readings: PageReadings,
    laterConnects: readonly number[],
    carrier: Carrier
): readonly Count[] {
    return readings.map((reading, index) => {
        const count = readCount(reading, carrier);
        const previous = readings[index - 1];
        const connects = laterConnects.filter((atEpochMs) =>
            atEpochMs > (previous?.atEpochMs ?? -Infinity) && atEpochMs <= (reading?.atEpochMs ?? -Infinity)
        ).length;
        if (previous?.answer.kind === 'not-connected') {
            return connects <= 1 ? count : 'not-measured';
        }
        const before = index === 0 ? 0 : readCount(previous, carrier);
        return count === 'not-measured' || before === 'not-measured' || connects > 0 || count < before
            ? 'not-measured'
            : count - before;
    });
}

function readCount(reading: AlmSevereLinkEstimateReading | undefined, carrier: Carrier): Count {
    return reading?.answer.kind === 'read'
        ? reading.answer.figures[carrier].loss.receiptExhaustedMessages
        : 'not-measured';
}

function sumCounts(counts: readonly Count[]): Count {
    return counts.reduce<Count>(
        (sum, count) => sum === 'not-measured' || count === 'not-measured' ? 'not-measured' : sum + count,
        0
    );
}

function computeHigher(first: Count, second: Count): Count {
    return first === 'not-measured' || second === 'not-measured' ? 'not-measured' : Math.max(first, second);
}

function countCommandsNotEverywhere({ streams, players }: AlmSevereRunRecord): number {
    return streams.filter(({ kind }) => kind === 'command').reduce((sum, { sender, offered }) => {
        const receivers = players.filter(({ playerId }) => playerId !== sender);
        return sum + offered.filter(({ outcome }) =>
            outcome.kind === 'admitted' &&
            receivers.some(({ arrivals }) => !arrivals.some(({ messageId }) => messageId === outcome.messageId))
        ).length;
    }, 0);
}
