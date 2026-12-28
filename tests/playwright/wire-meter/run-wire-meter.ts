import { spawnSync } from 'node:child_process';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import {
    computeWireBudgetVerdicts,
    type WireBudgetRun
} from '../../../packages/shared-test/wire-meter/compute-wire-budget-verdicts.ts';
import type { WireFigures } from '../../../packages/shared-test/wire-meter/compute-wire-figures.ts';
import { toWireBudgetReport } from '../../../packages/shared-test/wire-meter/to-wire-budget-report.ts';
import { toWireReport } from '../../../packages/shared-test/wire-meter/to-wire-report.ts';
import { WIRE_BUDGETS } from '../../../packages/shared-test/wire-meter/wire-budgets.ts';
import { WIRE_FIGURES_DIRECTORY } from './wire-meter-services.ts';

const REPORT_COMPRESSIONS = ['off', 'dedicated'];
const REPORT_RUNS = [1, 2];
const BUDGET_RUNS = [1, 2, 3];
/** The workloads that a budget names. */
const BUDGET_SPECS = ['grumpy-town-wire.spec.ts'];

const { budgets } = parseArgs({ options: { budgets: { type: 'boolean', default: false } } }).values;

await rm(WIRE_FIGURES_DIRECTORY, { recursive: true, force: true });
await mkdir(WIRE_FIGURES_DIRECTORY, { recursive: true });
if (budgets) {
    await checkBudgets();
}
else {
    await measureEveryWorkload();
}

async function measureEveryWorkload(): Promise<void> {
    for (const compression of REPORT_COMPRESSIONS) {
        for (const run of REPORT_RUNS) {
            if (!measure(run, [], { RALLAR_WS_COMPRESSION: compression })) {
                throw new Error(`Run ${run} with compression ${compression} failed.`);
            }
        }
    }
    await writeReport('report.md', toWireReport(await readWindows()));
}

/** Leaves the compression to the server, so that a budget also notices another default. */
async function checkBudgets(): Promise<void> {
    const runs: WireBudgetRun[] = [];
    for (const run of BUDGET_RUNS) {
        const succeeded = measure(run, BUDGET_SPECS, {});
        runs.push({ run, windows: succeeded ? (await readWindows()).filter((window) => window.run === run) : [] });
    }
    const verdicts = computeWireBudgetVerdicts(WIRE_BUDGETS, runs);
    await writeReport('budget-report.md', toWireBudgetReport(verdicts));
    process.exitCode = verdicts.every(({ outcome }) => outcome === 'within') ? 0 : 1;
}

/**
 * Whether the run succeeded. Each one starts its own servers, so no run carries the sessions and rooms an earlier one
 * left behind. Without specs it measures every workload.
 */
function measure(run: number, specs: readonly string[], environment: Readonly<Record<string, string>>): boolean {
    const { status } = spawnSync(
        'npx',
        [
            'playwright',
            'test',
            ...specs,
            '--config',
            'tests/playwright/wire-meter/playwright.config.ts',
            '--trace',
            'off'
        ],
        { stdio: 'inherit', env: { ...process.env, ...environment, WIRE_METER_RUN: String(run) } }
    );
    return status === 0;
}

async function readWindows(): Promise<readonly WireFigures[]> {
    const names = (await readdir(WIRE_FIGURES_DIRECTORY)).filter((name) => name.endsWith('.json')).sort();
    return await Promise.all(
        names.map(async (name) =>
            JSON.parse(await readFile(path.join(WIRE_FIGURES_DIRECTORY, name), 'utf8')) as WireFigures
        )
    );
}

async function writeReport(name: string, report: string): Promise<void> {
    await writeFile(path.join(WIRE_FIGURES_DIRECTORY, name), report);
    console.log(report);
}
