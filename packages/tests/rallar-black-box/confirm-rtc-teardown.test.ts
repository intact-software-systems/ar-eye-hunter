import { existsSync } from 'node:fs';
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { expect, it, onTestFinished } from 'vitest';
import { closeMarkerPath, waitForCloseMarker } from '../../../apps/rallar-black-box/scripts/headless-worker-close.ts';
import { confirmRtcTeardown, stopWorkersWithRtcConfirmation } from '../../../tests/playwright/rallar-black-box/confirm-rtc-teardown.ts';

function events(agentId: string, runId = 'run') {
    function line(topic: string, payload: object) {
        return JSON.stringify({
            runId,
            agentId,
            atEpochMs: 12,
            status: 'event',
            value: { connection: 'convergenceRtc', topic, payload }
        });
    }
    return {
        release: line('rallar.bb.barrier.resolved', { barrierId: 'outcomes-collected', resolution: { outcome: 'released' } }),
        start: line('rallar.browser.cleanup.started', { data: {} }),
        closed: line('rallar.browser.closed', { data: { status: 'closed', connection: 'convergenceRtc', cleanupErrors: [], disconnected: true } })
    };
}

it('signals only the released agent after its entire close reaches the controller journal, preserving a split line', async () => {
    const evidenceDir = await mkdtemp(join(tmpdir(), 'rtc-confirm-'));
    const stop = new AbortController();
    onTestFinished(async () => {
        stop.abort();
        await rm(evidenceDir, { recursive: true, force: true });
    });
    const journal = join(evidenceDir, 'events.jsonl');
    const a = events('a');
    const b = events('b');
    await writeFile(
        journal,
        [
            b.release,
            b.start,
            events('b', 'foreign').closed,
            events('x').closed,
            a.release,
            a.start,
            a.closed,
            b.closed.slice(0, -1)
        ].join('\n')
    );
    const reading = confirmRtcTeardown({
        evidenceDir,
        journal,
        expectedAgents: ['a', 'b'],
        runId: 'run',
        requireRelease: true,
        signal: AbortSignal.any([stop.signal, AbortSignal.timeout(2000)])
    });
    await waitForCloseMarker(evidenceDir, 'a', AbortSignal.timeout(1000));
    expect(existsSync(closeMarkerPath(evidenceDir, 'b'))).toBe(false);
    await appendFile(journal, '}\n');
    expect(await reading).toBe(2);
    expect(existsSync(closeMarkerPath(evidenceDir, 'b'))).toBe(true);
});

it('reaps the workers before propagating journal failure to the evidence exporter', async () => {
    const evidenceDir = await mkdtemp(join(tmpdir(), 'rtc-confirm-'));
    onTestFinished(() => rm(evidenceDir, { recursive: true, force: true }));
    const input = {
        evidenceDir,
        journal: join(evidenceDir, 'missing.jsonl'),
        expectedAgents: ['a'],
        runId: 'run',
        requireRelease: true,
        signal: AbortSignal.timeout(1000)
    };
    let reaped = false;
    const shutdown = stopWorkersWithRtcConfirmation(input, async () => {
        await wait(35);
        reaped = true;
    });
    await expect(shutdown).rejects.toMatchObject({ code: 'ENOENT' });
    expect(reaped).toBe(true);
});
