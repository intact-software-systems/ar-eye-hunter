import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';

import { toJudgedEdgeTrialRun } from '../run/compute-edge-trial-verdict.ts';
import type { EdgeTrialRun } from '../run/run-edge-trial.ts';
import { computeClosedLinkFigures, type ClosedLinkMessageFigures } from './compute-closed-link-figures.ts';

/** Prints what a closed link did to each stored run: `judge-closed-link.ts <directory of run JSON files>...` */
const { positionals } = parseArgs({ allowPositionals: true });

for (const directory of positionals) {
    for (const name of (await readdir(directory)).filter((entry) => entry.endsWith('.json')).sort()) {
        const run: EdgeTrialRun = JSON.parse(await readFile(join(directory, name), 'utf8'));
        const figures = computeClosedLinkFigures(run);
        if (figures !== undefined) {
            const { whileClosed, otherwise, probe, ...link } = figures;
            const { voidReasons } = toJudgedEdgeTrialRun(basename(directory), run);
            console.log(
                `\n${basename(directory)}/${name}: ${voidReasons.join(', ') || 'counted'}, host ${
                    run.hostBusyShare.toFixed(2)
                }`
            );
            console.log(`  link     ${JSON.stringify(link)}`);
            console.log(`  probe    ${JSON.stringify(probe)}`);
            console.log(`  closed   ${toMessageLine(whileClosed)}`);
            console.log(`  open     ${toMessageLine(otherwise)}`);
        }
    }
}

function toMessageLine({ messages, pairs, missed, late, toldFailed, falselyFailed }: ClosedLinkMessageFigures): string {
    return `${messages} messages, ${pairs} pairs: ${missed} missed, ${late} late; ` +
        `${toldFailed} told failed, ${falselyFailed} of them although everyone had it`;
}
