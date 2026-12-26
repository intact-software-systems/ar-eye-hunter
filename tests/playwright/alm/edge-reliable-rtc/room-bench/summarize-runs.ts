import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';

import { computeEdgeTrialFigures } from '../run/compute-edge-trial-figures.ts';
import { toJudgedEdgeTrialRun } from '../run/compute-edge-trial-verdict.ts';
import type { EdgeTrialRun } from '../run/run-edge-trial.ts';
import { computeLongTailCause } from './compute-long-tail-cause.ts';

/**
 * The figures that decide whether the bench reproduces the browser runs, for runs of either:
 * `summarize-runs.ts <directory of run JSON files>...`, one line for each cell and way.
 */
interface RunSummary {
    readonly cell: string;
    readonly seed: number;
    readonly messages: number;
    readonly figures: ReturnType<typeof computeEdgeTrialFigures>;
    readonly pairDelaysMs: readonly number[];
    readonly longTail: ReturnType<typeof computeLongTailCause>;
}

const summaries: RunSummary[] = [];
for (const directory of process.argv.slice(2)) {
    for (const name of (await readdir(directory)).filter((file) => file.endsWith('.json')).sort()) {
        const run = JSON.parse(await readFile(join(directory, name), 'utf8')) as EdgeTrialRun;
        const { condition, pageCount, sendIntervalMs, arm, seed } = run.input;
        const { figures, pairDelaysMs } = toJudgedEdgeTrialRun(directory, run);
        summaries.push({
            cell: `${condition} ${pageCount}p ${sendIntervalMs}ms ${arm}`,
            seed,
            messages: figures.messages,
            figures,
            pairDelaysMs,
            longTail: computeLongTailCause(run)
        });
    }
}
for (const [cell, runs] of Object.entries(Object.groupBy(summaries, (summary) => summary.cell))) {
    console.log(`\n${cell}: ${runs!.length} run(s), seeds ${runs!.map(({ seed }) => seed).join(' ')}`);
    console.log(toLines(runs!).map((line) => `  ${line}`).join('\n'));
}

function toLines(runs: readonly RunSummary[]): readonly string[] {
    const delays = runs.flatMap(({ pairDelaysMs }) => pairDelaysMs);
    const messages = runs.reduce((sum, run) => sum + run.messages, 0);
    const sum = (toCount: (run: RunSummary) => number) => runs.reduce((total, run) => total + toCount(run), 0);
    const perMessage = (toShare: (run: RunSummary) => number) => sum((run) => toShare(run) * run.messages) / messages;
    const share = (fromMs: number) => {
        const count = delays.filter((delayMs) => delayMs > fromMs).length;
        return `${count} (${(count / delays.length * 100).toFixed(2)} %)`;
    };
    const repairs = delays.filter((delayMs) => delayMs > 500);
    const nearTwoSeconds = repairs.filter((delayMs) => delayMs >= 1_900 && delayMs <= 2_300).length;
    const percentile = (rank: number) => Math.round(computeNearestRank(delays, rank) ?? NaN);
    const tail = (field: keyof RunSummary['longTail']) => sum(({ longTail }) => longTail[field]);
    return [
        `pairs ${delays.length}, messages ${messages}, missed ${sum(({ figures }) => figures.missed)}, given twice ${
            sum(({ figures }) => figures.duplicates)
        }, falsely acknowledged ${sum(({ figures }) => figures.falselyAcknowledged)}, falsely failed ${
            sum(({ figures }) => figures.falselyFailed)
        }, failed by a leaver ${sum(({ figures }) => figures.failedByLeaver)}`,
        `later than 0.5 s ${share(500)}, 1 s ${share(1_000)}, 3 s ${share(3_000)}, 5 s ${share(5_000)}, 7 s ${
            share(7_000)
        }, 15 s ${share(15_000)}; of the repairs ${nearTwoSeconds} at 1.9 to 2.3 s`,
        `median, 95th, 99th, slowest ms: ${percentile(0.5)}, ${percentile(0.95)}, ${percentile(0.99)}, ${
            percentile(1)
        }`,
        `ACK frames ${perMessage(({ figures }) => figures.ackFramesPerMessage).toFixed(1)}, data frames ${
            perMessage(({ figures }) => figures.dataFramesPerMessage).toFixed(1)
        }, RTC bytes ${Math.round(perMessage(({ figures }) => figures.bytesPerMessage))}, busiest page ${
            Math.round(Math.max(...runs.map(({ figures }) => figures.busiestPageBytesPerSecond)))
        } bytes a second`,
        `server: data sent ${
            perMessage(({ figures }) => figures.webSocket?.sent.dataFramesPerMessage ?? NaN).toFixed(2)
        }, sent on ${
            perMessage(({ figures }) => figures.webSocket?.received.dataFramesPerMessage ?? NaN).toFixed(2)
        } a message`,
        `later than 5 s: ${tail('pairs')}; by the hand-over ${tail('byHandOver')}, to a joiner ${
            tail('toJoiner')
        }, no resend reached ${tail('noResendReached')}, resends ended at holders ${tail('resendsEndedAtHolders')}`,
        `errors ${JSON.stringify([...new Set(runs.flatMap(({ figures }) => figures.errors))].slice(0, 4))}, refusals ${
            JSON.stringify(runs.map(({ figures }) => figures.refusals)).slice(0, 300)
        }`
    ];
}
