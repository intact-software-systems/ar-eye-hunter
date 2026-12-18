import { spawnSync } from 'node:child_process';
import {
    mkdtemp,
    rm,
    writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    expect,
    it,
    onTestFinished
} from 'vitest';

import { computeFleetReplay } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-replay.ts';
import { toMixedStartCommandId } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';

const evidence = { runId: 'trial', roster: { github: ['github-01', 'github-02'], cloudflare: ['cloudflare-03'] }, rows: [], events: [] };
const first = { agentId: 'github-01', provider: 'github', measured: false, routes: ['private'] };
const second = { agentId: 'github-02', provider: 'github' };
const third = { agentId: 'cloudflare-03', provider: 'cloudflare' };
const observers = [first, second, third];
const direct = { agentId: 'github-01', route: 'direct', iceRttMs: 0, extra: 'private' };
const artifact = {
    runId: 'trial',
    observations: [direct, { ...direct, iceRttMs: 20 }, { agentId: 'cloudflare-03', route: 'unknown' }],
    routes: ['private'],
    coverage: { planned: 1, measured: 7, sampled: 0, observers, extra: 'private' },
    passed: true,
    extra: 'private'
};

const text = JSON.stringify(artifact);
const malformedUtf8 = new TextEncoder().encode(text);
malformedUtf8[text.indexOf('private')] = 255;

async function createReplay() {
    const root = await mkdtemp(join(tmpdir(), 'fleet-replay-'));
    onTestFinished(() => rm(root, { recursive: true, force: true }));
    const results = join(root, 'results.jsonl');
    const events = join(root, 'events.jsonl');
    const ice = join(root, 'ice.json');
    await writeFile(results, '');
    await writeFile(events, '');
    const verify = () =>
        spawnSync(process.execPath, [
            'scripts/hosted-rallar/mixed-rtc/verify.ts',
            'trial',
            '--fleet',
            '2',
            '1',
            results,
            events,
            ice
        ], { encoding: 'utf8' });
    const negotiate = (runId: string) =>
        spawnSync(process.execPath, [
            '--import',
            'tsx',
            'scripts/hosted-rallar/mixed-rtc/diagnose.ts',
            '--negotiation',
            runId,
            '2',
            '1',
            results,
            events
        ], { encoding: 'utf8' });
    return { ice, events, verify, negotiate };
}

it('replays scoped pending RTC evidence without exposing raw events or granting delivery credit', async () => {
    const { events, negotiate } = await createReplay();
    const agentId = first.agentId;
    const runId = evidence.runId;
    const value = {
        kind: 'diagnostic',
        eventId: 'private-id',
        topic: 'rallar.bb.rtc.readiness_wait_started',
        commandId: 'rtc-absence-connect',
        connection: 'absenceRtc',
        transport: 'realtime',
        atEpochMs: 1000,
        history: { runtimeId: 'private-runtime', generation: 1, ordinal: 1 },
        control: { runId, agentId, rootCommandId: toMixedStartCommandId(runId, agentId) },
        payload: { extra: 'private-data' }
    };
    await writeFile(events, JSON.stringify({ agentId, value }));
    const replay = negotiate(runId);
    expect(replay.status, replay.stderr).toBe(0);
    expect(replay.stdout).not.toContain('private');
    const report = JSON.parse(replay.stdout);
    expect(report).not.toHaveProperty('passed');
    expect(report.observed).toBe(1);
    expect(report.agents[0]).toMatchObject({ agentId, readiness: 'pending' });
    expect(negotiate('another-run').status).toBe(2);
    await writeFile(events, 'private-invalid');
    const malformed = negotiate(runId);
    expect(malformed.status).toBe(2);
    expect(malformed.stderr + malformed.stdout).not.toContain('private');
});

it('recomputes pooled and observer summaries from sanitized observations without qualifying missing delivery', async () => {
    const { ice, verify } = await createReplay();
    await writeFile(ice, JSON.stringify(artifact));
    const replay = verify();
    expect(replay.status).toBe(1);
    expect(replay.stdout + replay.stderr).not.toContain('private');
    const route = { route: 'direct', samples: 2, measured: 2, medianMs: 10, p95Ms: 20 };
    const unknownRoute = { route: 'unknown', samples: 1, measured: 0, medianMs: null, p95Ms: null };
    const report = JSON.parse(replay.stdout);
    expect(report.passed).toBe(false);
    expect(report.routes).toEqual([route, unknownRoute]);
    expect(report.coverage).toEqual({
        planned: 3,
        sampled: 2,
        measured: 1,
        observers: [
            { ...first, measured: true, routes: [route] },
            { ...second, measured: false, routes: [] },
            { ...third, measured: false, routes: [unknownRoute] }
        ]
    });
});

it.each(
    [
        ['null coverage', { ...artifact, coverage: null }],
        ['non-array observations', { ...artifact, observations: {} }],
        ['missing observers', { ...artifact, coverage: {} }]
    ] as const
)('rejects fleet ICE with %s', (_reason, invalid) => {
    expect(computeFleetReplay(evidence, invalid)).toBeUndefined();
});

it.each(
    [
        ['missing', [first, second]],
        ['extra', [first, second, third, third]],
        ['reordered', [second, first, third]],
        ['duplicate', [first, first, third]],
        ['wrong provider', [first, second, { ...third, provider: 'github' }]]
    ] as const
)('rejects an invalid recorded observer roster (%s)', (_reason, observers) => {
    expect(computeFleetReplay(evidence, { ...artifact, coverage: { observers } })).toBeUndefined();
});

it.each(
    [
        ['null', null],
        ['foreign agent', { ...direct, agentId: 'private' }],
        ['invalid route', { ...direct, route: 'private' }],
        ['negative RTT', { ...direct, iceRttMs: -1 }],
        ['null RTT', { ...direct, iceRttMs: null }],
        ['string RTT', { ...direct, iceRttMs: '0' }],
        ['infinite RTT', { ...direct, iceRttMs: Infinity }]
    ] as const
)('rejects the whole fleet replay when a later observation has %s', (_reason, invalid) => {
    expect(computeFleetReplay(evidence, { ...artifact, observations: [direct, invalid] })).toBeUndefined();
});

it.each(
    [
        ['missing file', undefined, 'Could not read RTC evidence'],
        ['invalid JSON', 'private', 'Could not read RTC evidence'],
        ['invalid UTF-8', malformedUtf8, 'Could not read RTC evidence'],
        ['foreign run', JSON.stringify({ ...artifact, runId: 'private' }), 'Invalid fleet ICE evidence for this run and roster']
    ] as const
)('reports %s without printing fleet ICE or a partial report', async (_reason, content, diagnostic) => {
    const { ice, verify } = await createReplay();
    if (content !== undefined) {
        await writeFile(ice, content);
    }
    const replay = verify();
    expect(replay.status).toBe(2);
    expect(replay.stdout).toBe('');
    expect(replay.stderr.trim()).toBe(diagnostic);
});
