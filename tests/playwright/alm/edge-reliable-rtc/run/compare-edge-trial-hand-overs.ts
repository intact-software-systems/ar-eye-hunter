import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import type { EdgeTrialArm } from '../edge-trial-contract.ts';
import { computeEdgeTrialHandOvers } from './compute-edge-trial-hand-overs.ts';
import { computeEdgeTrialMessageOutcomes } from './compute-edge-trial-message-outcomes.ts';
import { computeEdgeTrialRounds, computeSignFlipPValue, toJudgedEdgeTrialRun } from './compute-edge-trial-verdict.ts';
import type { EdgeTrialRun } from './run-edge-trial.ts';

/**
 * Compares the arms of one directory of stored runs by what D1374 asks: `compare-edge-trial-hand-overs.ts --arms
 * today-fallback,early-fallback,ends-only <directory>`. Each figure is over all counted rounds, with the range that 95 %
 * of 4,000 draws of as many rounds, with repeats, give. The test is by round, the first arm minus each other one.
 */
const { values, positionals: [directory] } = parseArgs({
    allowPositionals: true,
    options: {
        arms: { type: 'string', default: 'today-fallback,early-fallback,ends-only' },
        'include-void': { type: 'boolean', default: false }
    }
});

/** A late pair's time beyond this is what a repair cost. */
const ON_TIME_MS = 500;
/** What a missed pair counts as in the time lost: the life of a message. */
const MISSED_MS = 30_000;
const DRAWS = 4_000;

/** One run's sums. Every figure is a sum over rounds, or one sum divided by another, so that rounds can be drawn. */
type RoundSums = Readonly<Record<string, number>>;

interface RoundRecord {
    readonly sums: RoundSums;
    readonly pairDelaysMs: readonly number[];
    readonly acknowledgedAfterMs: readonly number[];
}

function toRoundRecord(run: EdgeTrialRun): RoundRecord {
    const outcomes = computeEdgeTrialMessageOutcomes(run);
    const judged = toJudgedEdgeTrialRun('', run);
    const { figures, pairDelaysMs, repairs } = judged;
    const arrivals = outcomes.flatMap(({ pairOutcomes }) => pairOutcomes.flatMap(({ arrival }) => arrival ?? []));
    const late = arrivals.filter(({ afterMs }) => afterMs > ON_TIME_MS);
    const later = (lateMs: number) => pairDelaysMs.filter((delayMs) => delayMs > lateMs).length;
    const { messages, webSocket } = figures;
    const handOvers = computeEdgeTrialHandOvers(run);
    return {
        pairDelaysMs,
        acknowledgedAfterMs: outcomes.flatMap(({ key, sentAtMs, state }) => {
            const send = run.participants.flatMap(({ sends }) => sends).find((each) => each.key === key)!;
            return state === 'acknowledged' && send.endedAtMs !== undefined ? [send.endedAtMs - sentAtMs] : [];
        }),
        sums: {
            one: 1,
            messages,
            pairs: figures.pairs,
            missed: figures.missed,
            'later than 0.5 s': later(500),
            'later than 3 s': later(3_000),
            'later than 5 s': later(5_000),
            'later than 7 s': later(7_000),
            'later than 15 s': later(15_000),
            lostMs: pairDelaysMs.reduce((sum, ms) => sum + Math.max(0, Math.min(ms, MISSED_MS) - ON_TIME_MS), 0),
            'late, by RTC before a resend': late.filter(({ way, afterMs }) => way === 'rtc' && afterMs < 2_000).length,
            'late, by RTC after a resend': late.filter(({ way, afterMs }) => way === 'rtc' && afterMs >= 2_000).length,
            'late, by the server': late.filter(({ way }) => way === 'ws').length,
            'late, by the ledger': repairs.repairs.filter(({ way }) => way === 'resend').length,
            'told undelivered, all had it and stayed': figures.falselyFailed,
            'told undelivered, all had it, one left': figures.failedByLeaver,
            'told acknowledged, a pair missed': figures.falselyAcknowledged,
            'refused by RTC, sent by the server': handOvers.refusedByRtc,
            'handed over after RTC': handOvers.afterRtc,
            'handed over, all had it': handOvers.allHadIt,
            'handed over, only a leaver missing': handOvers.onlyLeaverMissing,
            'given to the application twice': figures.duplicates,
            ackFrames: figures.ackFramesPerMessage * messages,
            dataFrames: figures.dataFramesPerMessage * messages,
            rtcBytes: figures.bytesPerMessage * messages,
            wsSentData: (webSocket?.sent.dataFramesPerMessage ?? 0) * messages,
            wsReceivedData: (webSocket?.received.dataFramesPerMessage ?? 0) * messages,
            wsSentBytes: (webSocket?.sent.bytesPerMessage ?? 0) * messages,
            wsReceivedBytes: (webSocket?.received.bytesPerMessage ?? 0) * messages,
            busiestUpload: figures.busiestPageBytesPerSecond,
            busiestCpu: figures.cpuShareMax * 100,
            meanCpu: figures.cpuShareMean * 100,
            hostBusy: run.hostBusyShare * 100
        }
    };
}

