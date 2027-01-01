import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it, onTestFinished, vi } from 'vitest';

import { computeFleetIceReport } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-ice-report.ts';
import { computeMixedFleet } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';

import { runGithubWorker } from '../../../scripts/hosted-rallar/mixed-rtc/github-shards/run-github-worker.ts';
import { resolveWorkflowState } from '../../../scripts/hosted-rallar/mixed-rtc/resolve-workflow-state.ts';
import { startMixedRtcFleet } from '../../../scripts/hosted-rallar/mixed-rtc/start-mixed-rtc-fleet.ts';

import { createCountedPage } from './bounded-wait-clock-fixture.ts';

vi.mock('node:timers/promises', { spy: true });

const commit = 'a'.repeat(40);
const runId = 'mixed-12345-1';

function plan(github: number, maxParallelJobs = 5, cloudflare = github) {
    return spawnSync(process.execPath, [
        'scripts/hosted-rallar/mixed-rtc/github-shards/plan-mixed-jobs.ts',
        'mixed-fleet-cli',
        String(github + cloudflare),
        String(github),
        runId,
        String(maxParallelJobs)
    ], { encoding: 'utf8' });
}

it.each([
    { github: 15, sizes: [15] },
    { github: 25, sizes: [10, 10, 5] },
    { github: 50, sizes: [10, 10, 10, 10, 10] }
])('partitions $github GitHub agents once, keeping the full shared room', ({ github, sizes }) => {
    const result = plan(github);
    expect(result.status, result.stderr).toBe(0);
    const matrix = JSON.parse(result.stdout);
    expect(matrix).toEqual(sizes.map((size, index) => ({
        shard_index: index + 1,
        agent_start_index: index * 10 + 1,
        agent_count: size,
        github,
        cloudflare: github
    })));
});

it('gives the 75-browser stage the five GitHub jobs of the 100-browser one', () => {
    const result = plan(50, 5, 25);
    expect(result.status, result.stderr).toBe(0);
    const matrix: { agent_count: number; cloudflare: number; }[] = JSON.parse(result.stdout);
    expect(matrix.map((job) => [job.agent_count, job.cloudflare])).toEqual(Array.from({ length: 5 }, () => [10, 25]));
    expect(plan(25, 5, 50).status).toBe(2);
});

it('rejects a fleet that would queue a participant behind the rendezvous', () => {
    expect(plan(50, 4).status).toBe(2);
});

function shard(index: number) {
    return {
        name: 'Verify GitHub and Cloudflare RTC delivery (' + index + ')',
        status: 'in_progress',
        steps: [{ name: 'Run the hosted RTC pair', status: 'in_progress' }]
    };
}

it('requires all distinct runner steps before Cloudflare acquisition', () => {
    const fleet = computeMixedFleet('25', '25');
    const run = { headSha: commit, attempt: 1, status: 'in_progress', jobs: [shard(1), shard(3)] };
    const observed = (jobs: typeof run.jobs) => resolveWorkflowState({ ...run, jobs }, 'runner', { commit, fleet });
    expect(observed(run.jobs)).toBe('pending');
    expect(observed([...run.jobs, { ...shard(2), steps: [] }])).toBe('pending');
    expect(observed([...run.jobs, shard(2)])).toBeUndefined();
    expect(observed([...run.jobs, shard(1)])).toMatchObject({ reason: 'malformed' });
    expect(observed([...run.jobs, shard(4)])).toMatchObject({ reason: 'malformed' });
    expect(observed([...run.jobs, { ...shard(2), status: 'completed' }])).toMatchObject({ reason: 'completed' });
});

