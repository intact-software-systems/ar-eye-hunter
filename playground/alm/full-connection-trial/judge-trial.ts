import { globSync } from 'node:fs';
import path from 'node:path';

import { readTrial } from './read-trial.ts';

/**
 * Tables of the measures of a directory of runs named `<carrier>-<way>-<block>.json`, and each way against A, block by
 * block. Usage: tsx judge-trial.ts <directory> [way to compare against]
 */
const [directory, against = 'A'] = process.argv.slice(2);
type Read = ReturnType<typeof readTrial>;

const both = (read: Read, kind: string, directions: readonly string[]): number => {
    const cells = directions.flatMap((direction) => read.delivery[`${kind}/${direction}`] ?? []);
    const due = cells.reduce((sum, cell) => sum + cell.due, 0);
    return cells.reduce((sum, cell) => sum + cell.due * cell.onTime, 0) / due * 100;
};
const WEAK = ['out', 'in'];
const ALL = ['out', 'in', 'good'];
const MEASURES: Readonly<Record<string, (read: Read) => number>> = {
    'command %': (read) => both(read, 'command', read.uplinkUsed.length > 0 ? WEAK : ALL),
    'connected %': (read) => {
        const judged = read.floor.filter((floor) => floor.weak || read.uplinkUsed.length === 0);
        return judged.reduce((sum, floor) => sum + 100 - floor.awaySeconds / read.badSeconds * 100, 0) / judged.length;
    },
    'notification %': (read) => both(read, 'notification', read.uplinkUsed.length > 0 ? WEAK : ALL),
    'live %': (read) => both(read, 'live', read.uplinkUsed.length > 0 ? WEAK : ALL),
    'healthy live %': (read) => both(read, 'live', ['good']),
    'live p50 ms': (read) => read.delivery['live/good']?.p50 ?? NaN,
    'wrongly failed': (read) => read.endedWronglyFailed,
    'clock failures': (read) => read.floor.reduce((sum, floor) => sum + floor.clockFailures, 0),
    'live refused %': (read) => read.liveRefused / read.liveOffered * 100,
    'good again s': (read) => read.goodAgainAfterS,
    'uplink %': (read) => (read.uplinkUsed[0] ?? NaN) * 100,
    'cpu %': (read) => read.processorBusy * 100
};

const runs = globSync(path.join(directory!, '*.json')).map((file) => {
    const [, carrier, way, block] = /^(ws|rtc-with-ws-fallback|rtc)-(.+?)-?(\d*)\.json$/.exec(path.basename(file))!;
    return { carrier: carrier!, way: way!, block: Number(block || 1), read: readTrial(file) };
});
for (const carrier of ['ws', 'rtc', 'rtc-with-ws-fallback']) {
    const ways = [...new Set(runs.filter((run) => run.carrier === carrier).map(({ way }) => way))].sort();
    if (ways.length === 0) {
        continue;
    }
    console.log(
        `\n### ${carrier}\n\n| Way | ${Object.keys(MEASURES).join(' | ')} |\n| --- |${
            ' --- |'.repeat(Object.keys(MEASURES).length)
        }`
    );
    for (const way of ways) {
        const own = runs.filter((run) => run.carrier === carrier && run.way === way);
        const cells = Object.values(MEASURES).map((measure) => toRange(own.map(({ read }) => measure(read))));
        console.log(`| ${way} (${own.length}) | ${cells.join(' | ')} |`);
    }
    for (const way of ways.filter((one) => one !== against)) {
        const texts = Object.entries(MEASURES).flatMap(([name, measure]) => {
            const differences = runs.filter((run) => run.carrier === carrier && run.way === way).flatMap((run) => {
                const base = runs.find((one) =>
                    one.carrier === carrier && one.way === against && one.block === run.block
                );
                return base === undefined ? [] : [measure(run.read) - measure(base.read)];
            });
            if (differences.length < 5 || differences.some(Number.isNaN)) {
                return [];
            }
            const mean = differences.reduce((sum, one) => sum + one, 0) / differences.length;
            const spread = Math.sqrt(
                differences.reduce((sum, one) => sum + (one - mean) ** 2, 0) / (differences.length - 1)
            );
            // Student's t for the 95 % interval; only sets of five are judged.
            const half = 2.78 * spread / Math.sqrt(differences.length);
            return [`${name} ${mean.toFixed(1)} ± ${half.toFixed(1)}${Math.abs(mean) > half ? ' CLEAR' : ''}`];
        });
        if (texts.length > 0) {
            console.log(`\n${way} less ${against}: ${texts.join('; ')}`);
        }
    }
}

function toRange(values: readonly number[]): string {
    const low = Math.round(Math.min(...values));
    const high = Math.round(Math.max(...values));
    return Number.isNaN(low) ? '-' : low === high ? `${low}` : `${low} to ${high}`;
}
