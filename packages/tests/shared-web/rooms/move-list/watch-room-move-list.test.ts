import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { RallarRoomMoveList } from '@shared-web/browser/rooms/move-list/rallar-room-move-list.ts';
import type { RoomMoveListPlace } from '@shared-web/browser/rooms/move-list/room-move-list-place.ts';
import { ServerRoomMoveList } from '@shared-web/browser/rooms/move-list/server-room-move-list.ts';
import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics, type AuthSession } from '@shared/api/api-config.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { ViewPushBrowser } from '../../api/view-push-browser.ts';

const scope = { applicationId: 'app-1', workspaceId: 'workspace-1' };
const room = { ...scope, groupId: 'room-1' };
const ada: AuthSession = { clientId: 'ada', username: 'ada', sessionId: 'session', accessToken: 'test', expiresAtEpochMs: 9_999_999_999_999 };

/** The server's list, read in pages of two moves. */
class StoredMoveList {
    listId = 'list-1';
    openedAtEpochMs = 1;
    result: RoomMoveList.Result | null = null;
    moves: RoomMoveList.Move[] = [];
    exists = true;
    readonly reads: number[] = [];
    beforeAnswer: () => Promise<void> | void = () => undefined;

    append(count: number): void {
        for (let step = 0; step < count; step++) {
            this.moves.push({ number: this.moves.length + 1, seat: 1, acceptedAtEpochMs: 2, value: this.listId });
        }
    }

    replace(listId: string): void {
        Object.assign(this, { listId, openedAtEpochMs: this.openedAtEpochMs + 1, moves: [], result: null });
    }

    readonly fetch = async (path: string): Promise<Response> => {
        const from = Number(new URL(path, 'http://localhost').searchParams.get('from'));
        this.reads.push(from);
        const { listId, openedAtEpochMs, result, moves } = this;
        const list = { listId, rulesId: 'rules@1', seats: [{ seat: 1, principalId: 'ada' }], openedAtEpochMs, lastNumber: moves.length, result };
        const page = this.exists ? { list, moves: moves.slice(from - 1, from + 1) } : { list: null, moves: [] };
        await this.beforeAnswer();
        return Response.json(page);
    };
}

let stored: StoredMoveList;
let push: ViewPushBrowser;
let updates: RoomMoveListPlace.Update[];
let page: EventTarget;

beforeEach(() => {
    configureApiClient({ apiBaseUrl: '' });
    page = new EventTarget();
    vi.stubGlobal('window', page);
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    vi.stubGlobal('navigator', { onLine: true });
    stored = new StoredMoveList();
    vi.stubGlobal('fetch', stored.fetch);
    push = new ViewPushBrowser(() => ada);
    updates = [];
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

function watch(): () => void {
    const browser = Object.assign(push, { auth: { onChange: () => () => undefined } });
    return new ServerRoomMoveList(browser, room).watch((update) => updates.push(update));
}

/** Watches the list and then misses the notice of a change that this page asks for. */
async function changeUnnoticed(change: RoomMoveListChange, answer: () => RoomMoveListChange.Outcome): Promise<() => void> {
    const moveList = new ServerRoomMoveList(Object.assign(push, { auth: { onChange: () => () => undefined } }), room);
    const stop = moveList.watch((update) => updates.push(update));
    await vi.waitFor(() => expect(updates).toHaveLength(1));
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => init?.method === 'POST' ? Response.json(answer()) : stored.fetch(path));
    vi.useFakeTimers();
    await moveList.change({ change, requestId: 'move-list-request-0001', signal: undefined });
    await vi.advanceTimersByTimeAsync(2_000);
    vi.useRealTimers();
    return stop;
}

function notify(groupId = room.groupId): void {
    const message: ALMessage = newALBroadcastMessage({
        createdAtEpochMs: 1,
        senderId: 'server',
        route: newALRoute(AppTopics.viewInvalidated, 'change', 'all'),
        scope: 'all',
        typeId: AppTopics.viewInvalidated,
        resource: { version: 1, resource: 'room-move-list', scope, groupId, principalId: 'ada', changeId: 'change' }
    });
    push.deliver({ ...message, targets: { mode: 'broadcast', scope: 'principal', principalRef: { ...scope, principalId: 'ada' } } });
}

function deliveredNumbers(): number[] {
    return updates.flatMap((update) => update.status === 'current' ? update.moves.map((move) => move.number) : []);
}

async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 10));
}

