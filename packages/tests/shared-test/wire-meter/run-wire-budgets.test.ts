import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import type { WireDirectionFigures, WireFigures } from '@shared-test/wire-meter/compute-wire-figures.ts';
import {
    WIRE_BUDGET_REPORT_NAME,
    WIRE_FIGURES_DIRECTORY
} from '../../../../tests/playwright/wire-meter/wire-meter-services.ts';

/** What a run of the stand-in for Playwright leaves behind. */
interface PlayedRun {
    readonly exitCode: number;
    readonly window: string | undefined;
}

const REPOSITORY = path.resolve(import.meta.dirname, '../../../..');
const MESSAGE_COUNT = 200;
const FAILED: PlayedRun = { exitCode: 1, window: undefined };

const STAND_IN_FOR_NPX = `#!/bin/bash
echo "budget workloads only: $WIRE_METER_BUDGET_WORKLOADS_ONLY" >>npx.log
if [ -f "run-$WIRE_METER_RUN.json" ]; then
  cp "run-$WIRE_METER_RUN.json" "${WIRE_FIGURES_DIRECTORY}/town-moving-$WIRE_METER_RUN.json"
fi
exit "$(cat "run-$WIRE_METER_RUN.exit")"
`;

let workingDirectory: string;

/** npm runs a script in the folder of its package.json, so the real command writes its figures in here. */
beforeEach(() => {
    workingDirectory = mkdtempSync(path.join(tmpdir(), 'wire-budgets-'));
    copyFileSync(path.join(REPOSITORY, 'package.json'), path.join(workingDirectory, 'package.json'));
    symlinkSync(path.join(REPOSITORY, 'tests'), path.join(workingDirectory, 'tests'));
    mkdirSync(path.join(workingDirectory, 'bin'));
    writeFileSync(path.join(workingDirectory, 'bin/npx'), STAND_IN_FOR_NPX, { mode: 0o755 });
    mkdirSync(path.join(workingDirectory, WIRE_FIGURES_DIRECTORY), { recursive: true });
    writeFileSync(toReportPath(), 'an older report');
});

afterEach(() => {
    rmSync(workingDirectory, { recursive: true, force: true });
});

function toReportPath(): string {
    return path.join(workingDirectory, WIRE_FIGURES_DIRECTORY, WIRE_BUDGET_REPORT_NAME);
}

function toRun(run: number, wireBytesPerMessage: number, exitCode = 0): PlayedRun {
    const wireBytes = wireBytesPerMessage * MESSAGE_COUNT;
    const stream = { plain: 1_800_000, deflated: wireBytes, resetDeflated: 380_000 };
    const received: WireDirectionFigures = {
        captured: stream,
        platformUnnested: stream,
        fullyUnnested: stream,
        headerByteLength: 0,
        connectionByteLength: wireBytes,
        messages: [{
            topicId: 'app.grumpy-town.match',
            typeId: 'grumpy-town.match.frame',
            count: MESSAGE_COUNT,
            byteLength: 1_700_000,
            deflatedByteLength: 87_000
        }]
    };
    const http = { count: 0, receivedBytes: 0, sentBytes: 0 };
    const window: WireFigures = {
        workload: 'town-moving',
        compression: 'server-default',
        run,
        windowMs: 20_000,
        serverBytesByTopicId: {},
        serverCompressesFromCharacters: 256,
        pacingTopicId: 'app.grumpy-town.match',
        members: [{ role: 'guest', directions: { received, sent: received }, http, heartbeats: http }]
    };
    return { exitCode, window: JSON.stringify(window) };
}

function checkBudgets(runs: readonly PlayedRun[]) {
    for (const [index, { exitCode, window }] of runs.entries()) {
        const name = path.join(workingDirectory, `run-${index + 1}`);
        writeFileSync(`${name}.exit`, String(exitCode));
        if (window !== undefined) {
            writeFileSync(`${name}.json`, window);
        }
    }
    const { status, stdout } = spawnSync('npm', ['run', '--silent', 'perf:wire:budgets'], {
        cwd: workingDirectory,
        encoding: 'utf8',
        env: {
            ...process.env,
            GITHUB_ACTIONS: 'true',
            PATH: [path.join(workingDirectory, 'bin'), path.dirname(process.execPath), process.env.PATH].join(':')
        }
    });
    const report = existsSync(toReportPath()) ? readFileSync(toReportPath(), 'utf8') : undefined;
    return { status, stdout, report };
}

it('passes three runs within the limit', () => {
    const { status, stdout, report } = checkBudgets([toRun(1, 600), toRun(2, 700), toRun(3, 650)]);

    expect(status).toBe(0);
    expect(report).toContain('## within');
    expect(report).toMatch(/Run 1: within; 600\.0 B.*\n- Run 2: within; 700\.0 B.*\n- Run 3: within; 650\.0 B/u);
    expect(stdout).toContain('::notice title=Wire budget within::');
    expect(readFileSync(path.join(workingDirectory, 'npx.log'), 'utf8')).toBe('budget workloads only: 1\n'.repeat(3));
});

it('fails on one run slightly above the limit', () => {
    const { status, stdout, report } = checkBudgets([toRun(1, 600), toRun(2, 700.005), toRun(3, 650)]);

    expect(status).toBe(1);
    expect(report).toContain('## EXCEEDED');
    expect(report).toContain('Run 2: EXCEEDED; 700.1 B');
    expect(stdout).toContain('::error title=Wire budget EXCEEDED::');
});

it('does not count a run that wrote its window and then failed', () => {
    const { status, report } = checkBudgets([toRun(1, 600), toRun(2, 600), toRun(3, 710, 1)]);

    expect(status).toBe(1);
    expect(report).toContain('## NOT MEASURED');
    expect(report).toMatch(/Run 3: NOT MEASURED; it failed.*710\.0 B/u);
});

it('fails when every run does, and shows no figure an earlier check left behind', () => {
    writeFileSync(path.join(path.dirname(toReportPath()), 'town-moving-1.json'), toRun(1, 600).window ?? '');

    const { status, stdout, report } = checkBudgets([FAILED, FAILED, FAILED]);

    expect(status).toBe(1);
    expect(report?.match(/NOT MEASURED/gu)).toHaveLength(4);
    expect(report).not.toContain('600.0 B');
    expect(stdout).toContain('::warning title=Wire budget NOT MEASURED::');
});

it('leaves no older report behind when it breaks off itself', () => {
    const { status, report } = checkBudgets([{ exitCode: 0, window: '{"cut":' }, FAILED, FAILED]);

    expect(status).toBe(1);
    expect(report).toBeUndefined();
});
