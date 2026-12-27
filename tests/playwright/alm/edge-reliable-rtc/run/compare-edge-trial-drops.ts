import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { computeEdgeTrialDropEnds, type EdgeTrialDropEnd } from './compute-edge-trial-drop-ends.ts';
import { computeEdgeTrialFigures } from './compute-edge-trial-figures.ts';
import { computeSignFlipPValue } from './compute-edge-trial-verdict.ts';
import type { EdgeTrialRun } from './run-edge-trial.ts';

/** Compares two arms of a directory of runs whose pages drop out: `compare-edge-trial-drops.ts <directory> <arm> <arm>`. */
const MAX_HOST_BUSY_SHARE = 0.9;
const [directory, ...arms] = process.argv.slice(2);

const isTrue = ({ kind, neverGotIt }: EdgeTrialDropEnd) => kind.startsWith('acknowledged') === (neverGotIt === 0);
const COUNTS: Readonly<Record<string, (end: EdgeTrialDropEnd) => boolean>> = {
    messages: () => true,
    'handed over after RTC': ({ handedOverAfterRtc }) => handedOverAfterRtc,
    'handed over after RTC, near a fading drop': (end) => end.handedOverAfterRtc && end.near === 'fading',
    'handed over after RTC, near another drop': (end) =>
        end.handedOverAfterRtc && end.near !== undefined && end.near !== 'fading',
    'undelivered, each missing one outside': ({ kind }) => kind === 'undelivered-outside',
    '  of them, near a fading drop': ({ kind, near }) => kind === 'undelivered-outside' && near === 'fading',
    '  of them, a page never got it': (end) => end.kind === 'undelivered-outside' && isTrue(end),
    'acknowledged beside one outside': ({ kind }) => kind === 'acknowledged-outside',
    '  of these, near a fading drop': ({ kind, near }) => kind === 'acknowledged-outside' && near === 'fading',
    '  of these, a page never got it': (end) => end.kind === 'acknowledged-outside' && !isTrue(end),
    'acknowledged, a page never got it': (end) => end.kind.startsWith('acknowledged') && !isTrue(end),
    'undelivered, all had it': (end) => end.kind.startsWith('undelivered') && !isTrue(end),
    'told wrong, either way': (end) => !isTrue(end)
};

const rounds = new Map<number, Map<string, Readonly<Record<string, number>>>>();
const voidSeeds = new Set<number>();
for (const name of (await readdir(directory!)).filter((each) => each.endsWith('.json'))) {
    const run: EdgeTrialRun = JSON.parse(await readFile(join(directory!, name), 'utf8'));
    const ends = computeEdgeTrialDropEnds(run);
    const { duplicates, webSocket, messages } = computeEdgeTrialFigures(run);
    const byArm = rounds.get(run.input.seed) ?? new Map();
    rounds.set(run.input.seed, byArm);
    byArm.set(run.input.arm, {
        ...Object.fromEntries(Object.entries(COUNTS).map(([label, counts]) => [label, ends.filter(counts).length])),
        'pairs never delivered': ends.reduce((sum, { neverGotIt }) => sum + neverGotIt, 0),
        'given to the application twice': duplicates,
        'server copies': Math.round((webSocket?.received.dataFramesPerMessage ?? 0) * messages)
    });
    if (run.hostBusyShare > MAX_HOST_BUSY_SHARE) {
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
