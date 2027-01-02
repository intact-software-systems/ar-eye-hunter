import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import type {
    WireDirectionFigures,
    WireFigures,
    WireMemberFigures
} from '@shared-test/wire-meter/compute-wire-figures.ts';
import { IDLE_ROOM_WORKLOAD, TOWN_MATCH_TOPIC_ID, TOWN_WORKLOAD } from '@shared-test/wire-meter/wire-budgets.ts';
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
const FRAME_COUNT = 200;
const RENEWAL_COUNT = 19;
const FAILED: PlayedRun = { exitCode: 1, window: undefined };

const IDLE_RUNS = [1, 2, 3].map((run) => toIdleRun(run, 2_100));

const STAND_IN_FOR_NPX = `#!/bin/bash
name="$WIRE_METER_BUDGET_WORKLOAD-$WIRE_METER_RUN"
echo "$name" >>npx.log
if [ -f "played-$name.json" ]; then
  cp "played-$name.json" "${WIRE_FIGURES_DIRECTORY}/$name.json"
fi
exit "$(cat "played-$name.exit")"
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

function toDirection(plain: number, wireBytes: number): WireDirectionFigures {
    const stream = { plain, deflated: wireBytes, resetDeflated: wireBytes };
    return {
        captured: stream,
        platformUnnested: stream,
        fullyUnnested: stream,
        headerByteLength: 0,
        connectionByteLength: wireBytes,
        messages: []
    };
}

function toPlayedRun(workload: string, run: number, member: Omit<WireMemberFigures, 'heartbeats'>): PlayedRun {
    const window: WireFigures = {
        workload,
        compression: 'server-default',
        run,
        windowMs: 20_000,
        serverBytesByTopicId: {},
        serverCompressesFromCharacters: 256,
        pacingTopicId: null,
        members: Array.from({ length: 2 }, () => ({ ...member, heartbeats: member.http }))
    };
    return { exitCode: 0, window: JSON.stringify(window) };
}

interface TownRunOptions {
    readonly exitCode?: number;
    readonly plainBytesPerFrame?: number;
}

function toTownRun(
    run: number,
    wireBytesPerFrame: number,
    { exitCode = 0, plainBytesPerFrame = 5_700 }: TownRunOptions = {}
): PlayedRun {
    const received = {
        ...toDirection(plainBytesPerFrame * FRAME_COUNT, wireBytesPerFrame * FRAME_COUNT),
        messages: [{
            topicId: TOWN_MATCH_TOPIC_ID,
            typeId: 'grumpy-town.match.frame',
            count: FRAME_COUNT,
            byteLength: 5_500 * FRAME_COUNT,
            deflatedByteLength: 87_000
        }]
    };
    const played = toPlayedRun(TOWN_WORKLOAD, run, {
        role: 'guest',
        directions: { received, sent: received },
        httpConnectionBytes: null,
        http: { count: 0, receivedBytes: 0, sentBytes: 0 },
        exchanges: {
            count: 0,
            http2Count: 0,
            plainReceivedBytes: 0,
            roomRenewals: {
                count: 0,
                preflightCount: 0,
                compressedCount: 0,
                receivedBytes: 0,
                listedSessionCounts: []
            }
        }
    });
    return { ...played, exitCode };
}

function toIdleRun(run: number, wireBytesPerRenewal: number): PlayedRun {
    const direction = toDirection(500, 100);
    const httpBytes = { received: wireBytesPerRenewal * RENEWAL_COUNT - 100, sent: 0 };
    return toPlayedRun(IDLE_ROOM_WORKLOAD, run, {
        role: 'creator',
        directions: { received: direction, sent: direction },
        httpConnectionBytes: httpBytes,
        http: { count: RENEWAL_COUNT, receivedBytes: 1_700 * RENEWAL_COUNT, sentBytes: 0 },
        exchanges: {
            count: 2 * RENEWAL_COUNT,
            http2Count: 2 * RENEWAL_COUNT,
            plainReceivedBytes: 7_000 * RENEWAL_COUNT,
            roomRenewals: {
                count: RENEWAL_COUNT,
                preflightCount: RENEWAL_COUNT,
                compressedCount: RENEWAL_COUNT,
                receivedBytes: 1_700 * RENEWAL_COUNT,
                listedSessionCounts: [2]
            }
        }
    });
}

function checkBudgets(townRuns: readonly PlayedRun[], idleRuns: readonly PlayedRun[] = IDLE_RUNS) {
    for (const [workload, runs] of [[TOWN_WORKLOAD, townRuns], [IDLE_ROOM_WORKLOAD, idleRuns]] as const) {
        for (const [index, { exitCode, window }] of runs.entries()) {
            const name = path.join(workingDirectory, `played-${workload}-${index + 1}`);
            writeFileSync(`${name}.exit`, String(exitCode));
            if (window !== undefined) {
                writeFileSync(`${name}.json`, window);
            }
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

it('passes when three runs of each budget are within its limits', () => {
    const { status, stdout, report } = checkBudgets([toTownRun(1, 370), toTownRun(2, 410), toTownRun(3, 390)]);

    expect(status).toBe(0);
    expect(report).toContain('## within');
    expect(report).toMatch(/Run 1: within; 370\.0 B.*\n- Run 2: within; 410\.0 B.*\n- Run 3: within; 390\.0 B/u);
    expect(stdout).toContain('::notice title=Wire budget within::');
    expect(report).toContain('Run 3: within; 2100.0 B');
    expect(readFileSync(path.join(workingDirectory, 'npx.log'), 'utf8').trim().split('\n')).toEqual([
        'town-moving-1',
        'town-moving-2',
        'town-moving-3',
        'room-idle-1s-1',
        'room-idle-1s-2',
        'room-idle-1s-3'
    ]);
});

it('judges each budget by its own runs, so that one that failed leaves the other judged', () => {
    const { status, report } = checkBudgets([FAILED, FAILED, FAILED], [IDLE_RUNS[0], toIdleRun(2, 2_251), IDLE_RUNS[2]]);

    expect(status).toBe(1);
    expect(report).toContain('## NOT MEASURED: All that a moving Grumpy Town guest');
    expect(report).toContain('## EXCEEDED: All that a member of an idle room');
    expect(report).toContain('Run 2: EXCEEDED; 2251.0 B');
});

it('fails on one run slightly above the limit', () => {
    const { status, stdout, report } = checkBudgets([toTownRun(1, 370), toTownRun(2, 410.005), toTownRun(3, 390)]);

    expect(status).toBe(1);
    expect(report).toContain('## EXCEEDED');
    expect(report).toContain('Run 2: EXCEEDED; 410.1 B');
    expect(stdout).toContain('::error title=Wire budget EXCEEDED::');
});

it('fails on a Town run above the limit before compression that compresses well', () => {
    const { status, stdout, report } = checkBudgets([
        toTownRun(1, 370),
        toTownRun(2, 370, { plainBytesPerFrame: 6_000 }),
        toTownRun(3, 370, { plainBytesPerFrame: 6_001 })
    ]);

    expect(status).toBe(1);
    expect(report).toMatch(/Run 2: within; .*\n- Run 3: EXCEEDED; 370\.0 B on the wire .* 6001\.0 B for each before compression/u);
    expect(stdout).toContain('of at most 410 B (6000 B before compression) (RW33, RW32).');
});

it('does not count a run that wrote its window and then failed', () => {
    const { status, report } = checkBudgets([toTownRun(1, 370), toTownRun(2, 370), toTownRun(3, 470, { exitCode: 1 })]);

    expect(status).toBe(1);
    expect(report).toContain('## NOT MEASURED');
    expect(report).toMatch(/Run 3: NOT MEASURED; it failed.*470\.0 B/u);
});

it('fails when every run does, and shows no figure an earlier check left behind', () => {
    writeFileSync(path.join(path.dirname(toReportPath()), 'town-moving-1.json'), toTownRun(1, 370).window ?? '');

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
