import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';

import type { EdgeTrialFigures } from './compute-edge-trial-figures.ts';
import type { EdgeTrialRepairs } from './compute-edge-trial-repairs.ts';
import {
    computeLateShare,
    computeSentAndLost,
    type EdgeTrialRound,
    type JudgedEdgeTrialRun
} from './compute-edge-trial-verdict.ts';

const LATE_MS = 500;

type ArmRuns = readonly JudgedEdgeTrialRun[];
type ToFigure = (figures: EdgeTrialFigures) => number | undefined;

interface TableRow {
    readonly label: string;
    /** From one arm's runs over all rounds of the setting. */
    readonly toCell: (runs: ArmRuns) => string;
}

const TABLE_ROWS: readonly TableRow[] = [
    toSumRow('Pairs', ({ pairs }) => pairs),
    toSumRow('Sent and lost', computeSentAndLost),
    {
        label: 'Sent and lost, by round',
        toCell: (runs) => runs.map(({ figures }) => computeSentAndLost(figures)).join(' ')
    },
    toSumRow('Never sent', ({ missedNeverSent }) => missedNeverSent),
    toSumRow('Told acknowledged, a pair missed', ({ falselyAcknowledged }) => falselyAcknowledged),
    toSumRow('Told failed or expired, all had it and stayed', ({ falselyFailed }) => falselyFailed),
    toSumRow('Told failed or expired, all had it, one left', ({ failedByLeaver }) => failedByLeaver),
    toSumRow('Given to the application twice', ({ duplicates }) => duplicates),
    toSumRow('Resends of the ledger', ({ resends }) => resends),
    toLateShareRow(500),
    toLateShareRow(1_000),
    toLateShareRow(2_000),
    toLateShareRow(5_000),
    toLateShareRow(10_000),
    toDelayRow('Delay ms, 50th percentile', 0.5),
    toDelayRow('Delay ms, 95th percentile', 0.95),
    toDelayRow('Delay ms, 99th percentile', 0.99),
    toDelayRow('Delay ms, slowest', 1),
    toLatePercentileRow('Delay ms of pairs later than 500 ms, 95th percentile', 0.95),
    toRepairRow('Repaired by a resend', ({ repairs }) => countWay(repairs, 'resend')),
    toRepairRow('Repaired by a cache', ({ repairs }) => countWay(repairs, 'cache')),
    toRepairRow('Resent for a recipient that had it', ({ resendsOwed }) => resendsOwed['had-it']),
    toRepairRow('Resent, then came another way', ({ resendsOwed }) => resendsOwed['came-another-way']),
    toRepairRow('Hop frames', ({ hopFrames }) => hopFrames),
    toRepairRow('Hop frames an open channel lost', ({ hopFramesLost }) => hopFramesLost),
    toSumRow('Cache requests for a gap', ({ cache }) => cache.gapRequests),
    toSumRow('Cache requests of a new neighbour', ({ cache }) => cache.newNeighbourRequests),
    toSumRow('Found nothing: nothing missing', ({ cache }) => cache.misses['nothing-missing']),
    toSumRow('Found nothing: not held', ({ cache }) => cache.misses['not-held']),
    toSumRow('Found nothing: held for others', ({ cache }) => cache.misses['held-for-others']),
    toSumRow('Frames lent', ({ cache }) => cache.lentFrames),
    toSumRow('Frames lent that the borrower had', ({ cache }) => cache.doubleRepairs),
    toMeanRow('Cache bytes a message', 0, ({ cache }) => cache.bytesPerMessage),
    toMeanRow('RTC data frames a message', 1, ({ dataFramesPerMessage }) => dataFramesPerMessage),
    toMeanRow('RTC ACK frames a message', 1, ({ ackFramesPerMessage }) => ackFramesPerMessage),
    toMeanRow('RTC bytes a message', 0, ({ bytesPerMessage }) => bytesPerMessage),
    toMeanRow('WS data sent a message', 2, ({ webSocket }) => webSocket?.sent.dataFramesPerMessage),
    toMeanRow('WS data received a message', 2, ({ webSocket }) => webSocket?.received.dataFramesPerMessage),
    toMeanRow('WS confirmations sent a message', 2, ({ webSocket }) => webSocket?.sent.confirmationFramesPerMessage),
    toMeanRow(
        'WS confirmations received a message',
        2,
        ({ webSocket }) => webSocket?.received.confirmationFramesPerMessage
    ),
    toMeanRow('WS bytes sent a message', 0, ({ webSocket }) => webSocket?.sent.bytesPerMessage),
    toMeanRow('WS bytes received a message', 0, ({ webSocket }) => webSocket?.received.bytesPerMessage),
    toMeanRow('Other WS bytes sent a message', 0, ({ webSocket }) => webSocket?.sent.otherBytesPerMessage),
    toMeanRow('Other WS bytes received a message', 0, ({ webSocket }) => webSocket?.received.otherBytesPerMessage),
    toMeanRow('Busiest RTC upload, bytes a second', 0, ({ busiestPageBytesPerSecond }) => busiestPageBytesPerSecond),
    toMeanRow('Busiest page, CPU share', 3, ({ cpuShareMax }) => cpuShareMax),
    toMeanRow('Mean page, CPU share', 3, ({ cpuShareMean }) => cpuShareMean),
    toMeanRow('Longest wait of due ledger work, ms', 0, ({ longestLedgerDelayMs }) => longestLedgerDelayMs),
    toMeanRow('Host busy share', 2, ({ hostBusyShare }) => hostBusyShare)
];

