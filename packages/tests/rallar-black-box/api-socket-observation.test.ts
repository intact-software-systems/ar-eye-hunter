import { execFileSync } from 'node:child_process';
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

it('records incoming native frames without resetting application activity or consuming existing handlers', async ({ onTestFinished }) => {
    const directory = mkdtempSync(join(tmpdir(), 'api-control-'));
    vi.useFakeTimers({ now: 10 });
    onTestFinished(() => {
        vi.useRealTimers();
        rmSync(directory, { recursive: true, force: true });
    });
    const events: string[] = [];
    const handlers: Parameters<typeof observeApiSockets>[1] = {
        open() {},
        message() {},
        close() {},
        async pong(_ws, payload) {
            await Promise.resolve();
            events.push(new TextDecoder().decode(payload));
        }
    };
    observeApiSockets(directory, handlers);
    const socket = { send: () => 1, close() {} };
    handlers.open(socket);
    vi.setSystemTime(50);
    const data = new TextEncoder().encode('private');
    handlers.ping?.(socket, data);
    vi.setSystemTime(75);
    await handlers.pong?.(socket, data);
    expect(events).toEqual(['private']);
    const journal = readFileSync(join(directory, 'socket.jsonl'), 'utf8');
    expect(journal).not.toContain('private');
    expect(journal.trim().split('\n').slice(1).map((line) => JSON.parse(line))).toEqual([
        { kind: 'ping', socket: 1, atEpochMs: 50, lastActivityAtEpochMs: 10, code: null },
        { kind: 'pong', socket: 1, atEpochMs: 75, lastActivityAtEpochMs: 10, code: null }
    ]);
});

it.skipIf(process.env.RALLAR_BLACK_BOX_KEEPALIVE_CONTROL !== '1')(
    'observes native pongs on idle Chromium while regular application traffic keeps its sibling active',
    () => {
        const output = execFileSync('bun', [join(import.meta.dirname, 'run-native-keepalive.ts')], {
            encoding: 'utf8',
            timeout: 170000,
            stdio: ['ignore', 'pipe', 'pipe']
        });
        const evidence = JSON.parse(output);
        expect(evidence.serverOpens).toBe(2);
        expect(evidence.serverCloses).toEqual([]);
        expect(evidence.idleMs).toBeGreaterThanOrEqual(135000);
        expect(evidence.activeReceives).toBeGreaterThanOrEqual(8);
        expect(evidence.keepalives).toContainEqual(expect.objectContaining({ kind: 'pong', socket: 1 }));
        expect(evidence.keepalives).not.toContainEqual(expect.objectContaining({ socket: 2 }));
    },
    180000
);