function setupShards(scenario: string, cloudflare = 50) {
    const fleet = computeMixedFleet('50', String(cloudflare))!;
    const root = mkdtempSync(join(tmpdir(), 'mixed-shards-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    for (let shardIndex = 1; shardIndex <= 5; shardIndex++) {
        const directory = join(root, runId + '-shard-' + shardIndex);
        if (shardIndex === 2 && scenario === 'missing') {
            continue;
        }
        mkdirSync(directory);
        const agentIds = fleet.roster.github.slice((shardIndex - 1) * 10, shardIndex * 10);
        const placement = { shardIndex, agentIds, country: 'NO', edge: 'OSL' };
        const outcome = {
            runId,
            github: 50,
            cloudflare,
            cloudflareOwner: 'cli',
            stage: 'complete',
            controllerSucceeded: true,
            cleanup: shardIndex !== 2 || scenario !== 'cleanup',
            throttled: false,
            githubPlacement: [placement]
        };
        const observations = agentIds.map((agentId) => ({ agentId, route: 'direct' as const, iceRttMs: 1 }));
        if (shardIndex === 2) {
            if (scenario === 'unknown') {
                observations.pop();
            }
            if (scenario === 'foreign') {
                observations[0].agentId = 'github-01';
            }
            if (scenario === 'wrong-room') {
                outcome.runId = 'other';
            }
            if (scenario === 'private') {
                placement.country = 'private';
            }
            if (scenario === 'duplicate') {
                placement.shardIndex = 1;
            }
        }
        const ice = computeFleetIceReport(runId, fleet.roster, observations);
        writeFileSync(join(directory, 'ice.json'), JSON.stringify(ice));
        writeFileSync(join(directory, 'outcome.json'), JSON.stringify(outcome));
        if (shardIndex === 1) {
            const startResults = [...fleet.roster.github, ...fleet.roster.cloudflare].map((agentId) => ({ agentId, status: 'recorded' }));
            writeFileSync(join(directory, 'receipts.json'), JSON.stringify({ ...ice, passed: true, ready: fleet.total, startResults }));
        }
    }
    return root;
}

function merge(root: string, total: number) {
    return spawnSync(
        process.execPath,
        ['scripts/hosted-rallar/mixed-rtc/github-shards/merge-github-shards.ts', runId, root, '50', String(total)],
        { encoding: 'utf8' }
    );
}

it('merges the five GitHub jobs of the 75-browser stage and refuses them as another stage', () => {
    const root = setupShards('pass', 25);
    const result = merge(root, 75);
    expect(result.status, result.stderr).toBe(0);
    const receipts = JSON.parse(readFileSync(join(root, runId, 'receipts.json'), 'utf8'));
    expect(receipts.startResults).toHaveLength(75);
    expect(receipts.coverage.measured).toBe(50);

    expect(merge(setupShards('pass', 25), 100).status).toBe(1);
    expect(merge(setupShards('pass', 25), 80).status).toBe(2);
});

it.each(['pass', 'cleanup', 'foreign', 'missing', 'unknown', 'private', 'duplicate', 'wrong-room'])(
    'merges only distinct scoped runner evidence on %s',
    (scenario) => {
        const root = setupShards(scenario);
        const result = merge(root, 100);
        expect(result.status, result.stderr).toBe(scenario === 'pass' ? 0 : 1);
        const json = (name: string) => JSON.parse(readFileSync(join(root, runId, name + '.json'), 'utf8'));
        const outcome = json('outcome');
        expect(outcome.stage === 'complete' && outcome.cleanup).toBe(scenario === 'pass');
        expect(JSON.stringify(outcome)).not.toContain('private');
        expect(json('receipts').ready).toBe(100);
        expect(json('receipts').startResults).toHaveLength(100);
        expect(json('receipts').observations).toEqual(json('ice').observations);
        if (scenario === 'pass') {
            expect(outcome.githubPlacement.map((shard: { shardIndex: number; }) => shard.shardIndex)).toEqual([1, 2, 3, 4, 5]);
            expect(outcome.githubPlacement[0]).toMatchObject({ country: 'NO', edge: 'OSL' });
            expect(json('ice').coverage.measured).toBe(50);
        }
    }
);

it.each([
    { terminal: 'passed', scenario: 'complete', reads: 0 },
    { terminal: 'passed', scenario: 'foreign', reads: 0 },
    { terminal: 'failed', scenario: 'late', reads: 3 },
    { terminal: 'cancelled', scenario: 'late', reads: 3 },
    { terminal: 'timed-out', scenario: 'late', reads: 3 },
    { terminal: 'failed', scenario: 'exhausted', reads: 7 },
    { terminal: 'failed', scenario: 'aborted', reads: 1 },
    { terminal: 'failed', scenario: 'timeout', reads: 1 },
    { terminal: 'failed', scenario: 'malformed', reads: 1 }
])(
    'closes worker pages after $terminal with $scenario evidence',
    async ({ terminal, scenario, reads }) => {
        const directory = mkdtempSync(join(tmpdir(), 'mixed-worker-'));
        onTestFinished(() => {
            rmSync(directory, { recursive: true, force: true });
            vi.unstubAllGlobals();
            vi.mocked(delay).mockReset();
            vi.useRealTimers();
        });
        vi.useFakeTimers();
        const abort = new AbortController();
        const roster = { github: ['github-11'], cloudflare: [] };
        const config = { readToken: 'private', directory, signal: abort.signal, runId, roster: { ...roster, cloudflare: ['cloudflare-12'] } };
        const snapshot = { controlRunId: runId, distributedRunId: 'dist-' + runId };
        const replies = [
            new Response(null, { status: 404 }),
            Response.json({ ...snapshot, state: 'running' }),
            Response.json({ ...snapshot, controlRunId: scenario === 'foreign' ? 'other' : runId, state: terminal })
        ];
        const events: string[] = [];
        const commandId = 'distributed-dist-' + runId + '-start-github-11-rtc-absence-wait-recipe';
        const start = {
            commandId,
            agentId: 'github-11',
            ok: false,
            status: 'FAILURE',
            replayed: false,
            fullResult: { commandId, ok: false, value: { results: [] } }
        };
        let polls = 0;
        vi.mocked(delay).mockImplementation(async (_ms, _value, options) => {
            if ((scenario === 'aborted' || scenario === 'timeout') && polls) {
                abort.abort(new DOMException('private', scenario === 'timeout' ? 'TimeoutError' : 'AbortError'));
                options?.signal?.throwIfAborted();
            }
        });
        vi.stubGlobal('fetch', async (url: string) => {
            if (url.endsWith('/runs/' + runId + '/results.jsonl')) {
                polls++;
                if (scenario === 'malformed') {
                    return new Response('private-corrupt');
                }
                if (scenario === 'exhausted' || polls === 1) {
                    return new Response('');
                }
                if (polls === 2) {
                    return Response.json({ ...start, agentId: 'foreign' });
                }
                events.push('result');
                return Response.json(start);
            }
            if (!url.endsWith('/distributed-runs/dist-' + runId)) {
                throw new Error('wrong-run');
            }
            const next = replies.shift();
            if (!next) {
                throw new Error('polled after terminal');
            }
            events.push('read');
            return next;
        });
        const pending = startMixedRtcFleet(roster, {
            launchGithub: async () => ({
                close: async () => {
                    events.push('close');
                }
            }),
            launchCloudflare: undefined,
            join: async (_session, _provider, agentId) => ({
                agentId,
                page: createCountedPage(() => {
                    events.push('sample');
                    return [{ selected: true, local: 'host', remote: 'relay', currentRoundTripTime: 0.12, address: 'private' }];
                })
            }),
            run: (agents) => runGithubWorker(config, agents)
        }, abort.signal);
        await vi.advanceTimersByTimeAsync(20_000);
        const result = await pending;
        expect(result.cleanup).toBe(true);
        expect(events.at(-1)).toBe('close');
        expect(polls).toBe(reads);
        expect(result.stage === 'complete').toBe(scenario === 'complete');
        if (scenario === 'aborted' || scenario === 'timeout') {
            expect(result).toMatchObject({ stage: scenario === 'timeout' ? 'timeout' : 'cancelled', controllerSucceeded: false });
            expect(events).toEqual(['read', 'read', 'read', 'close']);
        }
        else if (scenario !== 'foreign') {
            expect(events).toEqual(['read', 'read', 'read', ...scenario === 'late' ? ['result'] : [], 'sample', 'close']);
            expect(result.controllerSucceeded).toBe(terminal === 'passed');
            if (scenario === 'malformed') {
                expect(result.collectionFailure).toEqual({ step: 'results-decode', httpStatus: 200 });
            }
            const artifact = readFileSync(join(directory, 'ice.json'), 'utf8');
            expect(artifact).not.toContain('private');
            expect(JSON.parse(artifact).observations).toEqual([{ agentId: 'github-11', route: 'TURN', iceRttMs: 120 }]);
        }
    }
);

it('keeps waiting while the plan has finished and the runner is queued without steps', () => {
    const fleet = computeMixedFleet('1', '1');
    const jobs = [
        { name: 'Plan mixed RTC participants', status: 'completed', steps: [] },
        { ...shard(1), status: 'queued', steps: null }
    ];
    expect(resolveWorkflowState({ headSha: commit, attempt: 1, status: 'in_progress', jobs }, 'runner', { commit, fleet })).toBe('pending');
});