it('delivers the moves already there and then only the new ones, each once and in order', async () => {
    stored.append(5);
    const stop = watch();
    await vi.waitFor(() => expect(deliveredNumbers()).toEqual([1, 2, 3, 4, 5]));
    expect(stored.reads).toEqual([1, 3, 5]);
    stored.append(1);
    notify();
    await vi.waitFor(() => expect(deliveredNumbers()).toEqual([1, 2, 3, 4, 5, 6]));
    expect(stored.reads.at(-1)).toBe(6);
    expect(updates).toHaveLength(2);
    stop();
});

it('delivers a move once when several notices arrive while a read is in flight', async () => {
    const stop = watch();
    await vi.waitFor(() => expect(updates).toHaveLength(1));
    const answer = Promise.withResolvers<void>();
    stored.beforeAnswer = () => answer.promise;
    stored.append(1);
    notify();
    await vi.waitFor(() => expect(stored.reads).toHaveLength(2));
    stored.append(1);
    notify();
    notify();
    answer.resolve();
    await vi.waitFor(() => expect(deliveredNumbers()).toEqual([1, 2]));
    await settle();
    expect(deliveredNumbers()).toEqual([1, 2]);
    stop();
});

it('reads what it missed after the socket, the page or the room came back, and tells nothing when nothing changed', async () => {
    const stop = watch();
    await vi.waitFor(() => expect(updates).toHaveLength(1));
    const recoveries = [
        () => push.reopen(),
        () => push.returnTo(room),
        () => page.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    ];
    for (const [index, recover] of recoveries.entries()) {
        stored.append(1);
        recover();
        await vi.waitFor(() => expect(deliveredNumbers()).toHaveLength(index + 1));
    }
    const { length } = updates;
    push.reopen();
    await settle();
    expect(updates).toHaveLength(length);
    stop();
});

it('starts a replacing list at its first move, also when it is already longer', async () => {
    stored.append(1);
    const stop = watch();
    await vi.waitFor(() => expect(deliveredNumbers()).toEqual([1]));
    stored.replace('list-2');
    stored.append(3);
    notify();
    await vi.waitFor(() => expect(updates.at(-1)).toMatchObject({ list: { listId: 'list-2' }, moves: [{ number: 1 }, { number: 2 }, { number: 3 }] }));
    expect(updates.at(-1)).toMatchObject({ moves: [{ value: 'list-2' }, { value: 'list-2' }, { value: 'list-2' }] });
    stop();
});

it('tells a result that came without a move, and a room without a list', async () => {
    stored.exists = false;
    const stop = watch();
    await vi.waitFor(() => expect(updates).toEqual([{ status: 'current', place: 'server', list: null, moves: [] }]));
    stored.exists = true;
    stored.append(1);
    notify();
    await vi.waitFor(() => expect(deliveredNumbers()).toEqual([1]));
    stored.result = { status: 'unconfirmed', trust: 'player-reported', lastNumber: 1, reports: [{ seat: 1, value: 'won' }] };
    notify();
    await vi.waitFor(() => expect(updates.at(-1)).toMatchObject({ list: { result: { status: 'unconfirmed' } }, moves: [] }));
    stop();
});

it('turns stale after a failed read and continues with the first move not delivered', async () => {
    stored.append(1);
    const stop = watch();
    await vi.waitFor(() => expect(deliveredNumbers()).toEqual([1]));
    vi.stubGlobal('fetch', async () => new Response('unavailable', { status: 503 }));
    notify();
    await vi.waitFor(() => expect(updates.at(-1)).toMatchObject({ status: 'stale', error: expect.any(String) }));
    vi.stubGlobal('fetch', stored.fetch);
    stored.append(1);
    notify();
    await vi.waitFor(() => expect(deliveredNumbers()).toEqual([1, 2]));
    stop();
});

