import { appendFileSync } from 'node:fs';

import { getAlmSevereEntryLimitOfBuild } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/get-alm-severe-entry-limit-of-build.ts';

import { computeAlmSevereObservationPlan } from './compute-alm-severe-observation-plan.ts';

/** Prints the plan, or why there is none, and hands the plan to the workflow's other jobs through `GITHUB_OUTPUT`. */
const planned = computeAlmSevereObservationPlan({
    conditions: process.env.ALM_SEVERE_CONDITIONS ?? '',
    carriers: process.env.ALM_SEVERE_CARRIERS ?? '',
    seeds: process.env.ALM_SEVERE_SEEDS ?? '',
    repeats: process.env.ALM_SEVERE_REPEATS ?? ''
}, getAlmSevereEntryLimitOfBuild());

if (planned.right === undefined) {
    console.log(`No run is started: ${(planned.left ?? []).join('; ')}`);
    process.exitCode = 1;
}
else {
    const { jobs, asked, refusals } = planned.right;
    const matrix = jobs.map(({ conditions, ...job }) => ({ ...job, conditions: conditions.join(' ') }));
    const cells = asked.map(({ condition, carrier, runs }) => `${condition}/${carrier}=${runs}`);
    console.log(`${jobs.length} jobs, ${jobs.flatMap(({ conditions }) => conditions).length} runs.`);
    refusals.forEach((reason) => console.log(`Not run, since this build refuses it: ${reason}.`));
    if (process.env.GITHUB_OUTPUT !== undefined) {
        appendFileSync(
            process.env.GITHUB_OUTPUT,
            `jobs=${JSON.stringify(matrix)}\nasked=${cells.join(' ')}\nrefusals=${refusals.join('; ')}\n`
        );
    }
}
