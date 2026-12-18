import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { observeApiSockets } from '../../../apps/rallar-black-box/scripts/postgres-observation/observe-api-sockets.ts';
it('keeps socket pressure, delivery, activity and close observations separate and private', ({ onTestFinished }) => {
    const directory = mkdtempSync(join(tmpdir(), 'api-socket-'));
    vi.useFakeTimers({ now: 1000 });
    onTestFinished(() => {
        vi.useRealTimers();
        rmSync(directory, { recursive: true, force: true });
    });
    const events: string[] = [];
    const handler = {
        open: () => events.push('open'),
        message: () => events.push('message'),
        drain: () => events.push('drain'),
        close: () => events.push('close')
    };
    const handlers: Parameters<typeof observeApiSockets>[1] = handler;
    observeApiSockets(directory, handlers);
    function socket() {
        return {
            close: () => {
                events.push('requested');
            },
            send: (value: string) => {
                if (value === 'private') {
                    throw new Error('private');
                }
                return Number(value);
            }
        };
    }
    const local = socket();
    const remote = socket();
    handlers.open(local);
    handlers.open(remote);
    expect(local.send('7')).toBe(7);
    expect(local.send('6')).toBe(6);
    vi.setSystemTime(1005);
    expect(local.send('-1')).toBe(-1);
    handlers.drain?.(local);
    handlers.message(remote, 'private');
    vi.setSystemTime(1010);
    expect(remote.send('0')).toBe(0);
    expect(() => remote.send('private')).toThrow('private');
    local.close();
    handlers.close(remote, 1006, 'private');
    handlers.close(local, 1000, 'private');
    expect(events).toEqual(['open', 'open', 'drain', 'message', 'requested', 'close', 'close']);
    const journal = readFileSync(join(directory, 'socket.jsonl'), 'utf8');
    expect(journal).not.toContain('private');
    const rows = journal.trim().split('\n').map((line) => JSON.parse(line));
    expect(rows.map((row) => [row.socket, row.kind])).toEqual([
        [1, 'open'],
        [2, 'open'],
        [1, 'sent'],
        [1, 'backpressure'],
        [1, 'drain'],
        [2, 'received'],
        [2, 'dropped'],
        [2, 'send-error'],
        [1, 'close-requested'],
        [2, 'close'],
        [1, 'close']
    ]);
    expect(rows.slice(-2)).toMatchObject([{ code: 1006, lastActivityAtEpochMs: 1005 }, { code: 1000, lastActivityAtEpochMs: 1005 }]);
});

it('keeps activity in its sampled UTC second when journaling crosses a boundary', ({ onTestFinished }) => {
    const directory = mkdtempSync(join(tmpdir(), 'api-socket-'));
    let now = 999;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now++);
    onTestFinished(() => {
        clock.mockRestore();
        rmSync(directory, { recursive: true, force: true });
    });
    const handlers: Parameters<typeof observeApiSockets>[1] = { open() {}, message() {}, close() {} };
    observeApiSockets(directory, handlers);
    const socket = { send: () => 1, close() {} };
    handlers.open(socket);
    now = 1999;
    socket.send();
    now = 2999;
    handlers.message(socket, 'private');
    now = 3000;
    handlers.message(socket, 'private');
    now = 4500;
    handlers.close(socket, 1006, '');
    const rows = readFileSync(join(directory, 'socket.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    expect(rows).toMatchObject([
        { kind: 'open', atEpochMs: 999 },
        { kind: 'sent', atEpochMs: 1999 },
        { kind: 'received', atEpochMs: 2999 },
        { kind: 'received', atEpochMs: 3000 },
        { kind: 'close', atEpochMs: 4500, lastActivityAtEpochMs: 3000 }
    ]);
});
