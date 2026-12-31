import type { BrowserContext, Page, WebSocket } from '@playwright/test';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { BrowserWireRecorder } from '@shared-test/wire-meter/browser-wire-recorder.ts';

const FROM_MS = 1_000;
const TO_MS = 2_000;

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

function openRecordedPage() {
    // The HTTP side has tests of its own against a real browser session's events.
    const session = Object.assign(new EventEmitter(), { send: () => Promise.resolve() });
    const context = Object.assign(new EventEmitter(), {
        newCDPSession: () => Promise.resolve(session)
    }) as object as EventEmitter & BrowserContext;
    const page = new EventEmitter() as EventEmitter & Page;
    const recorder = new BrowserWireRecorder({ context, role: 'host', apiHost: 'localhost:1' });
    context.emit('page', page);
    const openSocket = (atMs: number, target: string) => {
        const socket = Object.assign(new EventEmitter(), { url: () => `ws://localhost:1${target}` });
        vi.setSystemTime(atMs);
        page.emit('websocket', socket as EventEmitter & WebSocket);
        return {
            receive: (receivedAtMs: number, payload: string) => {
                vi.setSystemTime(receivedAtMs);
                socket.emit('framereceived', { payload });
            },
            close: (closedAtMs: number) => {
                vi.setSystemTime(closedAtMs);
                socket.emit('close');
            }
        };
    };
    return { recorder, openSocket };
}

it('gives the connection that was open through the whole window, with nothing of one that closed before it', () => {
    const { recorder, openSocket } = openRecordedPage();
    const first = openSocket(100, '/ws/first');
    first.receive(150, 'of another connection');
    first.close(200);
    const second = openSocket(300, '/ws/second');
    second.receive(400, 'before');
    second.receive(FROM_MS, 'in');
    second.receive(TO_MS, 'after');
    second.close(TO_MS + 1);

    expect(recorder.resolveSteadyConnection(FROM_MS, TO_MS).right).toEqual({
        target: '/ws/second',
        earlierFrames: [{ atMs: 400, direction: 'received', text: 'before' }],
        frames: [{ atMs: FROM_MS, direction: 'received', text: 'in' }]
    });
});

it('refuses a window in which the connection closed and did not come back', () => {
    const { recorder, openSocket } = openRecordedPage();
    openSocket(100, '/ws/first').close(1_500);

    expect(recorder.resolveSteadyConnection(FROM_MS, TO_MS).left).toContain('host');
});

it('refuses a window in which the page reconnected, and one without a connection', () => {
    const { recorder, openSocket } = openRecordedPage();
    openSocket(100, '/ws/first').close(1_400);
    openSocket(1_500, '/ws/second');

    expect(recorder.resolveSteadyConnection(FROM_MS, TO_MS).left).toContain('host');
    expect(openRecordedPage().recorder.resolveSteadyConnection(FROM_MS, TO_MS).left).toContain('host');
});

it('refuses a window in which the only connection opened', () => {
    const { recorder, openSocket } = openRecordedPage();
    openSocket(1_500, '/ws/late');

    expect(recorder.resolveSteadyConnection(FROM_MS, TO_MS).left).toContain('host');
});

it('refuses a window through which two connections were open', () => {
    const { recorder, openSocket } = openRecordedPage();
    openSocket(100, '/ws/first');
    openSocket(200, '/ws/second');

    expect(recorder.resolveSteadyConnection(FROM_MS, TO_MS).left).toContain('host');
});