it('sends no request while nothing happens or another room changes, and nothing once it stopped', async () => {
    const stop = watch();
    await vi.waitFor(() => expect(updates).toHaveLength(1));
    vi.useFakeTimers();
    notify('room-2');
    await vi.advanceTimersByTimeAsync(600_000);
    vi.useRealTimers();
    expect(stored.reads).toEqual([1]);
    stop();
    stored.append(1);
    notify();
    push.reopen();
    await settle();
    expect(stored.reads).toEqual([1]);
    expect(updates).toHaveLength(1);
});

it('stops with its signal, and does not start under one that was aborted', async () => {
    const browser = Object.assign(push, { auth: { onChange: () => () => undefined } }) as object as RallarRoomMoveList.Browser;
    const moveList = new RallarRoomMoveList(browser, room, { place: 'server' });
    const controller = new AbortController();
    moveList.watch((update) => updates.push(update), { signal: controller.signal });
    await vi.waitFor(() => expect(updates).toHaveLength(1));
    controller.abort();
    stored.append(1);
    notify();
    await settle();
    expect(stored.reads).toEqual([1]);
    expect(() => moveList.watch(() => {}, { signal: controller.signal })).toThrow();
});

it('reads the list after an answer that it does not show yet, although no notice came', async () => {
    const append = { action: 'append', listId: 'list-1', expectedNumber: 1, value: 'list-1' } as const;
    const stopAppended = await changeUnnoticed(append, () => {
        stored.append(1);
        return { status: 'appended', move: stored.moves[0] };
    });
    expect(deliveredNumbers()).toEqual([1]);
    stopAppended();

    updates = [];
    const stopConflict = await changeUnnoticed({ ...append, expectedNumber: 2 }, () => {
        stored.append(1);
        return { status: 'refused', code: 'number-conflict' };
    });
    expect(deliveredNumbers()).toEqual([1, 2]);
    stopConflict();

    updates = [];
    const stopReported = await changeUnnoticed({ action: 'report', listId: 'list-1', lastNumber: 2, value: 'won' }, () => {
        stored.result = { status: 'agreed', trust: 'player-agreed', lastNumber: 2, reports: [{ seat: 1, value: 'won' }] };
        return { status: 'reported', result: stored.result };
    });
    expect(updates.at(-1)).toMatchObject({ list: { result: { status: 'agreed' } } });
    stopReported();

    updates = [];
    const stopOpened = await changeUnnoticed({ action: 'open', listId: 'list-2', rulesId: 'rules@1' }, () => {
        stored.replace('list-2');
        const list = {
            listId: 'list-2',
            rulesId: 'rules@1',
            seats: [{ seat: 1, principalId: 'ada' }],
            openedAtEpochMs: stored.openedAtEpochMs,
            lastNumber: 0,
            result: null
        };
        return { status: 'opened', list };
    });
    expect(updates.at(-1)).toMatchObject({ list: { listId: 'list-2' }, moves: [] });
    stopOpened();
});

it('reads the list after a pass that came too late, because this player’s other page passed', async () => {
    stored.append(1);
    const stop = await changeUnnoticed({ action: 'pass', listId: 'list-1', deal: 1, values: ['a'] }, () => {
        stored.append(1);
        return { status: 'refused', code: 'pass-closed' };
    });
    expect(deliveredNumbers()).toEqual([1, 2]);
    stop();
});

it('reads once for a change whose notice comes after its answer', async () => {
    const stop = await changeUnnoticed({ action: 'append', listId: 'list-1', expectedNumber: 1, value: 'list-1' }, () => {
        stored.append(1);
        setTimeout(() => notify(), 200);
        return { status: 'appended', move: stored.moves[0] };
    });
    expect(deliveredNumbers()).toEqual([1]);
    expect(stored.reads).toEqual([1, 1]);
    stop();
});

