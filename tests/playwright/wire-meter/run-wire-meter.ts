import { spawnSync } from 'node:child_process';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import {
    computeWireBudgetVerdict,
    type WireBudgetRun,
    type WireBudgetVerdict
} from '../../../packages/shared-test/wire-meter/compute-wire-budget-verdict.ts';
import type { WireFigures } from '../../../packages/shared-test/wire-meter/compute-wire-figures.ts';
import {
    toWireBudgetAnnotations,
    toWireBudgetReport
} from '../../../packages/shared-test/wire-meter/to-wire-budget-report.ts';
import { toWireReport } from '../../../packages/shared-test/wire-meter/to-wire-report.ts';
import { WIRE_BUDGETS, type WireBudget } from '../../../packages/shared-test/wire-meter/wire-budgets.ts';
import { BUDGET_WORKLOAD, WIRE_BUDGET_REPORT_NAME, WIRE_FIGURES_DIRECTORY } from './wire-meter-services.ts';

const REPORT_COMPRESSIONS = ['off', 'dedicated'];
const REPORT_RUNS = [1, 2];
const BUDGET_RUNS = [1, 2, 3];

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
            if (!measure(run, { RALLAR_WS_COMPRESSION: compression })) {
                throw new Error(`Run ${run} with compression ${compression} failed.`);
            }
        }
    }
    await writeReport('report.md', toWireReport(await readWindows()));
}

async function checkBudgets(): Promise<void> {
    const verdicts: WireBudgetVerdict[] = [];
    for (const budget of WIRE_BUDGETS) {
        verdicts.push(await checkBudget(budget));
    }
    await writeReport(WIRE_BUDGET_REPORT_NAME, toWireBudgetReport(verdicts));
    if (process.env.GITHUB_ACTIONS === 'true') {
        console.log(toWireBudgetAnnotations(verdicts).join('\n'));
    }
    process.exitCode = verdicts.every(({ outcome }) => outcome === 'within') ? 0 : 1;
}

/**
 * In runs of its own, so that a workload that fails leaves the other budgets judged. It leaves the compression to the
 * server, so that a budget also notices another default.
 */
async function checkBudget(budget: WireBudget): Promise<WireBudgetVerdict> {
    const runs: WireBudgetRun[] = [];
    for (const run of BUDGET_RUNS) {
        const failed = !measure(run, { [BUDGET_WORKLOAD]: budget.workload });
        runs.push({ run, failed, windows: (await readWindows()).filter((window) => window.run === run) });
    }
    return computeWireBudgetVerdict(budget, runs);
}

/**
 * Whether the run succeeded. Each one starts its own servers, so no run carries the sessions and rooms an earlier one
 * left behind.
 */
function measure(run: number, environment: Readonly<Record<string, string>>): boolean {
    const { status } = spawnSync(
        'npx',
        ['playwright', 'test', '--config', 'tests/playwright/wire-meter/playwright.config.ts', '--trace', 'off'],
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
