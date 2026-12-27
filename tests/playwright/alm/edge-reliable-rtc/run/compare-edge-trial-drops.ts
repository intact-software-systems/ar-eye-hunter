import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { computeEdgeTrialDropEnds, type EdgeTrialDropEnd } from './compute-edge-trial-drop-ends.ts';
import { computeEdgeTrialFigures } from './compute-edge-trial-figures.ts';
import { computeSignFlipPValue } from './compute-edge-trial-verdict.ts';
import type { EdgeTrialRun } from './run-edge-trial.ts';

/**
 * Compares two arms of a directory of runs whose pages drop out: `compare-edge-trial-drops.ts <directory> <arm> <arm>`.
 * Only a message handed over after RTC goes a different way in two arms; one that RTC refused at once is a control.
 */
const MAX_HOST_BUSY_SHARE = 0.9;
/** Above this share of one processor, over the time of sending, a run measures the server and its round is void; `--max-server` sets another. */
const DEFAULT_MAX_SERVER_BUSY_SHARE = 0.8;
const { positionals: [directory, ...arms], values } = parseArgs({
    allowPositionals: true,
    options: { 'max-server': { type: 'string' } }
});
const maxServerBusyShare = Number(values['max-server'] ?? DEFAULT_MAX_SERVER_BUSY_SHARE);

const isTrue = ({ kind, neverGotIt }: EdgeTrialDropEnd) => kind.startsWith('acknowledged') === (neverGotIt === 0);
const isFalselyAcknowledged = (end: EdgeTrialDropEnd) => end.kind.startsWith('acknowledged') && !isTrue(end);
const isFalselyUndelivered = (end: EdgeTrialDropEnd) => end.kind.startsWith('undelivered') && !isTrue(end);
const COUNTS: Readonly<Record<string, (end: EdgeTrialDropEnd) => boolean>> = {
    messages: () => true,
    '  near a fading drop': ({ near }) => near === 'fading',
    '  near another drop': ({ near }) => near !== undefined && near !== 'fading',
    '  sender cut off just after the send': ({ senderCutAfterSend }) => senderCutAfterSend,
    'undelivered, each missing one outside': ({ kind }) => kind === 'undelivered-outside',
    '  of them, a page never got it': (end) => end.kind === 'undelivered-outside' && isTrue(end),
    'acknowledged beside one outside': ({ kind }) => kind === 'acknowledged-outside',
    'acknowledged, a page never got it': isFalselyAcknowledged,
    'undelivered, all had it': isFalselyUndelivered,
    '  of them, a page was asked again': (end) => isFalselyUndelivered(end) && end.askedAgain,
    'told wrong, either way': (end) => !isTrue(end),
    '  of them, sender cut off just after the send': (end) => !isTrue(end) && end.senderCutAfterSend,
    'messages a page never got': ({ neverGotIt }) => neverGotIt > 0
};
const WAYS: readonly EdgeTrialDropEnd['way'][] = ['after-rtc', 'at-once', 'rtc-alone'];

const rounds = new Map<number, Map<string, Readonly<Record<string, number>>>>();
const voidSeeds = new Set<number>();
for (const name of (await readdir(directory!)).filter((each) => each.endsWith('.json'))) {
    const run: EdgeTrialRun = JSON.parse(await readFile(join(directory!, name), 'utf8'));
    const ends = computeEdgeTrialDropEnds(run);
    const { duplicates, webSocket, messages } = computeEdgeTrialFigures(run);
    const byArm = rounds.get(run.input.seed) ?? new Map();
    rounds.set(run.input.seed, byArm);
    byArm.set(run.input.arm, {
        ...Object.fromEntries(WAYS.flatMap((way) => toWayCounts(way, ends.filter((end) => end.way === way)))),
        'given to the application twice': duplicates,
        'server copies': Math.round((webSocket?.received.dataFramesPerMessage ?? 0) * messages),
        'server, % of a processor': Math.round(100 * toServerBusyShare(run))
    });
    if (run.hostBusyShare > MAX_HOST_BUSY_SHARE || toServerBusyShare(run) > maxServerBusyShare) {
        voidSeeds.add(run.input.seed);
    }
}
const counted = [...rounds].filter(([seed, byArm]) => !voidSeeds.has(seed) && arms.every((arm) => byArm.has(arm)))
    .toSorted(([left], [right]) => left - right);
console.log(
    `${counted.length} rounds, seeds ${counted.map(([seed]) => seed).join(' ')}; void ${
        [...voidSeeds].join(' ') || 'none'
    }`
);
if (counted.length > 0) {
    writeComparison();
}

function toWayCounts(way: string, ends: readonly EdgeTrialDropEnd[]): readonly (readonly [string, number])[] {
    return [
        ...Object.entries(COUNTS).map(([label, counts]) => [`${way}: ${label}`, ends.filter(counts).length] as const),
        [`${way}: pairs never delivered`, ends.reduce((sum, { neverGotIt }) => sum + neverGotIt, 0)],
        [
            `${way}:   of them, the page itself was not cut off`,
            ends.reduce((sum, { neverGotItUncut }) => sum + neverGotItUncut, 0)
        ]
    ];
}

function toServerBusyShare({ server }: EdgeTrialRun): number {
    return server === undefined ? 0 : server.cpuMs / server.measuredMs;
}

function writeComparison(): void {
    console.log(
        `| Count | ${arms.join(' | ')} | p, first higher / lower |\n| --- |${arms.map(() => ' ---: |').join('')} --- |`
    );
    for (const label of Object.keys(counted[0]![1].get(arms[0]!)!)) {
        const values = arms.map((arm) => counted.map(([, byArm]) => byArm.get(arm)![label]!));
        const differences = values[0]!.map((value, round) => value - values[1]![round]!);
        const higher = computeSignFlipPValue(differences)?.toFixed(4);
        const lower = computeSignFlipPValue(differences.map((difference) => -difference))?.toFixed(4);
        const sums = values.map((each) => each.reduce((sum, value) => sum + value, 0));
        console.log(`| ${label} | ${sums.join(' | ')} | ${higher} / ${lower} |`);
    }
}
