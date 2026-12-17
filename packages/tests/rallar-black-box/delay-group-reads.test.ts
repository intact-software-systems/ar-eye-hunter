import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';

import { GroupReadReplay, verifyGroupReadReplay } from '../../../apps/rallar-black-box/scripts/postgres-observation/delay-group-reads.ts';

const scope = {
    apiBaseUrl: 'http://127.0.0.1:18160',
    applicationId: 'private-app',
    workspaceId: 'private-ws',
    roomId: 'private-room'
};
const path = scope.apiBaseUrl + '/api/state/apps/private-app/workspaces/private-ws/groups/private-room';
const target = new URL(path + '?minPresenceRevision=2&minGroupRevision=3');

it('only holds the first fourteen floored group reads after the marker and records zero-delay controls', async () => {
    const storage = mkdtempSync(join(tmpdir(), 'group-replay-'));
    vi.useFakeTimers({ now: 100 });
    onTestFinished(() => {
        vi.useRealTimers();
        rmSync(storage, { recursive: true, force: true });
    });
    const replay = new GroupReadReplay(scope, storage, 'controller-04');
    await replay.beforeRequest(target, 'GET');
    writeFileSync(join(storage, 'group-replay-start'), '');
    await replay.beforeRequest(target, 'POST');
    await replay.beforeRequest(new URL(path + '?minGroupRevision=1'), 'GET');
    for (const part of ['18160', 'private-app', 'private-ws', 'private-room']) {
        await replay.beforeRequest(new URL(target.href.replace(part, part === '18160' ? '18161' : 'other')), 'GET');
    }
    const first = replay.beforeRequest(target, 'GET');
    await vi.advanceTimersByTimeAsync(1400);
    await first;
    const log = (id: string) => readFileSync(join(storage, 'group-reads-' + id + '.jsonl'), 'utf8');
    expect(JSON.parse(log('controller-04'))).toEqual({ atEpochMs: 100, heldMs: 1400, requestedMs: 1400 });
    const control = new GroupReadReplay(scope, storage, 'controller-05');
    for (let index = 0; index < 15; index++) {
        await control.beforeRequest(target, 'GET');
    }
    const records = log('controller-05').trim().split('\n').map((line) => JSON.parse(line));
    expect(records).toEqual(Array(14).fill({ atEpochMs: 1500, heldMs: 0, requestedMs: 0 }));
});

it('requires a capture file from every agent and rejects nonzero control holds', async () => {
    const storage = mkdtempSync(join(tmpdir(), 'group-evidence-'));
    onTestFinished(() => rmSync(storage, { recursive: true, force: true }));
    writeFileSync(join(storage, 'group-replay-start'), '100');
    const agents = ['controller-01', 'controller-02', 'controller-03'];
    function log(agent: string, requestedMs: number, heldMs: number): void {
        writeFileSync(join(storage, 'group-reads-' + agent + '.jsonl'), JSON.stringify({ atEpochMs: 110, requestedMs, heldMs }));
    }
    log(agents[0], 1400, 1401);
    log(agents[1], 0, 0);
    await expect(verifyGroupReadReplay(storage, agents)).rejects.toMatchObject({ code: 'ENOENT' });
    log(agents[2], 0, 1200);
    await expect(verifyGroupReadReplay(storage, agents)).rejects.toThrow('Invalid group read timing');
    writeFileSync(join(storage, 'group-reads-controller-03.jsonl'), '');
    await expect(verifyGroupReadReplay(storage, agents)).resolves.toBeUndefined();
});
