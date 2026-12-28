import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { exchangeTableMessage, requestTable } from '../../src/party/request-table.ts';

vi.mock('../../src/party/credentials.ts', () => ({ credentials: () => undefined }));

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it('rejects a table request through its promise when the guest session is gone', async () => {
    const scores = requestTable('/table-round', { kind: 'standings', lobbyId: 'evening' });
    await expect(scores).rejects.toThrow('Reconnect to your table.');
});

it('gives up at its limit when the network is gone and the socket cannot finish closing', async () => {
    const socket = {
        closing: false,
        close() {
            this.closing = true;
        },
        onmessage: undefined as ((event: { data: string; }) => void) | undefined
    };
    vi.stubGlobal('location', new URL('http://table.test/'));
    vi.stubGlobal('WebSocket', function WebSocket () {
        return socket;
    });
    const limit = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    const request = exchangeTableMessage('/table-display', { kind: 'display' });

    limit.abort(new Error('Time is up.'));
    socket.onmessage?.({ data: '{"status":"live"}' });

    await expect(request).rejects.toThrow('Time is up.');
    expect(socket.closing).toBe(true);
});
