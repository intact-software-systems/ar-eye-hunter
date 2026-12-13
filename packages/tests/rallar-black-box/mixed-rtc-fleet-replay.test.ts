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
    return { ice, verify };
}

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

it('rejects unreadable, foreign and malformed ICE without printing the input or a partial report', async () => {
    const { ice, verify } = await createReplay();
    const wrongRosters = [
        [first, second],
        [first, second, third, third],
        [second, first, third],
        [first, first, third],
        [first, second, { ...third, provider: 'github' }]
    ];
    const wrongSamples = [
        null,
        { ...direct, agentId: 'private' },
        { ...direct, route: 'private' },
        { ...direct, iceRttMs: -1 },
        { ...direct, iceRttMs: null },
        { ...direct, iceRttMs: '0' }
    ];
    const invalid = [
        { ...artifact, runId: 'private' },
        { ...artifact, coverage: null },
        ...wrongRosters.map((observers) => ({ ...artifact, coverage: { observers } })),
        { ...artifact, observations: {} },
        ...wrongSamples.map((row) => ({ ...artifact, observations: [direct, row] }))
    ];
    const text = JSON.stringify(artifact);
    const malformedUtf8 = new TextEncoder().encode(text);
    malformedUtf8[text.indexOf('private')] = 255;
    const files = [
        undefined,
        'private',
        malformedUtf8,
        text.replace('"iceRttMs":0', '"iceRttMs":1e400'),
        ...invalid.map((item) => JSON.stringify(item))
    ];
    for (const content of files) {
        if (content !== undefined) {
            await writeFile(ice, content);
        }
        const replay = verify();
        expect(replay.status).toBe(2);
        expect(replay.stdout).toBe('');
        expect(replay.stderr).not.toContain('private');
    }
});
