import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';

import type { EdgeTrialFigures } from './compute-edge-trial-figures.ts';
import { computeSentAndLost, type EdgeTrialRound, type JudgedEdgeTrialRun } from './compute-edge-trial-verdict.ts';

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
    toSumRow('Pairs later than 500 ms', ({ late }) => late),
    toLatePercentileRow('Repair time ms, median', 0.5),
    toLatePercentileRow('Repair time ms, 95th percentile', 0.95),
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

/** Over the late pairs of all runs together, as a run has too few for a percentile of its own. */
function toLatePercentileRow(label: string, share: number): TableRow {
    return {
        label,
        toCell: (runs) => String(computeNearestRank(runs.flatMap(({ lateArrivalsMs }) => lateArrivalsMs), share) ?? '-')
    };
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
