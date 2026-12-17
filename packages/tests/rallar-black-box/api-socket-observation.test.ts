import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { observeApiSockets } from '../../../apps/rallar-black-box/scripts/postgres-observation/observe-api-sockets.ts';

it('distinguishes an API close call from a received close on another socket without recording reasons', ({ onTestFinished }) => {
    const directory = mkdtempSync(join(tmpdir(), 'api-socket-'));
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    const open = vi.fn();
    const close = vi.fn();
    const handler = { open, close };
    observeApiSockets(directory, handler);
    const request = vi.fn();
    const local = { close: request };
    const remote = { close: vi.fn() };
    handler.open(local);
    handler.open(remote);
    local.close(4001, 'private-request');
    handler.close(remote, 1006, 'private-remote');
    handler.close(local, 4001, 'private-local');
    expect(open).toHaveBeenCalledWith(local);
    expect(close).toHaveBeenCalledWith(remote, 1006, 'private-remote');
    expect(request).toHaveBeenCalledWith(4001, 'private-request');
    const rows = readFileSync(join(directory, 'socket.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    const atEpochMs = expect.any(Number);
    expect(rows).toEqual([
        { kind: 'open', socket: 1, atEpochMs, code: null },
        { kind: 'open', socket: 2, atEpochMs, code: null },
        { kind: 'close-requested', socket: 1, atEpochMs, code: 4001 },
        { kind: 'close', socket: 2, atEpochMs, code: 1006 },
        { kind: 'close', socket: 1, atEpochMs, code: 4001 }
    ]);
});
