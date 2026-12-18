import { computeEnduranceFleet, computeMixedFleet } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';

import { createEnduranceCounters } from '../../../scripts/hosted-rallar/mixed-rtc/endurance/install-endurance-observer.ts';
import { runEndurance } from '../../../scripts/hosted-rallar/mixed-rtc/endurance/run-endurance.ts';

it.each(['20', '35'])('supports a %s-per-side control without changing the paid ladder', (size) => {
    expect(computeMixedFleet(size, size)).toBeUndefined();
    const fleet = computeEnduranceFleet(size, size);
    expect(fleet?.total).toBe(Number(size) * 2);
    expect(fleet?.roster.cloudflare.at(-1)).toBe('cloudflare-' + Number(size) * 2);
    expect(computeEnduranceFleet('1', size)).toBeUndefined();
});

function setup() {
    const root = mkdtempSync(join(tmpdir(), 'rtc-endurance-'));
    const output = join(root, 'history.jsonl');
    const stop = new AbortController();
    vi.useFakeTimers();
    onTestFinished(() => {
        stop.abort();
        vi.useRealTimers();
        rmSync(root, { recursive: true, force: true });
    });
    const events = () => readFileSync(output, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    return { output, stop, events };
}

function browser(agentId: string, sessionId: string, peer: string) {
    const read = async () => ({
        observation: {
            agentId,
            sessionId,
            visible: true,
            connected: true,
            state: 'open',
            acceptedLayoutIdentity: { groupRevision: 2, presenceRevision: 2, version: 1, state: 'active' as const },
            desiredPeerIds: [peer],
            readyPeerIds: [peer]
        },
        lifecycle: { events: [], dropped: 0 },
        counters: { ...createEnduranceCounters(), route: 'unknown' as const, iceRttMs: undefined }
    });
    return { agentId, read: vi.fn(read), send: vi.fn(async () => true), receipts: vi.fn(async () => [peer]) };
}

it('keeps partial evidence past thirty seconds, detects duplicate controls and records recovery until stopped', async () => {
    const { output, stop, events } = setup();
    const left = browser('github-01', 'private-one', 'private-two');
    const right = browser('cloudflare-02', 'private-two', 'private-one');
    const read = right.read.getMockImplementation();
    if (!read) {
        throw new Error('Missing fixture');
    }
    right.read.mockRejectedValue(new Error('private-issue'));
    const run = runEndurance({ activation: 'passive', runId: 'local-test', agents: [left, right], output, signal: stop.signal });
    await vi.advanceTimersByTimeAsync(34000);
    expect(events().some((e) => e.kind === 'probe')).toBe(false);
    expect(events().at(-1)).toMatchObject({ kind: 'sample', missing: 1 });
    right.read.mockImplementation(read);
    await vi.advanceTimersByTimeAsync(40000);
    expect(events().some((e) => e.kind === 'probe' && e.passed && e.timeline?.stable)).toBe(true);
    left.receipts.mockResolvedValueOnce(['private-two', 'private-two']);
    await vi.advanceTimersByTimeAsync(9000);
    stop.abort();
    await run;
    expect(events().at(-1)).toMatchObject({ kind: 'stopped', reason: 'operator', timeline: { losses: 1, recoveries: 1 } });
    expect(events().find((row) => row.kind === 'probe' && !row.passed)).toMatchObject({
        expected: 2,
        received: 2,
        duplicates: 1,
        missing: 0,
        mismatchedReceivers: ['github-01']
    });
    expect(readFileSync(output, 'utf8')).not.toContain('private-');
    await expect(runEndurance({ activation: 'passive', runId: 'local-test', agents: [left, right], output, signal: stop.signal })).rejects.toThrow();
});

it('records a budget interruption even with a hung browser', async () => {
    const { output, stop, events } = setup();
    const left = browser('github-01', 'private-one', 'private-two');
    const right = browser('cloudflare-02', 'private-two', 'private-one');
    right.read.mockImplementation(() => new Promise(() => {}));
    const run = runEndurance({ activation: 'passive', runId: 'local-test', agents: [left, right], output, signal: stop.signal });
    await vi.advanceTimersByTimeAsync(50);
    stop.abort(new DOMException('budget', 'TimeoutError'));
    await run;
    expect(events().at(-1)).toMatchObject({ kind: 'stopped', reason: 'budget' });
});

it('finishes the original recording even if its name changes while running', async () => {
    const { output, stop } = setup();
    const agents = [browser('github-01', 'one', 'two'), browser('cloudflare-02', 'two', 'one')];
    const run = runEndurance({ activation: 'active', runId: 'local-test', agents, output, signal: stop.signal });
    await vi.advanceTimersByTimeAsync(25);
    renameSync(output, output + '.original');
    writeFileSync(output, 'untouched');
    stop.abort();
    await run;
    expect(readFileSync(output, 'utf8')).toBe('untouched');
    const lines = readFileSync(output + '.original', 'utf8').trim().split('\n');
    expect(JSON.parse(lines[0])).toMatchObject({ kind: 'started', activation: 'active' });
    expect(JSON.parse(lines.at(-1) ?? '')).toMatchObject({ kind: 'stopped', reason: 'operator' });
});

it('reports the missing direction separately from a failed send and an unrelated message', async () => {
    const { output, stop, events } = setup();
    const left = browser('github-01', 'session-a', 'session-b');
    const right = browser('cloudflare-02', 'session-b', 'session-a');
    left.send.mockResolvedValueOnce(false);
    left.receipts.mockRejectedValueOnce(new Error('page unavailable'));
    right.receipts.mockResolvedValueOnce(['unrelated-session']);
    const run = runEndurance({ activation: 'active', runId: 'local-test', agents: [left, right], output, signal: stop.signal });
    await vi.advanceTimersByTimeAsync(4100);
    stop.abort();
    await run;
    const probes = events().filter((row) => row.kind === 'probe');
    expect(probes[0]).toMatchObject({
        passed: false,
        expected: 2,
        received: 0,
        missing: 2,
        unexpected: 1,
        unreadable: ['github-01'],
        failedSenders: ['github-01'],
        missingLinks: [{ from: 'cloudflare-02', to: 'github-01' }, { from: 'github-01', to: 'cloudflare-02' }]
    });
    expect(probes[1]).toMatchObject({ passed: true, received: 2, missing: 0 });
    expect(readFileSync(output, 'utf8')).not.toContain('unrelated-session');
});
