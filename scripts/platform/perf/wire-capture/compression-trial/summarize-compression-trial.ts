import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import type { TrialResult } from './compression-trial-result.ts';
import { SOCKET_COMPRESSION_MODES } from './socket-compression-modes.ts';

/** Prints what `trial-compression.ts` measured: the median of the repeats with their range. */
const folder = path.resolve(import.meta.dirname, '../../../../../tmp/perf/wire/compression');
const results: readonly TrialResult[] = await Promise.all(
    (await readdir(folder)).map(async (name) => JSON.parse(await readFile(path.join(folder, name), 'utf8')))
);
console.log('| Member | Mode | received KiB/s | left of received | sent KiB/s | left of sent | API CPU % |');
console.log('| --- | --- | --- | --- | --- | --- | --- |');
for (const workload of new Set(results.map((result) => result.workload))) {
    for (const index of [0, 1]) {
        for (const mode of Object.keys(SOCKET_COMPRESSION_MODES)) {
            const runs = results.filter((result) => result.workload === workload && result.mode === mode);
            const cells = (['received', 'sent'] as const).flatMap((direction) => {
                const sizes = runs.map(({ members, seconds }) => ({ ...members[index][direction], seconds }));
                return [
                    formatRange(sizes.map(({ wire, seconds }) => wire / 1024 / seconds), 2),
                    formatRange(sizes.map(({ wire, frames }) => 100 * wire / frames), 1)
                ];
            });
            const cpu = formatRange(runs.map(({ apiCpuMs, seconds }) => apiCpuMs / seconds / 10), 0);
            console.log(`| ${[`${workload} ${runs[0].members[index].role}`, mode, ...cells, cpu].join(' | ')} |`);
        }
    }
}

function formatRange(values: readonly number[], digits: number): string {
    const sorted = values.toSorted((left, right) => left - right);
    const median = sorted[Math.floor(sorted.length / 2)];
    return `${median.toFixed(digits)} (${sorted[0].toFixed(digits)}–${sorted.at(-1)!.toFixed(digits)})`;
}
