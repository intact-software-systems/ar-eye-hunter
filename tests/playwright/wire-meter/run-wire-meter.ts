import { spawnSync } from 'node:child_process';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { WireFigures } from '../../../packages/shared-test/wire-meter/compute-wire-figures.ts';
import { toWireReport } from '../../../packages/shared-test/wire-meter/to-wire-report.ts';
import { WIRE_FIGURES_DIRECTORY } from './wire-meter-services.ts';

const COMPRESSIONS = ['off', 'dedicated'];
const RUNS = ['1', '2'];

await rm(WIRE_FIGURES_DIRECTORY, { recursive: true, force: true });
for (const compression of COMPRESSIONS) {
    for (const run of RUNS) {
        measure(compression, run);
    }
}
await writeReport();

/** Each run starts its own servers, so no run carries the sessions and rooms an earlier one left behind. */
function measure(compression: string, run: string): void {
    const { status } = spawnSync(
        'npx',
        ['playwright', 'test', '--config', 'tests/playwright/wire-meter/playwright.config.ts', '--trace', 'off'],
        {
            stdio: 'inherit',
            env: { ...process.env, RALLAR_WS_COMPRESSION: compression, WIRE_METER_RUN: run }
        }
    );
    if (status !== 0) {
        throw new Error(`Run ${run} with compression ${compression} failed.`);
    }
}

async function writeReport(): Promise<void> {
    const names = (await readdir(WIRE_FIGURES_DIRECTORY)).filter((name) => name.endsWith('.json')).sort();
    const windows = await Promise.all(
        names.map(async (name) =>
            JSON.parse(await readFile(path.join(WIRE_FIGURES_DIRECTORY, name), 'utf8')) as WireFigures
        )
    );
    const report = toWireReport(windows);
    await writeFile(path.join(WIRE_FIGURES_DIRECTORY, 'report.md'), report);
    console.log(report);
}