interface FigureRow {
    readonly label: string;
    readonly digits: number;
    readonly toFigure: (records: readonly RoundRecord[]) => number;
}

const add = (records: readonly RoundRecord[], key: string) => records.reduce((sum, { sums }) => sum + sums[key]!, 0);
const toSumRow = (key: string): FigureRow => ({ label: key, digits: 0, toFigure: (records) => add(records, key) });
const toRatioRow = (label: string, key: string, by: string, digits = 0): FigureRow => ({
    label,
    digits,
    toFigure: (records) => add(records, key) / add(records, by)
});
const toRankRow = (label: string, series: 'pairDelaysMs' | 'acknowledgedAfterMs', share: number): FigureRow => ({
    label,
    digits: 0,
    toFigure: (records) => computeNearestRank(records.flatMap((record) => record[series]), share) ?? Number.NaN
});

const FIGURE_ROWS: readonly FigureRow[] = [
    ...['pairs', 'missed', 'later than 0.5 s', 'later than 3 s', 'later than 5 s', 'later than 7 s', 'later than 15 s']
        .map(toSumRow),
    toRatioRow('time lost to late pairs, ms a pair', 'lostMs', 'pairs', 1),
    toRankRow('delay, 50th percentile', 'pairDelaysMs', 0.5),
    toRankRow('delay, 95th percentile', 'pairDelaysMs', 0.95),
    toRankRow('delay, 99th percentile', 'pairDelaysMs', 0.99),
    toRankRow('delay, slowest', 'pairDelaysMs', 1),
    toRankRow('acknowledged after, 50th percentile', 'acknowledgedAfterMs', 0.5),
    toRankRow('acknowledged after, 95th percentile', 'acknowledgedAfterMs', 0.95),
    ...[
        'late, by RTC before a resend',
        'late, by RTC after a resend',
        'late, by the server',
        'late, by the ledger',
        'messages',
        'told undelivered, all had it and stayed',
        'told undelivered, all had it, one left',
        'told acknowledged, a pair missed',
        'refused by RTC, sent by the server',
        'handed over after RTC',
        'handed over, all had it',
        'handed over, only a leaver missing',
        'given to the application twice'
    ].map(toSumRow),
    toRatioRow('WS data a page sent, a message', 'wsSentData', 'messages', 3),
    toRatioRow('WS data the server sent on, a message', 'wsReceivedData', 'messages', 3),
    toRatioRow('WS bytes sent a message', 'wsSentBytes', 'messages'),
    toRatioRow('WS bytes received a message', 'wsReceivedBytes', 'messages'),
    toRatioRow('RTC ACK frames a message', 'ackFrames', 'messages', 1),
    toRatioRow('RTC data frames a message', 'dataFrames', 'messages', 2),
    toRatioRow('RTC bytes a message', 'rtcBytes', 'messages'),
    toRatioRow('busiest RTC upload, bytes a second', 'busiestUpload', 'one'),
    toRatioRow('busiest page, CPU %', 'busiestCpu', 'one', 1),
    toRatioRow('mean page, CPU %', 'meanCpu', 'one', 1),
    toRatioRow('host busy %', 'hostBusy', 'one', 1)
];

