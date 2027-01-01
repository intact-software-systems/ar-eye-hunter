import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { RoomMoveListPlace } from '@shared-web/browser/rooms/move-list/room-move-list-place.ts';
import { ServerRoomMoveList } from '@shared-web/browser/rooms/move-list/server-room-move-list.ts';
import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics, type AuthSession } from '@shared/api/api-config.ts';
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

function watch(signal?: AbortSignal): () => void {
    const browser = Object.assign(push, { auth: { onChange: () => () => undefined } });
    return new ServerRoomMoveList(browser, room).watch((update) => updates.push(update), signal);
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

it('sends no request while nothing happens or another room changes, and stops with its signal', async () => {
    const controller = new AbortController();
    watch(controller.signal);
    await vi.waitFor(() => expect(updates).toHaveLength(1));
    vi.useFakeTimers();
    notify('room-2');
    await vi.advanceTimersByTimeAsync(600_000);
    vi.useRealTimers();
    expect(stored.reads).toEqual([1]);
    controller.abort();
    stored.append(1);
    notify();
    push.reopen();
    await settle();
    expect(stored.reads).toEqual([1]);
    expect(updates).toHaveLength(1);
});
