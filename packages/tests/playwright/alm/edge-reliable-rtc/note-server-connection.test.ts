import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EdgeTrialServerConnection } from '../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { noteServerConnection } from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/note-server-connection.ts';

class FakeSocket extends EventTarget {
    close(code?: number, reason?: string): void {
        this.end(code ?? 1005, reason ?? '');
    }

    end(code: number, reason: string): void {
        this.dispatchEvent(Object.assign(new Event('close'), { code, reason, wasClean: code !== 1006 }));
    }
}

describe('the ends of a page\'s connection to the server', () => {
    afterEach(() => vi.useRealTimers());

    function connect(): { readonly socket: FakeSocket; readonly connections: readonly EdgeTrialServerConnection[]; } {
        vi.useFakeTimers({ now: 1_000 });
        const socket = new FakeSocket();
        const connections: EdgeTrialServerConnection[] = [];
        noteServerConnection(socket, connections);
        vi.setSystemTime(1_100);
        socket.dispatchEvent(new Event('open'));
        vi.setSystemTime(5_000);
        return { socket, connections };
    }

    it('states when it opened and leaves an open one without an end', () => {
        expect(connect().connections).toEqual([{ openedAtMs: 1_100, closedByPage: undefined, end: undefined }]);
    });

    it('states an end that the other side or the network made, with its code and reason', () => {
        const { socket, connections } = connect();
        socket.end(1006, '');

        expect(connections).toEqual([
            { openedAtMs: 1_100, closedByPage: undefined, end: { atMs: 5_000, code: 1006, reason: '', wasClean: false } }
        ]);
    });

    it('tells an end that the page itself asked for', () => {
        const { socket, connections } = connect();
        socket.close(4_000, 'heartbeat');

        expect(connections[0]).toMatchObject({
            closedByPage: { atMs: 5_000, code: 4_000, reason: 'heartbeat' },
            end: { atMs: 5_000, code: 4_000, reason: 'heartbeat', wasClean: true }
        });
    });
});
