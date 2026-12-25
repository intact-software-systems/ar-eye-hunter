import type { AlmSeverePlayerRecord, AlmSevereRunRecord } from '../measures/alm-severe-run-record.ts';
import { ALM_SEVERE_JUDGED_PHASES } from '../measures/compute-alm-severe-delivery-measures.ts';
import type { AlmSevereLinkEstimateReading } from './alm-severe-run-evidence.ts';
import { ALM_SEVERE_PLAYER_ROLES } from './create-alm-severe-stream-recipes.ts';

type Carrier = 'rtc' | 'ws';
type Count = number | 'not-measured';

/** Messages whose last receipt wait ran out on a carrier, as the pages' own counters tell them. */
export interface AlmSevereSpentReceipts {
    /** By the phase in which the wait ran out; `not-measured` where the pages' counts do not settle it. */
    readonly phases: readonly (Readonly<{ phase: AlmSevereLinkEstimateReading['phase']; }> & CountByCarrier)[];
    /** A lowest number, since a page counts such messages and does not name them. */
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
        const player = record.players.find((candidate) => candidate.playerId === playerId);
        return { rtc: computePageCounts(ofPage, player, 'rtc'), ws: computePageCounts(ofPage, player, 'ws') };
    });
    // A message that ran out on rtc and then on ws is in both counts of its page.
    const messages = sumCounts(pages.map(({ rtc, ws }) => computeHigher(sumCounts(rtc), sumCounts(ws))));
    return {
        phases: ALM_SEVERE_JUDGED_PHASES.map((phase, index) => ({
            phase,
            rtc: sumCounts(pages.map(({ rtc }) => rtc[index])),
            ws: sumCounts(pages.map(({ ws }) => ws[index]))
        })),
        reachedEveryReceiverAtLeast: messages === 'not-measured'
            ? messages
            : Math.max(0, messages - countCommandsNotEverywhere(record))
    };
}

/** What the page counted in each phase. It counts from its last connect, so a phase may begin a count anew. */
function computePageCounts(
    readings: PageReadings,
    player: AlmSeverePlayerRecord | undefined,
    carrier: Carrier
): readonly Count[] {
    return readings.map((reading, index) => {
        const count = readCount(reading, carrier);
        const previous = readings[index - 1];
        const before = index === 0 || previous?.answer.kind === 'not-connected' ? 0 : readCount(previous, carrier);
        if (count === 'not-measured' || before === 'not-measured') {
            return 'not-measured';
        }
        if (count < before) {
            return count;
        }
        const mayHaveBegunAnew = before > 0 && reading !== undefined && previous !== undefined &&
            player?.connected.some(({ startsAtEpochMs }) =>
                    startsAtEpochMs > previous.atEpochMs && startsAtEpochMs <= reading.atEpochMs
                ) === true;
        return mayHaveBegunAnew ? 'not-measured' : count - before;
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
