import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { readMeasures } from './read-measures.ts';

/**
 * One line a run, over its bad time: which share of the server's frames went out plain while a frame of the page had
 * arrived only in part and while none had, what the page's upload held, and what the download cost.
 * Usage: node summarize-wire-frames.ts <directory>, after `read-wire-frames.ts`
 */
type Frame = readonly [number, number, 'up' | 'down', 0 | 1, number, number, string, number];

const toPercent = <T>(all: readonly T[], isCounted: (one: T) => boolean) =>
    all.length === 0 ? '-' : (100 * all.filter(isCounted).length / all.length).toFixed(1);
const toMedian = (values: readonly number[]) =>
    values.toSorted((left, right) => left - right)[values.length >> 1] ?? NaN;
const isPlain = (frame: Frame) => frame[3] === 0;

console.table(
    globSync(path.join(process.argv[2]!, '**/*.json')).toSorted().map((file) => {
        const { run, badStartedAt, badEndedAt, bytes, logs } = JSON.parse(readFileSync(file, 'utf8'));
        const frames = readFileSync(`${file}.frames.jsonl`, 'utf8').trimEnd().split('\n')
            .map((line) => JSON.parse(line) as Frame)
            .filter(([first]) => first >= badStartedAt && first < badEndedAt);
        const up = frames.filter(([, , way]) => way === 'up');
        const down = frames.filter(([, , way]) => way === 'down');
        const live = down.filter(([, , , , , , name]) => name === 'live');
        const isWhileArriving = ([at, , , , , connection]: Frame) =>
            up.some(([first, last, , isCompressed, , own]) =>
                own === connection && isCompressed === 1 && first < at && at < last
            );
        const seconds = (badEndedAt - badStartedAt) / 1000;
        const weak = run.weak[0];
        const unsent = logs[weak].seconds.filter(([at]: number[]) => at! >= badStartedAt && at! < badEndedAt)
            .map(([, held]: number[]) => held!);
        const measures = readMeasures(file);
        return {
            run: path.relative(process.argv[2]!, file).replace('.json', ''),
            'live plain %': toPercent(live, isPlain),
            'all down plain %': toPercent(down, isPlain),
            'plain % while a frame arrives': toPercent(down.filter(isWhileArriving), isPlain),
            'plain % else': toPercent(down.filter((frame) => !isWhileArriving(frame)), isPlain),
            'a frame arrives, % of time': (100 *
                up.reduce((sum, [first, last, , isCompressed]) => sum + (isCompressed === 1 ? last - first : 0), 0) /
                (1000 * seconds)).toFixed(1),
            'live bytes, median': toMedian(live.map(([, , , , length]) => length)),
            'up kbit/s': (bytes[weak].up * 8 / 1000 / seconds).toFixed(0),
            'down kbit/s': (bytes[weak].down * 8 / 1000 / seconds).toFixed(0),
            'page unsent, median': toMedian(unsent),
            'page unsent > 0, %': toPercent(unsent, (held) => (held as number) > 0),
            'live to it in 1 s, %': measures.liveTo.toFixed(1),
            'unknown class': down.filter(([, , , , , , name]) => name === 'unknown').length
        };
    })
);