/** By round, each as a share of its own pairs or messages. */
const TESTED: readonly (readonly [key: string, by: string])[] = [
    ['later than 0.5 s', 'pairs'],
    ['later than 3 s', 'pairs'],
    ['later than 5 s', 'pairs'],
    ['lostMs', 'pairs'],
    ['handed over, all had it', 'messages'],
    ['wsSentData', 'messages'],
    ['rtcBytes', 'messages'],
    ['busiestCpu', 'one']
];

function toCell({ toFigure, digits }: FigureRow, records: readonly RoundRecord[]): string {
    const random = createSeededRandom(1);
    const draws = Array.from(
        { length: DRAWS },
        () => toFigure(records.map(() => records[Math.floor(random() * records.length)]!))
    );
    const [low, high] = [0.025, 0.975].map((share) => computeNearestRank(draws, share) ?? Number.NaN);
    return `${toFigure(records).toFixed(digits)} (${low!.toFixed(digits)} to ${high!.toFixed(digits)})`;
}

const arms = values.arms.split(',') as EdgeTrialArm[];
const recordByRun = new Map<string, RoundRecord>();
const judgedRuns = [];
for (const name of (await readdir(directory!)).filter((each) => each.endsWith('.json')).sort()) {
    // One at a time: a run is tens of megabytes.
    const run: EdgeTrialRun = JSON.parse(await readFile(join(directory!, name), 'utf8'));
    if (arms.includes(run.input.arm)) {
        judgedRuns.push(toJudgedEdgeTrialRun(directory!, run));
        recordByRun.set(`${run.input.arm}/${run.input.seed}`, toRoundRecord(run));
    }
}
const rounds = computeEdgeTrialRounds(judgedRuns, arms);
for (const { seed, verdict, runs } of rounds.filter((round) => round.verdict !== 'counted')) {
    console.log(
        `${verdict} seed ${seed}: ${
            runs.map(({ arm, voidReasons }) => `${arm} ${voidReasons.join(', ') || 'fit'}`).join('; ')
        }`
    );
}
const counted = rounds.filter(({ verdict }) => verdict === 'counted' || (verdict === 'void' && values['include-void']));
const recordsByArm = arms.map((arm) => counted.map(({ seed }) => recordByRun.get(`${arm}/${seed}`)!));
console.log(`\n${counted.length} rounds, seeds ${counted.map(({ seed }) => seed).join(' ')}\n`);
console.log(`| Figure | ${arms.join(' | ')} |\n| --- |${arms.map(() => ' ---: |').join('')}`);
for (const row of FIGURE_ROWS) {
    console.log(`| ${row.label} | ${recordsByArm.map((records) => toCell(row, records)).join(' | ')} |`);
}
console.log(`\nOne-sided sign-flip test by round, ${arms[0]} higher than the arm / lower than it:`);
for (const [key, by] of TESTED) {
    const cells = arms.slice(1).map((arm, index) => {
        const differences = recordsByArm[0]!.map(({ sums }, round) => {
            const other = recordsByArm[index + 1]![round]!.sums;
            return sums[key]! / sums[by]! - other[key]! / other[by]!;
        });
        const lower = computeSignFlipPValue(differences.map((difference) => -difference));
        return `${arm} p = ${computeSignFlipPValue(differences)?.toFixed(4)} / ${lower?.toFixed(4)}`;
    });
    console.log(`${key}: ${cells.join('; ')}`);
}