/** One column for each arm of the rounds, all of one setting: sums and percentiles over them, and means of their runs. */
export function toEdgeTrialTable(rounds: readonly EdgeTrialRound[]): readonly string[] {
    const armRuns = rounds[0]!.runs.map((_, index) => rounds.map(({ runs }) => runs[index]!));
    const lines = [
        ['', ...armRuns.map(([run]) => run!.arm)],
        ...TABLE_ROWS.map(({ label, toCell }) => [label, ...armRuns.map(toCell)])
    ];
    const widths = lines[0]!.map((_, column) => Math.max(...lines.map((cells) => cells[column]!.length)));
    return lines.map((cells) =>
        cells.map((cell, column) => column === 0 ? cell.padEnd(widths[column]!) : cell.padStart(widths[column]!))
            .join('  ')
    );
}

function toSumRow(label: string, toCount: (figures: EdgeTrialFigures) => number): TableRow {
    return { label, toCell: (runs) => String(runs.reduce((sum, { figures }) => sum + toCount(figures), 0)) };
}

function toRepairRow(label: string, toCount: (repairs: EdgeTrialRepairs) => number): TableRow {
    return { label, toCell: (runs) => String(runs.reduce((sum, { repairs }) => sum + toCount(repairs), 0)) };
}

function countWay(repairs: EdgeTrialRepairs['repairs'], way: 'resend' | 'cache'): number {
    return repairs.filter((repair) => repair.way === way).length;
}

/** Of all counted pairs, the missed ones among the late. */
function toLateShareRow(lateMs: number): TableRow {
    return {
        label: `Pairs later than ${lateMs} ms, %`,
        toCell: (runs) => (computeLateShare(toPairDelays(runs), lateMs) * 100).toFixed(2)
    };
}

/** Over the pairs of all runs together. */
function toDelayRow(label: string, share: number): TableRow {
    return { label, toCell: (runs) => String(computeNearestRank(toPairDelays(runs), share) ?? '-') };
}

/** Of the pairs that did arrive, as the pilot and the counted runs were judged. */
function toLatePercentileRow(label: string, share: number): TableRow {
    return {
        label,
        toCell: (runs) => {
            const late = toPairDelays(runs).filter((delayMs) => delayMs > LATE_MS && delayMs < Infinity);
            return String(computeNearestRank(late, share) ?? '-');
        }
    };
}

function toPairDelays(runs: ArmRuns): readonly number[] {
    return runs.flatMap(({ pairDelaysMs }) => pairDelaysMs);
}

/** A dash when a run did not record the figure. */
function toMeanRow(label: string, digits: number, toFigure: ToFigure): TableRow {
    return {
        label,
        toCell: (runs) => {
            const values = runs.flatMap(({ figures }) => toFigure(figures) ?? []);
            return values.length < runs.length
                ? '-'
                : (values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(digits);
        }
    };
}
