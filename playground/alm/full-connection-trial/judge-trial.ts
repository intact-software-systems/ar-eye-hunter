import { globSync } from 'node:fs';
import path from 'node:path';

import { readMeasures, type Measures } from './read-measures.ts';

/**
 * Judges the runs of one condition and carrier by the rules in `../alm-full-connection-trial.md`: every way against
 * another, block by block, blocks 6 to 10 averaged with 1 to 5 first.
 * Usage: node judge-trial.ts <directory of the condition> [way to compare against]
 */
const BLOCKS = 5;
/** Student's t for the 95 % interval of five pairs. */
const T_OF_FIVE = 2.78;
const [directory, against = 'A'] = process.argv.slice(2);

const runs = globSync(path.join(directory!, '*.json')).map((file) => {
    const [, carrier, way, block] = /^(.+)-([A-Z]+)-(\d+)\.json$/.exec(path.basename(file))!;
    return { carrier: carrier!, way: way!, block: Number(block), measures: readMeasures(file) };
});
for (
    const [key, count] of Object.entries(Object.groupBy(runs, ({ carrier, way }) => `${carrier}-${way}`)).map(
        ([key, all]) => [key, all!.length] as const
    )
) {
    if (count !== BLOCKS && count !== 2 * BLOCKS) {
        console.log(`NOT JUDGED: ${key} has ${count} runs, not ${BLOCKS} or ${2 * BLOCKS}`);
    }
}
const names = Object.keys(runs[0]!.measures) as (keyof Measures)[];

for (const carrier of new Set(runs.map((run) => run.carrier))) {
    const own = runs.filter((run) => run.carrier === carrier);
    const ways = [...new Set(own.map(({ way }) => way))].sort();
    console.log(`\n${path.basename(directory!)} ${carrier}, lowest to highest run`);
    console.table(Object.fromEntries(names.map((name) => [
        name,
        Object.fromEntries(ways.map((way) => {
            const values = own.filter((run) => run.way === way).map(({ measures }) => measures[name]);
            return [
                `${way} (${values.length})`,
                `${Math.min(...values).toFixed(1)} to ${Math.max(...values).toFixed(1)}`
            ];
        }))
    ])));
    for (const way of ways.filter((one) => one !== against)) {
        console.log(`${way} less ${against}`);
        console.table(Object.fromEntries(names.map((name) => [name, toJudgement(own, way, name)])));
    }
}

function toJudgement(own: typeof runs, way: string, name: keyof Measures) {
    const differences = Array.from({ length: BLOCKS }, (_, index) => index + 1).flatMap((block) => {
        const pairs = [block, block + BLOCKS].flatMap((one) => {
            const [value, base] = [way, against].map((name_) =>
                own.find((run) => run.way === name_ && run.block === one)?.measures[name]
            );
            return value === undefined || base === undefined ? [] : [value - base];
        });
        return pairs.length === 0 ? [] : [pairs.reduce((sum, one) => sum + one, 0) / pairs.length];
    });
    const mean = differences.reduce((sum, one) => sum + one, 0) / differences.length;
    const variance = differences.reduce((sum, one) => sum + (one - mean) ** 2, 0) / (differences.length - 1);
    const half = T_OF_FIVE * Math.sqrt(variance / differences.length);
    return {
        pairs: differences.length,
        mean: mean.toFixed(1),
        half: half.toFixed(1),
        clear: differences.length === BLOCKS && Math.abs(mean) > half
    };
}