it('reads nothing for an answer once the watch stopped', async () => {
    const moveList = new ServerRoomMoveList(Object.assign(push, { auth: { onChange: () => () => undefined } }), room);
    const stop = moveList.watch((update) => updates.push(update));
    await vi.waitFor(() => expect(updates).toHaveLength(1));
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
        if (init?.method !== 'POST') {
            return stored.fetch(path);
        }
        stored.append(1);
        return Response.json({ status: 'appended', move: stored.moves[0] });
    });
    vi.useFakeTimers();
    const change = { action: 'append', listId: 'list-1', expectedNumber: 1, value: 'list-1' } as const;
    await moveList.change({ change, requestId: 'move-list-request-0001', signal: undefined });
    stop();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(stored.reads).toEqual([1]);
});

it('reads nothing after an answer that the shown list explains', async () => {
    stored.append(2);
    const append = { action: 'append', listId: 'list-1', expectedNumber: 2, value: 'list-1' } as const;
    for (
        const answer of [
            { status: 'appended', move: stored.moves[1] },
            { status: 'refused', code: 'number-conflict' },
            { status: 'refused', code: 'move-too-large' }
        ] as const
    ) {
        updates = [];
        stored.reads.length = 0;
        (await changeUnnoticed(append, () => answer))();
        expect(stored.reads).toEqual([1]);
    }
});

it('reads nothing more after its report when the opponent reports within the same second', async () => {
    const own = { seat: 1, value: 'won' };
    stored.append(1);
    const stop = await changeUnnoticed({ action: 'report', listId: 'list-1', lastNumber: 1, value: 'won' }, () => {
        stored.result = { status: 'unconfirmed', trust: 'player-reported', lastNumber: 1, reports: [own] };
        const outcome = { status: 'reported', result: stored.result } as const;
        setTimeout(() => {
            stored.result = { status: 'agreed', trust: 'player-agreed', lastNumber: 1, reports: [own, { seat: 2, value: 'won' }] };
            notify();
        }, 200);
        return outcome;
    });
    expect(updates.at(-1)).toMatchObject({ list: { result: { status: 'agreed' } } });
    expect(stored.reads).toEqual([1, 2]);
    stop();
});

it.each<readonly [string, RoomMoveListChange, RoomMoveListChange.Refusal, () => void]>([
    ['another version of the game opened the list', { action: 'open', listId: 'list-2', rulesId: 'rules@2' }, 'rules-differ', () => stored.replace('list-2')],
    ['another page of the player reported', { action: 'report', listId: 'list-1', lastNumber: 0, value: 'lost' }, 'already-reported', () => {
        stored.result = { status: 'unconfirmed', trust: 'player-reported', lastNumber: 0, reports: [{ seat: 1, value: 'won' }] };
    }],
    ['the result is final', { action: 'append', listId: 'list-1', expectedNumber: 1, value: 'list-1' }, 'result-final', () => {
        stored.result = { status: 'agreed', trust: 'player-agreed', lastNumber: 0, reports: [{ seat: 1, value: 'won' }] };
    }],
    [
        'another list replaced it',
        { action: 'append', listId: 'list-1', expectedNumber: 1, value: 'list-1' },
        'list-unavailable',
        () => stored.replace('list-2')
    ],
    ['another list is in use', { action: 'open', listId: 'list-3', rulesId: 'rules@1' }, 'list-in-use', () => {
        stored.exists = true;
    }]
])('reads the list once after a refusal that tells that %s, although no notice came', async (_name, change, code, happen) => {
    // Another list is no news to a page that knows one.
    stored.exists = code !== 'list-in-use';
    const stop = await changeUnnoticed(change, () => {
        happen();
        return { status: 'refused', code };
    });
    const { listId, result } = stored;
    expect(updates.at(-1)).toMatchObject({ list: { listId, result } });
    stop();

    stored.reads.length = 0;
    updates = [];
    (await changeUnnoticed(change, () => ({ status: 'refused', code })))();
    expect(stored.reads).toEqual([1]);
});
