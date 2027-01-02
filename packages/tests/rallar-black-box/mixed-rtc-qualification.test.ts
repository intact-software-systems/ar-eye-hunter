import { spawnSync } from 'node:child_process';
import {
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

import { load } from 'js-yaml';
import { expect, it } from 'vitest';

import { computeFleetIceReport } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-ice-report.ts';
import { computeMixedFleet } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';

import { createQualifiedAgent } from '../shared-test/distributed-artifact-analysis/mixed-rtc/qualification/qualified-agent-fixture.ts';

const commit = 'a'.repeat(40);
const apiBuild = 'b'.repeat(40);
const pins = ['--commit', commit, '--api-build', apiBuild, '--spa-asset', 'index-X_2.js'];
const approval = ['--qualify', '15', ...pins, '--peak', '15', '--cloudflare-minutes', '315', '--allow-15'];
const pairApproval = ['--qualify', '1', ...pins, '--peak', '1', '--cloudflare-minutes', '15'];

it.each(['lateVisibility', 'lateFinalRead', 'gateway', 'pendingJobs', 'pendingSteps'])(
    'recovers from %s without repeating dispatch or acquisition',
    (scenario) => {
        const result = simulate(scenario, pairApproval);
        expect(result.status, result.output).toBe(0);
        expect(result.events.filter((event) => event.startsWith('dispatch'))).toEqual(['dispatch2']);
        expect(result.events.filter((event) => event === 'create')).toHaveLength(1);
        expect(result.events).not.toContain('cancel');
        expect(result.events.filter((event) => event === 'view2')).toHaveLength(3);
    }
);

it.each(
    [
        ['invisible', 'unavailable', 3, 2, true],
        ['readTimeout', 'timeout', 1, 1, true],
        ['denied', 'read', 1, 1, false],
        ['lateDenied', 'read', 3, 1, true],
        ['badAttempt', 'malformed', 1, 1, true],
        ['malformed', 'malformed', 1, 1, true],
        ['invalidJobs', 'malformed', 1, 1, true],
        ['invalidSteps', 'malformed', 1, 1, true],
        ['wrongAttempt', 'attempt', 1, 0, undefined],
        ['wrongHead', 'commit', 1, 1, true],
        ['completed', 'completed', 1, 0, undefined],
        ['cancelUnavailable', 'read', 1, 3, false]
    ] as const
)('reports the runner failure and bounded cancellation outcome on %s', (scenario, reason, reads, cancels, cancelRequested) => {
    const result = simulate(scenario, approval);
    expect(result.status).toBe(1);
    expect(result.events.filter((event) => event === 'view2')).toHaveLength(reads);
    expect(result.events.filter((event) => event === 'cancel')).toHaveLength(cancels);
    expect(result.events.filter((event) => event.startsWith('dispatch'))).toEqual(['dispatch2']);
    expect(result.events).not.toContain('create');
    const { summary } = result;
    expect(summary).toMatchObject({
        stopReason: 'workflow',
        workflowFailure: { phase: 'runner', reason },
        acquired: 0,
        idle: true,
        cleanup: true
    });
    expect(summary.cancelRequested).toBe(cancelRequested);
});

it.each(
    [
        ['changedHead', 'commit', undefined],
        ['watchInterrupted', 'watch', true],
        ['rerun', 'attempt', undefined]
    ] as const
)('cancels only a still-active original attempt after %s', (scenario, reason, cancelRequested) => {
    const result = simulate(scenario, approval);
    expect(result.status).toBe(1);
    const { summary } = result;
    expect(summary).toMatchObject({ stopReason: 'workflow', workflowFailure: { phase: 'watch', reason }, deleted: 1 });
    expect(summary.cancelRequested).toBe(cancelRequested);
    expect(result.events.includes('cancel')).toBe(cancelRequested === true);
    expect(result.events).not.toContain('dispatch10');
});

it.each([
    ['--qualify-15'],
    ['--qualify', '15'],
    approval.slice(0, -1),
    approval.map((value) => value === '315' ? '314' : value),
    approval.map((value, index) => index === 9 ? '14' : value),
    [...approval, '--peak', '1']
].map((args) => ({ args })))('denies missing or insufficient authority before provider calls $args', ({ args }) => {
    const result = simulate('deny', args);
    expect(result.status).toBe(2);
    expect(result.events).toEqual([]);
});

const repeat = [...approval.map((value) => value === '315' ? '765' : value), '--repeat-15', '3'];

it.each(['repeat', 'secondFailure', 'sameRun', 'noTiming'])('preserves separate attempts and stops on %s', (scenario) => {
    const root = mkdtempSync(join(tmpdir(), 'trials-'));
    const directory = join(root, 'evidence');
    try {
        const result = simulate(scenario, repeat, directory);
        expect(result.status, result.output).toBe(scenario === 'repeat' ? 0 : 1);
        const report = JSON.parse(readFileSync(join(directory, 'comparison.json'), 'utf8'));
        expect(report.passed).toBe(scenario === 'repeat');
        expect(report.attempts).toHaveLength(scenario === 'repeat' ? 5 : scenario === 'noTiming' ? 3 : 4);
        expect(report.attempts[2]).toMatchObject({ planned: 30, runId: '30', cleanup: true });
        if (scenario === 'repeat') {
            expect(report.attempts.slice(2).map((item: { runId: string; }) => item.runId)).toEqual(['30', '31', '32']);
            expect(report.repeatability).toMatchObject({ passed: 3, attempted: 3, required: 3 });
            expect(report.attempts[4]).toMatchObject({ timing: { layoutMs: { measured: 30, max: 500 } }, startupMs: expect.any(Number) });
            expect(report.reservedMinutes).toBe(765);
        }
        else {
            expect(report.attempts.at(-1).passed).toBe(false);
            expect(report.attempts.at(-1).failure).toBe(scenario === 'secondFailure' ? 'delivery' : scenario === 'noTiming' ? 'evidence' : 'infrastructure');
        }
        expect(JSON.stringify(report)).not.toMatch(/private|https?:|sessionId/);
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

it('rejects repeated trials without persistence or full aggregate approval before contacting providers', () => {
    for (const args of [repeat, repeat.map((v) => v === '765' ? '764' : v), [...repeat, '--repeat-15', '3']]) {
        const result = simulate('deny', args);
        expect(result.status).toBe(2);
        expect(result.events).toEqual([]);
    }
});

const scale = [
    '--qualify',
    '50',
    ...pins,
    '--peak',
    '50',
    '--cloudflare-minutes',
    '2265',
    '--allow-15',
    '--repeat-15',
    '3',
    '--allow-25',
    '--allow-50-25',
    '--allow-50'
];
const scaleTo75 = [
    '--qualify',
    '50-25',
    ...pins,
    '--peak',
    '25',
    '--cloudflare-minutes',
    '1515',
    '--allow-15',
    '--repeat-15',
    '3',
    '--allow-25',
    '--allow-50-25'
];

it('requires every size approval, the exact budget and a peak within the target before any dispatch', () => {
    const root = mkdtempSync(join(tmpdir(), 'scale-'));
    try {
        for (
            const args of [
                scale.slice(0, -1),
                scale.filter((v) => v !== '--allow-25'),
                scale.filter((v) => v !== '--allow-50-25'),
                scale.map((v) => v === '2265' ? '2264' : v),
                scale.map((v, i) => i === 9 ? '49' : v),
                scale.filter((_, i) => i !== 13 && i !== 14),
                scaleTo75.slice(0, -1),
                [...scaleTo75, '--allow-50'],
                scaleTo75.map((v) => v === '1515' ? '1514' : v),
                // Cloudflare runs 25 browsers at most on the way to 50 + 25, so a peak of 50 is not approved for it.
                scaleTo75.map((v) => v === '25' ? '50' : v)
            ]
        ) {
            const result = simulate('deny', args, join(root, 'output'));
            expect(result.events).toEqual([]);
            expect(result.status).toBe(2);
        }
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

it('ends at 50 GitHub and 25 Cloudflare browsers when that is the target', () => {
    const root = mkdtempSync(join(tmpdir(), 'campaign-75-'));
    const directory = join(root, 'evidence');
    try {
        const result = simulate('scale', scaleTo75, directory);
        expect(result.status, JSON.stringify(result.summary)).toBe(0);
        const report = JSON.parse(readFileSync(join(directory, 'comparison.json'), 'utf8'));
        expect(report.passed).toBe(true);
        expect(report.reservedMinutes).toBe(1515);
        expect(report.attempts.map((item: { planned: number; }) => item.planned)).toEqual([2, 10, 30, 30, 30, 50, 75]);
        expect(result.summary).toMatchObject({ planned: 75, measured: 75, acquired: 25, deleted: 25, cleanup: true });
        expect(result.events).not.toContain('dispatch100');
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

it('stops before the next size when the joins of a passed stage are not met, and says why', () => {
    const root = mkdtempSync(join(tmpdir(), 'campaign-joins-'));
    try {
        const result = simulate('slowJoins', scale, join(root, 'evidence'));
        expect(result.status).toBe(1);
        expect(result.summary).toMatchObject({ planned: 50, stopReason: 'joins', passed: false, delivery: { passed: true } });
        expect(result.events).toContain('dispatch50');
        expect(result.events).not.toContain('dispatch75');
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
}, 90000);

it.each(['scale', 'partialScale'])('drains paid sessions during %s and admits only verified cohorts', (scenario) => {
    const root = mkdtempSync(join(tmpdir(), 'campaign-'));
    const directory = join(root, 'evidence');
    try {
        const result = simulate(scenario, scale, directory);
        const report = JSON.parse(readFileSync(join(directory, 'comparison.json'), 'utf8'));
        const complete = scenario === 'scale';
        expect(result.status, JSON.stringify(result.summary)).toBe(complete ? 0 : 1);
        expect(report.passed).toBe(complete);
        expect(report.reservedMinutes).toBe(complete ? 2265 : 1140);
        expect(report.attempts.map((item: { planned: number; }) => item.planned)).toEqual(
            complete ? [2, 10, 30, 30, 30, 50, 75, 100] : [2, 10, 30, 30, 30, 50]
        );
        if (complete) {
            expect(result.summary).toMatchObject({ planned: 100, measured: 100, acquired: 50, deleted: 50, cleanup: true });
            expect(result.summary.githubPlacement).toHaveLength(5);
            expect(result.summary.cloudflarePlacement).toHaveLength(50);
        }
        else {
            expect(result.summary).toMatchObject({ planned: 50, stopReason: 'acquisition', acquired: 3, deleted: 3, cleanup: true });
            expect(result.events).not.toContain('dispatch100');
        }
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
}, 90000);

it('qualifies only after every smaller cohort passes with both providers measured and idle', () => {
    const result = simulate('success', approval);
    expect(result.status, result.output).toBe(0);
    expect(result.events.filter((event) => event.startsWith('dispatch'))).toEqual(['dispatch2', 'dispatch10', 'dispatch30']);
    expect(result.events.filter((event) => event === 'idle')).toHaveLength(9);
    expect(result.events.filter((event) => event === 'api')).toHaveLength(3);
    expect(result.events.filter((event) => event === 'spa')).toHaveLength(3);
    expect(result.events.filter((event) => event === 'pin')).toHaveLength(3);
    expect(result.events.filter((event) => event === 'pinned')).toHaveLength(3);
    const sessions = result.events.filter((event) => event.startsWith('deleted'));
    expect(new Set(sessions).size).toBe(21);
    expect(result.output).toContain('"runId":"30"');
    expect(result.output).toContain('"measured":30');
    expect(result.output).toContain('"cloudflareMinutes":315');
    expect(result.output).toContain('"passed":true');
});

it.each([
    ['busy', 'capacity'],
    ['invalid', 'capacity'],
    ['queued', 'capacity'],
    ['missingGithub', 'ice'],
    ['providerMismatch', 'evidence'],
    ['wrongSampleRun', 'evidence'],
    ['unknown', 'ice'],
    ['badWrapper', 'evidence'],
    ['wrongBuild', 'deployment'],
    ['wrongAsset', 'deployment'],
    ['redirect', 'deployment'],
    ['moved', 'pin'],
    ['cancel', 'cancelled'],
    ['missing', 'evidence'],
    ['foreign', 'evidence'],
    ['wrongAgent', 'evidence'],
    ['direction', 'delivery'],
    ['controller', 'controller'],
    ['expired', 'ice'],
    ['unmeasured', 'ice'],
    ['dirty', 'cleanup'],
    ['runnerDirty', 'cleanup'],
    ['delete', 'cleanup'],
    ['failedJob', 'workflow'],
    ['partial', 'acquisition'],
    ['matrix', 'delivery'],
    ['conflict', 'evidence'],
    ['drift', 'deployment']
])('stops progression on %s', (scenario, reason) => {
    const result = simulate(scenario, approval);
    expect(result.status, result.output).toBe(1);
    expect(result.output).toContain('"stopReason":"' + reason + '"');
    expect(result.events).not.toContain('dispatch30');
    if (['busy', 'invalid', 'wrongBuild', 'wrongAsset', 'redirect', 'moved'].includes(scenario)) {
        expect(result.events).not.toContain('dispatch2');
        return;
    }
    if (scenario === 'queued') {
        expect(result.events).toContain('cancel');
        expect(result.events).not.toContain('create');
        return;
    }

    expect(result.events).toContain('deleted2-1');
    expect(result.events.lastIndexOf('idle')).toBeGreaterThan(result.events.indexOf('deleted2-1'));
    if (scenario === 'partial') {
        expect(result.events).toContain('deleted10-1');
        expect(result.events).toContain('deleted10-2');
        expect(result.events).toContain('cancel');
    }
    else if (!['matrix', 'conflict'].includes(scenario)) {
        expect(result.events).not.toContain('dispatch10');
    }
});

it.each([
    { scenario: 'disconnected', workflow: true, stopReason: 'delivery', workflowFailure: undefined, evidenceStopReason: undefined },
    {
        scenario: 'failedDisconnected',
        workflow: false,
        stopReason: 'workflow',
        workflowFailure: { phase: 'watch', reason: 'conclusion', canCancel: false },
        evidenceStopReason: 'delivery'
    }
])('preserves the delivery diagnosis when all 26 sends arrived on $scenario', ({ scenario, workflow, stopReason, workflowFailure, evidenceStopReason }) => {
    const result = simulate(scenario, approval);
    const { summary } = result;
    expect(summary).toMatchObject({
        planned: 10,
        passed: false,
        workflow,
        stopReason,
        delivery: { passed: false, sent: 26, received: 26 }
    });
    expect(summary.workflowFailure).toEqual(workflowFailure);
    expect(summary.evidenceStopReason).toBe(evidenceStopReason);
    expect(result.status).toBe(1);
    expect(result.events).not.toContain('dispatch30');
});

it.each(
    [
        ['failedRead', 9],
        ['malformedRead', 9],
        ['mixedSamples', 10]
    ] as const
)('retains validated ICE and stops after incomplete Cloudflare collection on %s', (scenario, measured) => {
    const result = simulate(scenario, approval);
    const { summary } = result;
    expect(summary).toMatchObject({
        planned: 10,
        passed: false,
        stopReason: 'evidence',
        cloudflareCollectionComplete: false,
        delivery: { passed: true, sent: 50, received: 50 },
        sampled: measured,
        measured,
        routes: [{ route: 'TURN', samples: measured, measured, medianMs: 10, p95Ms: 10 }],
        acquired: 5,
        deleted: 5,
        cleanup: true,
        idle: true
    });
    expect(result.status).toBe(1);
    expect(result.events).not.toContain('dispatch30');
});

it('ends after the authorized 5+5 and accounts for setup across both cohorts', () => {
    const result = simulate('success', ['--qualify', '5', ...pins, '--peak', '5', '--cloudflare-minutes', '90']);
    expect(result.status, result.output).toBe(0);
    expect(result.events.filter((event) => event.startsWith('dispatch'))).toEqual(['dispatch2', 'dispatch10']);
    expect(result.output).toContain('"cloudflareMinutes":90');
});

it('identifies empty, failed and invalid reads separately and keeps valid samples', () => {
    const result = simulate('readOutcomes', approval);
    const { summary } = result;
    expect(summary).toMatchObject({
        cloudflareCollectionComplete: false,
        cloudflareReads: [
            { observer: 6, status: 'empty', samples: 0 },
            { observer: 7, status: 'failed', samples: 0 },
            { observer: 8, status: 'invalid', samples: 0 },
            { observer: 9, status: 'invalid', samples: 1 },
            { observer: 10, status: 'success', samples: 1 }
        ],
        measured: 7,
        stopReason: 'evidence',
        deleted: 5
    });
    expect(result.events).not.toContain('dispatch30');
});

it('keeps empty distinct from collection failure but denies measurement credit', () => {
    const result = simulate('expired', pairApproval);
    expect(result.summary).toMatchObject({
        cloudflareCollectionComplete: true,
        cloudflareReads: [{ observer: 2, status: 'empty', samples: 0 }],
        measured: 1,
        stopReason: 'ice'
    });
});

it('accounts for interrupted reads and unread observers without running additional scripts', () => {
    const result = simulate('interruptRead', approval);
    const { summary } = result;
    expect(summary).toMatchObject({
        cloudflareCollectionComplete: false,
        cloudflareReads: [
            { observer: 6, status: 'success', samples: 1 },
            ...[7, 8, 9, 10].map((observer) => ({ observer, status: 'interrupted', samples: 0 }))
        ],
        stopReason: 'cancelled',
        deleted: 5
    });
    expect(result.events.filter((event) => event.startsWith('read10'))).toEqual(['read10-1', 'read10-2']);
});

it('retains only private run-bound Cloudflare observations, including partial collections', () => {
    const root = mkdtempSync(join(tmpdir(), 'private-'));
    const directory = join(root, 'observations');
    try {
        const result = simulate('failedRead', approval, directory);
        expect(result.status).toBe(1);
        expect(readdirSync(directory).sort()).toEqual(['mixed-10-1.cloudflare.json', 'mixed-2-1.cloudflare.json']);
        expect(statSync(directory).mode & 0o777).toBe(0o700);
        for (const [id, agents] of [[2, ['02']], [10, ['06', '07', '08', '09']]] as const) {
            const path = join(directory, 'mixed-' + id + '-1.cloudflare.json');
            expect(statSync(path).mode & 0o777).toBe(0o600);
            const cloudflareReads = agents.map((suffix) => ({ observer: Number(suffix), status: 'success', samples: 1 }));
            if (id === 10) {
                cloudflareReads.push({ observer: 10, status: 'failed', samples: 0 });
            }
            expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
                runId: 'mixed-' + id + '-1',
                observations: agents.map((suffix) => ({ agentId: 'cloudflare-' + suffix, route: 'TURN', iceRttMs: 10 })),
                cloudflareReads
            });
            const replay = spawnSync(process.execPath, [
                '--import',
                'tsx',
                'scripts/hosted-rallar/mixed-rtc/diagnose.ts',
                '--cloudflare',
                'mixed-' + id + '-1',
                String(id / 2),
                String(id / 2),
                path
            ], { encoding: 'utf8' });
            expect(replay.status, replay.stderr).toBe(0);
            expect(JSON.parse(replay.stdout)).toEqual({ cloudflareReads, cloudflareCollectionComplete: id === 2 });
        }
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

it('refuses reused evidence directories before provider calls', () => {
    const root = mkdtempSync(join(tmpdir(), 'private-'));
    try {
        const result = simulate('success', approval, root);
        expect(result.status).toBe(2);
        expect(result.events).toEqual([]);
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

it('rejects relative evidence paths and refuses evidence opt-in for manual pilots', () => {
    const root = mkdtempSync(join(tmpdir(), 'private-'));
    try {
        const relative = simulate('success', approval, '.');
        const manual = simulate('manual', ['2', '1'], join(root, 'observations'));
        expect(relative.status).toBe(2);
        expect(manual.status).toBe(2);
        expect(relative.events).toEqual([]);
        expect(manual.events).toEqual([]);
        expect(readdirSync(root)).toEqual([]);
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

it('stops after cleanup if the evidence file would overwrite an existing file', () => {
    const root = mkdtempSync(join(tmpdir(), 'private-'));
    const directory = join(root, 'observations');
    try {
        const result = simulate('collision', approval, directory);
        expect(result.status).toBe(1);
        expect(result.output).toContain('"stopReason":"evidence"');
        expect(result.events).toContain('deleted2-1');
        expect(result.events).not.toContain('dispatch10');
        expect(readFileSync(join(directory, 'mixed-2-1.cloudflare.json'), 'utf8')).toBe('original\n');
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

it('keeps a manual small fleet independent of qualification', () => {
    const result = simulate('manual', ['2', '1']);
    expect(result.status, result.output).toBe(0);
    expect(result.events).not.toContain('pinned');
    expect(result.events).toContain('dispatch3');
    expect(result.events).toContain('deleted3-1');
});

const controlServerDouble = join(import.meta.dirname, 'mixed-rtc-control-server-double.ts');

function simulate(scenario: string, args: string[], evidenceDirectory?: string) {
    const root = mkdtempSync(join(tmpdir(), 'qualification-'));
    try {
        writeFileSync(join(root, 'events'), '');
        for (const [command, script] of Object.entries({ gh, cf, curl })) {
            writeFileSync(join(root, command), '#!/bin/sh\nset -e\n' + script, { mode: 0o700 });
        }
        for (const size of args.includes('--allow-25') ? [2, 10, 30, 50, 75, 100] : [2, 10, 30]) {
            writeArtifacts(root, size, scenario);
        }
        if (args.includes('--repeat-15')) {
            for (const id of [31, 32]) {
                for (const file of ['outcome', 'receipts', 'ice']) {
                    const content = readFileSync(join(root, '30' + file), 'utf8').replaceAll('mixed-30-1', 'mixed-' + id + '-1');
                    writeFileSync(
                        join(root, id + file),
                        scenario === 'secondFailure' && id === 31 && file === 'receipts' ? content.replace('"passed":true', '"passed":false') : content
                    );
                }
            }
        }
        const preload = scenario === 'readTimeout' ? writeReadTimeoutClock(root) : writeCampaignClock(root);
        const result = spawnSync(process.execPath, [
            '--import',
            controlServerDouble,
            ...preload,
            'scripts/hosted-rallar/mixed-rtc/dispatch.ts',
            'trial',
            ...args
        ], {
            encoding: 'utf8',
            env: {
                CLOUDFLARE_ACCOUNT_ID: 'test',
                RALLAR_CONTROL_READ_TOKEN: 'operator',
                PATH: root,
                SCENARIO: scenario,
                RALLAR_MIXED_RTC_EVIDENCE_DIR: evidenceDirectory
            },
            timeout: args.includes('--allow-25') ? 80000 : 10000
        });
        const output = result.stdout + result.stderr;
        expect(output).not.toMatch(/private|https?:|cloudflare-0|github-0|sessionId/);
        const events = readFileSync(join(root, 'events'), 'utf8').split('\n').filter(Boolean);
        const scripts = scenario === 'scripts'
            ? {
                launch: readFileSync(join(root, 'launch'), 'utf8'),
                collect: readFileSync(join(root, 'collect'), 'utf8')
            }
            : undefined;
        const summary = JSON.parse(output.trim().split('\n').at(-1) ?? 'null');
        return { status: result.status, events, output, scripts, summary };
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
}

function writeCampaignClock(root: string): string[] {
    const clock = join(root, 'clock.ts');
    writeFileSync(
        clock,
        `
        import { syncBuiltinESMExports } from 'node:module';
        import timers from 'node:timers/promises';
        let elapsed = 0;
        const now = performance.now.bind(performance);
        performance.now = () => now() + elapsed;
        timers.setTimeout = async (ms, value, options) => {
            options?.signal?.throwIfAborted();
            elapsed += ms;
            return value;
        };
        syncBuiltinESMExports();
    `
    );
    return ['--import', clock];
}

function writeReadTimeoutClock(root: string): string[] {
    const clock = join(root, 'clock.ts');
    writeFileSync(
        clock,
        `
        const timeout = AbortSignal.timeout.bind(AbortSignal);
        const deadline = new AbortController();
        process.once('SIGUSR2', () => {
            AbortSignal.timeout = timeout;
            deadline.abort(new DOMException('private', 'TimeoutError'));
        });
        AbortSignal.timeout = (ms) => ms === 15000 ? deadline.signal : timeout(ms);
    `
    );
    return ['--import', clock];
}

/** The 75-browser stage is the one that is not even: 50 on GitHub and 25 on Cloudflare. */
function toProviderCounts(size: number): { readonly github: number; readonly cloudflare: number; } {
    return size === 75 ? { github: 50, cloudflare: 25 } : { github: size / 2, cloudflare: size / 2 };
}

function writeArtifacts(root: string, size: number, scenario: string) {
    const { github, cloudflare } = toProviderCounts(size);
    const runId = 'mixed-' + size + '-1';
    const githubPlacement = Array.from({ length: size <= 30 ? 1 : Math.ceil(github / 10) }, (_, index) => ({
        shardIndex: index + 1,
        country: 'unknown',
        edge: 'unknown',
        agentIds: Array.from(
            { length: size <= 30 ? github : Math.min(10, github - 10 * index) },
            (_, i) => 'github-' + String(10 * index + i + 1).padStart(2, '0')
        )
    }));
    const jobs = githubPlacement.map(({ shardIndex }) => ({
        name: 'Verify GitHub and Cloudflare RTC delivery (' + shardIndex + ')',
        status: 'in_progress',
        steps: [{ name: 'Run the hosted RTC pair', status: 'in_progress' }]
    }));
    writeFileSync(join(root, size + 'jobs'), JSON.stringify({ jobs, headSha: commit, status: 'in_progress', attempt: 1 }) + '\n');
    const outcome = {
        runId,
        githubPlacement,
        ...(size > 30 ? { failedShards: [] } : {}),
        github,
        cloudflare,
        cloudflareOwner: 'cli',
        stage: 'complete',
        cleanup: scenario !== 'runnerDirty',
        controllerSucceeded: scenario !== 'controller',
        throttled: false
    };
    const ice = createIceReport(size, scenario, runId);
    const pair = {
        ...(scenario === 'pairConflict' ? { planned: 30, ready: 0, invalidParticipants: 1 } : {}),
        runId: scenario === 'foreign' ? 'private' : runId,
        observations: ice.observations,
        passed: true,
        githubToCloudflare: scenario !== 'direction',
        cloudflareToGithub: true
    };
    const duration = { measured: size, median: 300, p95: 400, max: 500 };
    const timing = scenario === 'noTiming' && size === 30 ? undefined : { connectionMs: duration, layoutMs: duration, deliveryMs: duration };
    const fleet = createFleetReceipt(size, scenario, ice.coverage.observers);
    writeFileSync(join(root, size + 'outcome'), JSON.stringify(outcome) + '\n');
    writeFileSync(join(root, size + 'receipts'), JSON.stringify(size === 2 ? pair : { ...ice, ...fleet, timing }) + '\n');
    writeFileSync(join(root, size + 'ice'), JSON.stringify(scenario === 'conflict' ? { ...ice, observations: [] } : ice) + '\n');
}

function createIceReport(size: number, scenario: string, runId: string) {
    const { github, cloudflare } = toProviderCounts(size);
    const fleet = computeMixedFleet(String(github), String(cloudflare));
    if (!fleet) {
        throw new Error('Invalid mixed qualification fixture');
    }
    const observations = fleet.roster.github.map((agentId) => ({ agentId, route: 'TURN' as const, iceRttMs: 10 }));
    const report = computeFleetIceReport(runId, fleet.roster, observations);
    if (scenario === 'missingGithub') {
        observations.pop();
    }
    if (scenario === 'providerMismatch') {
        observations[0].agentId = fleet.roster.cloudflare[0];
    }
    if (scenario === 'wrongSampleRun') {
        Object.assign(observations[0], { runId: 'private' });
    }
    return { ...report, observations };
}

function createFleetReceipt(size: number, scenario: string, observers: readonly { agentId: string; }[]) {
    const disconnected = ['disconnected', 'failedDisconnected'].includes(scenario) && size === 10;
    const targets = disconnected ? [1, 1, 1, 1, 1, 5, 4, 4, 4, 4] : undefined;
    const { github, cloudflare } = toProviderCounts(size);
    const delivered = (count: number) => ({ planned: count, sent: count, received: count, missing: 0, duplicates: 0 });
    const cross = delivered(disconnected ? 1 : github * cloudflare);
    return {
        ...(scenario === 'fleetConflict' ? { githubToCloudflare: false } : {}),
        passed: scenario !== 'loss',
        planned: size,
        ready: size,
        invalidParticipants: 0,
        unresolvedTargets: 0,
        commandOnly: [],
        unavailableAgents: [],
        roomEntries: {
            agents: size,
            agentsWithJoin: size,
            joins: size,
            answered503: 0,
            askedAgain: 0,
            longestJoinMs: 900,
            returns: 0,
            noted: [],
            ...(scenario === 'slowJoins' && size === 50 ? { agentsWithJoin: 49 } : {})
        },
        reachableAgents: size,
        oneWayTargets: [],
        agents: observers.map(({ agentId }, i) =>
            createQualifiedAgent(agentId, scenario === 'impossible' && i < 2 ? [9, 1][i] : targets?.[i] ?? (i < github ? cloudflare : github))
        ),
        delivery: {
            githubToGithub: delivered(disconnected ? 4 : 0),
            cloudflareToCloudflare: delivered(disconnected ? 20 : 0),
            githubToCloudflare: cross,
            cloudflareToGithub: scenario === 'loss'
                ? { ...cross, received: cross.received - 1, missing: 1 }
                : { ...cross, missing: scenario === 'matrix' ? 1 : 0 }
        }
    };
}

const curl = `
case "$*" in
*api/time*)
 echo api >> "$PATH/events"
 if [ "$SCENARIO" = wrongBuild ] || { [ "$SCENARIO" = drift ] && [ -f "$PATH/current" ]; }; then echo '{}'; else echo '{"build":{"id":"${apiBuild}"}}'; fi ;;
*)
 echo spa >> "$PATH/events"
 if [ "$SCENARIO" = wrongAsset ]; then echo private; else echo '<script type="module" crossorigin src="/assets/index-X_2.js"></script>'; fi ;;
esac
if [ "$SCENARIO" = redirect ]; then printf "302"; else printf "200"; fi
`;
const gh = `
case "$1:$2" in
api:*)
 echo pin >> "$PATH/events"
 if [ "$SCENARIO" = moved ]; then echo private; else echo ${commit}; fi ;;
workflow:run)
 case "$*" in *"run_id=${commit}"*) echo pinned >> "$PATH/events" ;; esac
 for arg in "$@"; do case "$arg" in target_agent_count=*) n=${'\${arg#*=}'} ;; esac; done
 if [ "$n" = 30 ] && [ "$SCENARIO" != sameRun ]; then
 if [ -f "$PATH/watched31" ]; then n=32; elif [ -f "$PATH/watched30" ]; then n=31; fi
 fi
 echo "$n" > "$PATH/current"
 echo 0 > "$PATH/count"
 echo dispatch$n >> "$PATH/events"
 echo https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/$n ;;
run:view)
 echo view$3 >> "$PATH/events"
 case "$SCENARIO" in
 lateVisibility|lateFinalRead|gateway|pendingJobs|pendingSteps)
 if [ ! -f "$PATH/retried" ] && { [ "$SCENARIO" != lateFinalRead ] || [ -f "$PATH/watched$3" ]; }; then
 echo yes > "$PATH/retried"
 case "$SCENARIO" in
 gateway) echo 'HTTP 502: private' >&2; exit 1 ;;
 pendingJobs) echo '{"headSha":"${commit}","status":"queued","attempt":1,"jobs":null}'; exit 0 ;;
 pendingSteps) echo '{"headSha":"${commit}","status":"queued","attempt":1,"jobs":[{"steps":null}]}'; exit 0 ;;
 esac
 echo 'HTTP 404: private' >&2
 exit 1
 fi ;;
 invisible) echo 'HTTP 404: private' >&2; exit 1 ;;
 readTimeout) kill -USR2 "$PPID"; exec /bin/sleep 2 ;;
 lateDenied)
 if [ -f "$PATH/twice" ]; then echo 'HTTP 403: private' >&2; exit 1; fi
 if [ -f "$PATH/once" ]; then echo yes > "$PATH/twice"; fi
 echo yes > "$PATH/once"
 echo 'HTTP 502: private' >&2; exit 1 ;;
 badAttempt) echo '{"headSha":"${commit}","status":"queued","attempt":"private","jobs":[]}'; exit 0 ;;
 denied|cancelUnavailable) echo 'HTTP 403: private' >&2; exit 1 ;;
 malformed) echo private; exit 0 ;;
 invalidJobs) echo '{"headSha":"${commit}","status":"in_progress","attempt":1,"jobs":{}}'; exit 0 ;;
 invalidSteps) echo '{"headSha":"${commit}","status":"in_progress","attempt":1,"jobs":[{"steps":{"name":"Run the hosted RTC pair","status":"in_progress"}}]}'; exit 0 ;;
 wrongAttempt) echo '{"headSha":"${commit}","status":"in_progress","attempt":2,"jobs":[]}'; exit 0 ;;
 completed) echo '{"headSha":"${commit}","status":"completed","attempt":1,"conclusion":"failure"}'; exit 0 ;;
 esac
 sha=${commit}
 if [ "$SCENARIO" = wrongHead ]; then sha=private; fi
 if [ -f "$PATH/watched$3" ]; then
 if [ "$SCENARIO:$3" = failedDisconnected:10 ]; then echo '{"headSha":"${commit}","status":"completed","attempt":1,"conclusion":"failure"}'; exit 0; fi
 if [ "$SCENARIO" = watchInterrupted ]; then echo '{"headSha":"${commit}","status":"in_progress","attempt":1}'; exit 0; fi
 if [ "$SCENARIO" = rerun ]; then echo '{"headSha":"${commit}","status":"in_progress","attempt":2}'; exit 0; fi
 if [ "$SCENARIO" = changedHead ]; then sha=private; fi
 echo '{"headSha":"'$sha'","status":"completed","attempt":1,"conclusion":"success"}'
 elif [ "$3" = 50 ] || [ "$3" = 75 ] || [ "$3" = 100 ]; then
 read -r jobs < "$PATH/$3jobs"
 echo "$jobs"
 else
 echo '{"headSha":"'$sha'","status":"in_progress","attempt":1,"jobs":[{"steps":[{"name":"Run the hosted RTC pair","status":"in_progress"}]}]}'
 fi ;;
run:watch)
 if [ "$SCENARIO" = collision ]; then echo original > "$RALLAR_MIXED_RTC_EVIDENCE_DIR/mixed-$3-1.cloudflare.json"; fi
 echo yes > "$PATH/watched$3"
 if [ "$SCENARIO:$3" = failedDisconnected:10 ]; then exit 1; fi
 if [ "$SCENARIO" = failedJob ] || [ "$SCENARIO" = watchInterrupted ]; then exit 1; fi ;;
run:cancel)
 echo cancel >> "$PATH/events"
 if [ "$SCENARIO" = denied ]; then echo 'HTTP 403: private' >&2; exit 1; fi
 if [ "$SCENARIO" = cancelUnavailable ] || { [ "$SCENARIO" = invisible ] && [ ! -f "$PATH/cancelled" ]; }; then
 echo yes > "$PATH/cancelled"
 echo 'HTTP 404: private' >&2
 exit 1
 fi ;;
run:download)
 n=$3
 while [ "$1" != "--dir" ]; do shift; done
 for file in outcome receipts ice; do
 if [ "$file" = ice ] && [ "$n" = 2 ]; then continue; fi
 if [ "$file" = receipts ] && [ "$SCENARIO" = missingFleet ] && [ "$n" = 10 ]; then continue; fi
 if [ "$file" = receipts ] && [ "$SCENARIO" = missing ]; then continue; fi
 read -r json < "$PATH/$n$file"
 echo "$json" > "$2/$file.json"
 done ;;
*) exit 1 ;;
esac
`;
const cf = `
case "$3:$4" in
session:list)
 echo idle >> "$PATH/events"
 case "$SCENARIO" in
 busy) echo '[{"sessionId":"private"}]' ;;
 invalid) echo '{}' ;;
 queued) if [ -f "$PATH/current" ]; then echo '[1]'; else echo '[]'; fi ;;
 dirty) if [ -f "$PATH/deleted" ]; then echo '[1]'; else echo '[]'; fi ;;
 *) echo '[]' ;;
 esac ;;
browser:create)
 read n < "$PATH/current"
 if [ "$n" -ge 50 ]; then echo '{"sessionId":"'$n'-'$$'"}'; exit 0; fi
 read i < "$PATH/count"
 i=$((i+1))
 echo "$i" > "$PATH/count"
 echo create >> "$PATH/events"
 echo '{"sessionId":"'$n'-'$i'"}' ;;
browser:delete)
 echo deleted$5 >> "$PATH/events"
 echo yes > "$PATH/deleted"
 if [ "$SCENARIO" = delete ]; then exit 1; fi ;;
execute:*)
 read n < "$PATH/current"
 if [ ! -f "$PATH/watched$n" ]; then
 if [ "$n" -ge 50 ]; then
   id=$(printf '%s' "$9" | /usr/bin/sed -nE 's/.*"agentId":"cloudflare-([0-9]+)".*/\\1/p' | /usr/bin/head -1)
   echo "$id" > "$PATH/observer$4"
   if [ "$SCENARIO:$id" = partialScale:27 ]; then exit 1; fi
 fi
 if [ "$SCENARIO" = scripts ]; then printf "%s" "$9" > "$PATH/launch"; fi
 if [ "$SCENARIO" = partial ] && [ "$4" = 10-2 ]; then exit 1; fi
 if [ "$SCENARIO" = cancel ]; then kill -TERM "$PPID"; fi
 echo '{"launched":true}'
 else
 i=${'\${4#*-}'}
 if [ "$SCENARIO" = scripts ]; then printf "%s" "$9" > "$PATH/collect"; fi
 if [ "$n" = 31 ] || [ "$n" = 32 ]; then i=$((i+15-n/2)); fi
 id=$(printf '%02d' $((n/2+i)))
 if [ "$n" -ge 50 ]; then read id < "$PATH/observer$4"; fi
 if [ "$SCENARIO" = wrongAgent ]; then id=99; fi
 samples='[{"selected":true,"local":"relay","remote":"host","currentRoundTripTime":0.01}]'
 case "$SCENARIO:$4" in
 readOutcomes:10-1) samples='[]' ;;
 readOutcomes:10-2|failedRead:10-5) echo private >&2; exit 1 ;;
 readOutcomes:10-3) echo private; exit 0 ;;
 readOutcomes:10-4) samples='[{"selected":true,"local":"relay","currentRoundTripTime":0.01},{"runId":"private"}]' ;;
 interruptRead:10-2) echo read$4 >> "$PATH/events"; kill -TERM "$PPID"; exec /bin/sleep 1 ;;
 interruptRead:*) echo read$4 >> "$PATH/events" ;;
 malformedRead:10-2) samples='[{"selected":false}]' ;;
 mixedSamples:10-2) samples='[{"selected":false},{"selected":true,"local":"relay","remote":"host","currentRoundTripTime":0.01}]' ;;
 esac
 if [ "$SCENARIO" = unknown ]; then samples='[{"selected":true,"local":"host","currentRoundTripTime":0}]'; fi
 if [ "$SCENARIO" = badWrapper ]; then echo '{"success":false,"result":{"samples":[]}}'; exit 0; fi
 if [ "$SCENARIO" = unmeasured ]; then samples='[{"selected":true,"local":"relay"}]'; fi
 if [ "$SCENARIO" = expired ]; then samples='[]'; fi
 body='{"runId":"mixed-'$n'-1","agentId":"cloudflare-'$id'","samples":'$samples'}'
 if [ "$n" = 2 ]; then echo "$body"; else echo '{"result":'$body'}'; fi
 fi ;;
*) exit 1 ;;
esac
`;

it('installs the real observer on the new ticket document and reads that page from a later script', async () => {
    const result = simulate('scripts', pairApproval);
    expect(result.status, result.output).toBe(0);
    expect(result.events).not.toContain('dispatch10');
    if (!result.scripts) {
        throw new Error('Missing scripts');
    }

    const initializers: (() => void)[] = [];
    const ticks: (() => Promise<void>)[] = [];
    const location = {
        search: '',
        replace: (href: string) => {
            location.search = new URL(href).search;
            for (const initialize of initializers) {
                initialize();
            }
        }
    };
    const window = { RTCPeerConnection: FakePeer };
    const environment = {
        window,
        location,
        URL,
        URLSearchParams,
        setInterval: (tick: () => Promise<void>) => ticks.push(tick)
    };
    const evaluate = (callback: (arg: object) => object, arg: object) => callback(arg);
    const page = {
        addInitScript: (initialize: () => void) => initializers.push(initialize),
        goto: (href: string) => {
            location.replace(href);
            expect(Array.isArray(Reflect.get(window, 'mixedRtcSamples'))).toBe(true);
        },
        evaluate,
        waitForFunction: (predicate: (arg: object) => boolean, arg: object) => expect(predicate(arg)).toBe(true)
    };
    await runInNewContext('(' + result.scripts.launch + ')', environment)({ page });
    new window.RTCPeerConnection();
    for (const tick of ticks) {
        await tick();
    }

    const trace = 'ip=private\nloc=NO\ncolo=OSL\n';
    const probe = { goto: async () => ({ ok: () => true, text: async () => trace }), close: async () => {} };
    const agent = { context: () => ({ newPage: async () => probe }), url: () => 'https://blackbox.rallar.intactss.com/' + location.search, evaluate };
    const nextPage = { context: () => ({ browser: () => null, pages: () => [{ url: () => 'about:blank' }, agent] }) };
    const resultBody = await runInNewContext('(' + result.scripts.collect + ')', environment)({ page: nextPage });
    expect(resultBody).toEqual({
        runId: 'mixed-2-1',
        agentId: 'cloudflare-02',
        placement: { country: 'NO', edge: 'OSL' },
        samples: [{
            selected: true,
            local: 'relay',
            remote: 'host',
            currentRoundTripTime: 0.014
        }]
    });
});

class FakePeer {
    async getStats() {
        return new Map<string, object>([
            ['transport', { type: 'transport', selectedCandidatePairId: 'pair' }],
            ['pair', { state: 'succeeded', localCandidateId: 'local', remoteCandidateId: 'remote', currentRoundTripTime: 0.014 }],
            ['local', { candidateType: 'relay', address: 'private' }],
            ['remote', { candidateType: 'host', address: 'private' }]
        ]);
    }
}

it.each(['pairConflict', 'fleetConflict', 'impossible', 'missingFleet', 'loss'])('blocks escalation and preserves independent evidence on %s', (scenario) => {
    const result = simulate(scenario, approval);
    expect(result.status).toBe(1);
    expect(result.events).not.toContain(scenario === 'pairConflict' ? 'dispatch10' : 'dispatch30');
    const { summary } = result;
    expect(summary.passed).toBe(false);
    if (scenario === 'loss') {
        expect(summary.delivery).toMatchObject({ passed: false, sent: 50, received: 49 });
    }
    if (scenario === 'missingFleet') {
        expect(summary).toMatchObject({ stopReason: 'evidence', sampled: 10, measured: 10 });
        expect(summary.routes).toEqual([{ route: 'TURN', samples: 10, measured: 10, medianMs: 10, p95Ms: 10 }]);
    }
});

it('checks the requested mixed CLI revision before admitting the production job', () => {
    const workflow = load(readFileSync('.github/workflows/github-free-distributed-recipe.yml', 'utf8'));
    if (!workflow || typeof workflow !== 'object') {
        throw new Error('Missing workflow');
    }
    const condition = Reflect.get(workflow, 'jobs')['mixed-plan'].if;
    const expression = condition.trim().replace(/^\$\{\{([\s\S]*)\}\}$/, '$1');
    const admits = (mode: string, total: number, pin: string) =>
        runInNewContext(expression, {
            inputs: { execution_mode: mode, target_agent_count: total, run_id: pin },
            github: { sha: commit, run_attempt: '1' }
        }, { timeout: 1000 });
    for (const total of [2, 10, 30, 50, 100]) {
        const mode = total === 2 ? 'mixed-rtc-cli' : 'mixed-fleet-cli';
        expect(admits(mode, total, apiBuild)).toBe(false);
        expect(admits(mode, total, commit)).toBe(true);
        expect(admits(mode, total, '')).toBe(total <= 10);
    }
    expect(admits('mixed-rtc', 2, 'other')).toBe(true);
    expect(admits('mixed-fleet', 10, 'other')).toBe(true);
    expect(admits('all-local', 2, commit)).toBe(false);
});
