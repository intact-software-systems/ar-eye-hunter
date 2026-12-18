import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { observeBrowserSockets } from '../../../apps/rallar-black-box/scripts/postgres-observation/observe-browser-sockets.ts';
import { writeBrowserClaims } from '../../../apps/rallar-black-box/scripts/postgres-observation/write-browser-claims.ts';

class Socket extends EventTarget {
    readonly url: string;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    readyState = Socket.OPEN;
    constructor(url: string) {
        super();
        this.url = url;
    }
    send(_value: string) {}
    close(code?: number, reason?: string) {
        if (code === 1006) {
            throw new Error('invalid close code');
        }
        this.readyState = Socket.CLOSING;
        this.dispatchEvent(Object.assign(new Event('close'), { code, reason, wasClean: true }));
    }
}

beforeEach(() => {
    vi.useFakeTimers({ now: 1000, toFake: ['Date'] });
    vi.stubGlobal('window', { WebSocket: Socket, __readBrowserClaims: () => [] });
    observeBrowserSockets('127.0.0.1:18160');
    return () => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    };
});

it('keeps API close calls distinct from observed events without URLs or reasons', async ({ onTestFinished }) => {
    const storage = await mkdtemp(join(tmpdir(), 'socket-observation-'));
    onTestFinished(() => rm(storage, { recursive: true, force: true }));
    vi.stubEnv('RALLAR_BLACK_BOX_CAPTURE_LIVENESS', 'true');
    vi.stubEnv('RALLAR_BLACK_BOX_SCHEDULING_DELAY', 'dispatch-control');
    new window.WebSocket('ws://127.0.0.1:18164/control');
    const url = 'ws://127.0.0.1:18160/api/ws/session?ticket=private';
    const local = new window.WebSocket(url);
    const remote = new window.WebSocket(url);
    vi.setSystemTime(1100);
    local.dispatchEvent(new Event('open'));
    vi.setSystemTime(1200);
    expect(() => remote.close(1006)).toThrow('invalid close code');
    local.close(1000, 'private reason');
    vi.setSystemTime(1300);
    remote.dispatchEvent(Object.assign(new Event('close'), { code: 1006, reason: 'private', wasClean: false }));
    const page = { url: () => 'http://127.0.0.1:18163/', evaluate: async <T>(read: () => T) => read() };
    await writeBrowserClaims(page, 'controller-01', join(storage, 'close-evidence'));
    expect(JSON.parse(await readFile(join(storage, 'browser-ws-controller-01.json'), 'utf8'))).toEqual([
        {
            sent: [],
            received: [],
            lastActivityAtEpochMs: 1100,
            createdAtEpochMs: 1000,
            openedAtEpochMs: 1100,
            closeRequestedAtEpochMs: 1200,
            closedAtEpochMs: 1200,
            code: 1000,
            wasClean: true
        },
        {
            sent: [],
            received: [],
            lastActivityAtEpochMs: null,
            createdAtEpochMs: 1000,
            openedAtEpochMs: null,
            closeRequestedAtEpochMs: null,
            closedAtEpochMs: 1300,
            code: 1006,
            wasClean: false
        }
    ]);
});

it('installs the worker-transpiled initialization script in an isolated page realm', () => {
    const script = execFileSync(process.execPath, [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        `
 import {observeBrowserSockets} from './apps/rallar-black-box/scripts/postgres-observation/observe-browser-sockets.ts';
 import {runInNewContext} from 'node:vm';
 const window={WebSocket};
 runInNewContext('('+observeBrowserSockets.toString()+')("localhost")',{window});
 console.log(JSON.stringify(window.__readBrowserSockets()));
 `
    ], { encoding: 'utf8' });
    expect(script.trim()).toBe('[]');
});

it('samples each active second per direction and tracks exact final activity before a remote close', () => {
    const socket = new window.WebSocket('ws://127.0.0.1:18160/api/ws');
    socket.dispatchEvent(new Event('open'));
    socket.send('private');
    vi.setSystemTime(1499);
    socket.send('private');
    socket.dispatchEvent(new Event('message'));
    vi.setSystemTime(3000);
    socket.dispatchEvent(new Event('message'));
    vi.setSystemTime(3400);
    socket.dispatchEvent(new Event('message'));
    vi.setSystemTime(3500);
    socket.dispatchEvent(Object.assign(new Event('close'), { code: 1006, wasClean: false }));
    const rows = window.__readBrowserSockets?.();
    expect(rows).toMatchObject([{ sent: [1000], received: [1499, 3000], lastActivityAtEpochMs: 3400 }]);
    expect(JSON.stringify(rows)).not.toContain('private');
});

it.each([undefined, 'false'])('leaves browser socket evidence off for %s and retains claims', async (flag) => {
    const storage = await mkdtemp(join(tmpdir(), 'socket-observation-'));
    try {
        vi.stubEnv('RALLAR_BLACK_BOX_CAPTURE_LIVENESS', flag);
        vi.stubEnv('RALLAR_BLACK_BOX_SCHEDULING_DELAY', 'dispatch-control');
        const page = { url: () => 'http://127.0.0.1:18163/', evaluate: async <T>(read: () => T) => read() };
        await writeBrowserClaims(page, 'controller-01', join(storage, 'close-evidence'));
        expect(await readFile(join(storage, 'browser-claims-controller-01.jsonl'), 'utf8')).toBe('');
        await expect(readFile(join(storage, 'browser-ws-controller-01.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    }
    finally {
        await rm(storage, { recursive: true, force: true });
    }
});
