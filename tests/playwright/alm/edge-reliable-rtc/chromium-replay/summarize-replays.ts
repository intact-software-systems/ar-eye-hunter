import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { computeKeepUpFigures, type KeepUpFigures } from './compute-keep-up-figures.ts';
import { readPageRecording } from './page-recording.ts';
import type { PageReplay } from './page-replay.ts';

/**
 * The figures of every replay in a folder, one csv row each: `summarize-replays.ts <folder>`. A replay is named
 * `<pages>-<interval>-<way>-<page>-<run, from 0>.json`.
 */
const WAYS = [['t', 'T'], ['o', 'O'], ['eb', 'EB'], ['ebl', 'EB with the limit']] as const;
/** A half goes to the even number, as in the published figures. */
const WHOLE_MS = new Intl.NumberFormat('en', {
    maximumFractionDigits: 0,
    roundingMode: 'halfEven',
    useGrouping: false
});
const REPLAY_NAME = /^(\d+)-(\d+)-(t|o|eb|ebl)-(p\d+)-(\d+)\.json$/;

interface ReplayCell {
    readonly file: string;
    readonly pages: number;
    readonly intervalMs: number;
    readonly page: string;
    readonly wayIndex: number;
    readonly run: number;
}

const COLUMNS: readonly (readonly [string, (cell: ReplayCell, figures: KeepUpFigures) => string | number])[] = [
    ['pages', ({ pages }) => pages],
    ['messages a second', ({ intervalMs }) => (1_000 / intervalMs).toFixed(1)],
    ['page', ({ page }) => page],
    ['way', ({ wayIndex }) => WAYS[wayIndex]![1]],
    ['run', ({ run }) => run + 1],
    ['keeps up', (_, { keepsUp }) => toYesOrNo(keepsUp)],
    ['main thread %', (_, { mainThreadPercent }) => mainThreadPercent.toFixed(1)],
    ['all threads %', (_, { allThreadsPercent }) => allThreadsPercent.toFixed(1)],
    ['confirmations due', (_, { due }) => due],
    ['sent in time', (_, { sentInTime }) => sentInTime],
    ['half of messages: ms to last confirmation', (_, { live }) => toMsText(live.halfMs)],
    ['95 % of messages: ms', (_, { live }) => toMsText(live.p95Ms)],
    ['bench half ms', (_, { bench }) => toMsText(bench.halfMs)],
    ['bench 95 % ms', (_, { bench }) => toMsText(bench.p95Ms)],
    ['messages fully confirmed', (_, { fullyConfirmedMessages }) => fullyConfirmedMessages],
    ['messages', (_, { messages }) => messages],
    ['given to the application', (_, { given }) => given],
    ['tries refused', (_, { triesRefused }) => triesRefused],
    ['sent on a channel at the limit', (_, { sentPastLimit }) => sentPastLimit],
    ['sent taking a channel over it', (_, { sentOverLimit }) => sentOverLimit],
    ['most unsent bytes', (_, { mostUnsentBytes }) => mostUnsentBytes],
    ['nacks', (_, { nacks }) => nacks],
    ['keeps up as first read', (_, { asFirstRead }) => toYesOrNo(asFirstRead.keepsUp)],
    ['half ms as first read', (_, { asFirstRead }) => toMsText(asFirstRead.halfMs)],
    ['not due: no longer asked for', (_, { notDue }) => notDue.noLongerAskedFor],
    ['not due: sent late on the bench', (_, { notDue }) => notDue.lateOnBench]
];

const cells = (await readdir(process.argv[2]!)).filter((name) => name.endsWith('.json'))
    .map((name) => toReplayCell(join(process.argv[2]!, name)))
    .sort(compareCells);
console.log(COLUMNS.map(([title]) => title).join(','));
for (const cell of cells) {
    const replay = JSON.parse(await readFile(cell.file, 'utf8')) as PageReplay;
    const figures = computeKeepUpFigures({ recording: await readPageRecording(replay.folder, replay.name), replay });
    console.log(COLUMNS.map(([, toCell]) => toCell(cell, figures)).join(','));
}

function toReplayCell(file: string): ReplayCell {
    const [, pages, intervalMs, way, page, run] = REPLAY_NAME.exec(basename(file)) ?? [];
    if (run === undefined) {
        throw new Error(`${file} is not named <pages>-<interval>-<t, o, eb or ebl>-<page>-<run>.json`);
    }
    return {
        file,
        pages: Number(pages),
        intervalMs: Number(intervalMs),
        page: page!,
        wayIndex: WAYS.findIndex(([name]) => name === way),
        run: Number(run)
    };
}

/** By size, then the rate from low to high, the page, the way and the run. */
function compareCells(left: ReplayCell, right: ReplayCell): number {
    return left.pages - right.pages || right.intervalMs - left.intervalMs ||
        left.page.localeCompare(right.page, 'en', { numeric: true }) ||
        left.wayIndex - right.wayIndex || left.run - right.run;
}

function toYesOrNo(value: boolean): string {
    return value ? 'yes' : 'no';
}

function toMsText(ms: number): string {
    return ms === Infinity ? 'inf' : WHOLE_MS.format(ms);
}
