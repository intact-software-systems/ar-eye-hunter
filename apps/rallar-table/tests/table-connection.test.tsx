// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { rallar } from '@shared-web/browser/rallar.ts';

import { catalogue } from '../src/catalogue.ts';
import type { EndedTable } from '../src/party/group-table.tsx';
import { ReconnectControls, reconnectFailed } from '../src/party/reconnect-controls.tsx';
import { useTableConnection } from '../src/party/use-table-connection.ts';
import type { Match, TurnState } from '../src/table-match.ts';
import type { TableRoom } from '../src/table-room.ts';

const roomRef = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'room' };

class TableSocket {
    static readonly OPEN = 1;
    static opened: TableSocket[] = [];
    readyState = 0;
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string; }) => void) | null = null;
    onclose: ((event: { code: number; reason: string; }) => void) | null = null;
    constructor() {
        TableSocket.opened.push(this);
    }
    send() {}
    close() {
        this.readyState = 3;
    }
    answer(view: object = {}) {
        this.readyState = 1;
        this.onmessage?.({ data: JSON.stringify({ game: 'ludo', series: 'series', ready: 1, ...view }) });
    }
    end(code: number, reason = '') {
        this.readyState = 3;
        this.onclose?.({ code, reason });
    }
}

let endPlatformConnection: () => void;
const start = vi.fn();

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('WebSocket', TableSocket);
    TableSocket.opened = [];
    start.mockReset().mockResolvedValue({ connected: true });
    vi.spyOn(rallar, 'start').mockImplementation(start);
    vi.spyOn(rallar, 'session').mockReturnValue(undefined);
    vi.spyOn(rallar.rooms, 'enter').mockImplementation(vi.fn());
    vi.spyOn(rallar.ws, 'onLifecycle').mockImplementation((listener) => {
        endPlatformConnection = () => listener({ kind: 'disconnected', reason: 'reconnect-exhausted' } as Parameters<typeof listener>[0]);
        return () => {};
    });
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

async function openTablePage() {
    const table = {
        game: catalogue.find(({ id }) => id === 'ludo'),
        room: { roomRef },
        count: 3,
        creator: true
    } as TableRoom;
    const ends: EndedTable[] = [];
    const started: boolean[] = [];
    const ended = (end: EndedTable) => void ends.push(end);
    let connection: ReturnType<typeof useTableConnection>;
    function Page() {
        connection = useTableConnection({ table, onEnd: ended, leave: () => {}, onStarted: (next) => void started.push(next) });
        return <ReconnectControls connection={connection} />;
    }
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => root.render(<Page />));
    return { container, ends, started, connection: () => connection, close: () => act(async () => root.unmount()) };
}

it('keeps one table connection when the way back starts before the first one has opened', async () => {
    const page = await openTablePage();
    try {
        const [first] = TableSocket.opened;
        await act(async () => endPlatformConnection());
        expect(TableSocket.opened).toHaveLength(2);
        expect(first.readyState).toBe(3);
        await act(async () => TableSocket.opened[1].answer());
        await act(async () => first.end(4003));
        expect(page.ends).toEqual([]);
    }
    finally {
        await page.close();
    }
});

it('does not call a new drop failed because an earlier way back failed', async () => {
    const page = await openTablePage();
    try {
        await act(async () => TableSocket.opened[0].answer());
        start.mockRejectedValueOnce(new ApiHttpError('POST', '/api/ws/ticket', 403, ''));
        await act(async () => endPlatformConnection());
        start.mockReturnValue(new Promise(() => {}));
        await act(async () => TableSocket.opened[0].end(1006));
        expect(page.container.textContent).toContain('Reconnect');
        expect(page.container.textContent).not.toContain(reconnectFailed);
    }
    finally {
        await page.close();
    }
});

function finishedMatch(reason: string): Match<TurnState> {
    return { id: reason, position: { side: 0 }, history: [], revision: 1, result: { winner: 0, reason } };
}

it('ends with the result of the match on the table, not of an earlier game', async () => {
    const page = await openTablePage();
    try {
        const [socket] = TableSocket.opened;
        await act(async () => socket.answer({ game: 'checkers', series: 'first' }));
        page.connection().showHosted({ match: finishedMatch('Ivory has no legal moves.'), waiting: false, seat: 0 });
        const match = finishedMatch('Lower sum wins.');
        await act(async () => socket.answer({ game: 'black-hole', series: 'second', seat: 1, match }));
        page.connection().end('Black Hole is over.');
        await act(async () => socket.answer({ game: 'checkers', series: 'third' }));
        page.connection().end('The next game did not start.');
        expect(page.ends.map(({ title, result }) => [title, result])).toEqual([
            ['Black Hole', 'You lost · Lower sum wins.'],
            ['Checkers', undefined]
        ]);
    }
    finally {
        await page.close();
    }
});

it('tells whether a player-hosted match has started only when its host’s page knows', async () => {
    const page = await openTablePage();
    try {
        await act(async () => TableSocket.opened[0].answer({ game: 'checkers', series: 'first' }));
        page.connection().showHosted({ waiting: false, seat: 0 });
        expect(page.started).toEqual([]);
        page.connection().showHosted({ waiting: true, seat: 0 });
        expect(page.started).toEqual([false]);
        page.connection().showHosted({ match: finishedMatch('Ivory has no legal moves.'), waiting: false, seat: 0 });
        expect(page.started).toEqual([false, true]);
    }
    finally {
        await page.close();
    }
});
