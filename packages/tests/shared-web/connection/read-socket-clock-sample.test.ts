import { describe, expect, it } from 'vitest';

import { readSocketClockSample } from '@shared-web/browser/connection/server-clock/read-socket-clock-sample.ts';
import type { PlatformBuild } from '@shared/api/api-config.ts';
import { replyToSocketClockRequest } from '@shared/websocket/socket-clock.ts';

const BUILD: PlatformBuild = { id: 'a'.repeat(40), committedAtEpochMs: 1_799_999_000_000 };

class ClockSocket extends EventTarget {
    readonly readyState = 1;
    request = '';

    send(text: string): void {
        this.request = text;
    }

    reply(request: string, peerId: string, build: PlatformBuild | null = BUILD): void {
        const data = replyToSocketClockRequest(request, { serverPeerId: peerId, build }, () => 10_000);
        this.dispatchEvent(new MessageEvent('message', { data }));
    }
}

describe('connection-local server clock sample', () => {
    it('bounds the full round trip and ignores an unrelated response from the same server', async () => {
        const socket = new ClockSocket();
        let now = 20;
        const pending = readSocketClockSample({
            readSocket: () => socket,
            expectedServerPeerId: 'node',
            nowMonotonicMs: () => now,
            signal: AbortSignal.timeout(1_000)
        });
        socket.reply('rallar.clock.request.v1 ' + crypto.randomUUID(), 'node');
        await Promise.resolve();
        now = 57;
        socket.reply(socket.request, 'node');
        expect((await pending).right).toEqual({
            remoteEpochMs: 10_000,
            serverBuild: BUILD,
            requestStartedAtMonotonicMs: 20,
            responseReceivedAtMonotonicMs: 57
        });
    });

    it('refuses a reply whose build the build rule refuses', async () => {
        const socket = new ClockSocket();
        const pending = readSocketClockSample({
            readSocket: () => socket,
            expectedServerPeerId: 'node',
            nowMonotonicMs: () => 0,
            signal: AbortSignal.timeout(1_000)
        });
        socket.reply(socket.request, 'node', { ...BUILD, id: 'abc123' });
        expect((await pending).left?.cause.message).toBe(
            'Socket clock response has an invalid time, build, peer or connection.'
        );
    });

    it.each(['wrong peer', 'replacement', 'cancellation', 'closed'] as const)('rejects %s during renewal', async (failure) => {
        const original = new ClockSocket();
        let current = original;
        const lifetime = new AbortController();
        const pending = readSocketClockSample({
            readSocket: () => current,
            expectedServerPeerId: 'server',
            nowMonotonicMs: () => 0,
            signal: lifetime.signal
        });
        if (failure === 'replacement') {
            current = new ClockSocket();
        }
        if (failure === 'cancellation') {
            lifetime.abort();
        }
        if (failure === 'closed') {
            original.dispatchEvent(new Event('close'));
        }
        original.reply(original.request, failure === 'wrong peer' ? 'different-node' : 'server');
        expect((await pending).right).toBeUndefined();
    });
});
