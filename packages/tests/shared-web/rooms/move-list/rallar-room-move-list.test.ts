import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { RallarRoomMoveList } from '@shared-web/browser/rooms/move-list/rallar-room-move-list.ts';
import type { RoomMoveListPlace } from '@shared-web/browser/rooms/move-list/room-move-list-place.ts';
import { ServerRoomMoveList } from '@shared-web/browser/rooms/move-list/server-room-move-list.ts';
import type { AuthSession } from '@shared/api/api-config.ts';

import { ViewPushBrowser } from '../../api/view-push-browser.ts';

const room = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const moveListPath = '/api/state/apps/app-1/workspaces/workspace-1/groups/room-1/move-list';
const requestId = 'move-list-request-0001';
const list = { listId: 'list-1', rulesId: 'rules@1', seats: [{ seat: 1, principalId: 'principal-1' }], openedAtEpochMs: 1, lastNumber: 1, result: null };
const move = { number: 1, seat: 1, acceptedAtEpochMs: 2, value: { step: 1 } };
const result = { status: 'agreed', trust: 'player-agreed', lastNumber: 1, reports: [{ seat: 1, value: 'won' }] };

const ada: AuthSession = { clientId: 'ada', username: 'ada', sessionId: 'session', accessToken: 'token', expiresAtEpochMs: 9_999_999_999_999 };
let session: AuthSession | undefined;

beforeEach(() => {
    session = ada;
    configureApiClient({ apiBaseUrl: '' });
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

function createMoveList(): RallarRoomMoveList {
    const { messages, rooms, ws } = new ViewPushBrowser(() => session);
    const unused = () => {
        throw new Error('A list on the server needs no host.');
    };
    return new RallarRoomMoveList(
        {
            session: () => session,
            auth: { onChange: () => () => undefined },
            compareDeadline: unused,
            deadlineAfter: unused,
            messages: { ...messages, room: unused },
            rtc: { readyPeerIds: unused },
            ws: { ...ws, status: unused },
            rooms: { ...rooms, session: unused, readDirector: unused, watchDirector: unused, changeDirector: unused }
        },
        room,
        { place: 'server' }
    );
}

it('sends each change under its request id with the captured credential and returns the outcome', async () => {
    const bodies: object[] = [];
    const answers = [{ status: 'opened', list }, { status: 'appended', move }, { status: 'reported', result }];
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
        expect(path).toBe(`${moveListPath}/requests/${requestId}`);
        expect(init.method).toBe('POST');
        expect(new Headers(init.headers).get('authorization')).toBe('Bearer token');
        bodies.push(JSON.parse(String(init.body)));
        return Response.json(answers[bodies.length - 1]);
    });
    const moveList = createMoveList();
    await expect(moveList.open({ listId: 'list-1', rulesId: 'rules@1', requestId })).resolves.toEqual(answers[0]);
    await expect(moveList.append({ listId: 'list-1', expectedNumber: 1, value: { step: 1 }, requestId })).resolves.toEqual(answers[1]);
    await expect(moveList.report({ listId: 'list-1', lastNumber: 1, value: 'won', requestId })).resolves.toEqual(answers[2]);
    expect(bodies).toEqual([
        { action: 'open', listId: 'list-1', rulesId: 'rules@1' },
        { action: 'append', listId: 'list-1', expectedNumber: 1, value: { step: 1 } },
        { action: 'report', listId: 'list-1', lastNumber: 1, value: 'won' }
    ]);
});

it('says how many players an opening needs only when it was told', async () => {
    const bodies: object[] = [];
    vi.stubGlobal('fetch', async (_path: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return Response.json({ status: 'refused', code: 'players-missing' });
    });
    await createMoveList().open({ listId: 'list-1', rulesId: 'rules@1', playerCount: 2, requestId });
    expect(bodies).toEqual([{ action: 'open', listId: 'list-1', rulesId: 'rules@1', playerCount: 2 }]);
});

it('names the seats to tell only when there are any', async () => {
    const bodies: object[] = [];
    vi.stubGlobal('fetch', async (_path: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return Response.json({ status: 'appended', move });
    });
    const append = { listId: 'list-1', expectedNumber: 1, value: 0, requestId };
    const moveList = createMoveList();
    await moveList.append({ ...append, alertSeats: [2] });
    await moveList.append({ ...append, alertSeats: [] });
    const proof = { deal: 1, holds: ['a'], lacks: [] };
    await moveList.append({ ...append, proof, alertSeats: [2] });
    const change = { action: 'append', listId: 'list-1', expectedNumber: 1, value: 0 };
    expect(bodies).toEqual([{ ...change, alertSeats: [2] }, change, { ...change, proof, alertSeats: [2] }]);
});

it('returns a refusal as a value and rejects the answer to another change', async () => {
    const append = { listId: 'list-1', expectedNumber: 1, value: 0, requestId };
    const moveList = createMoveList();
    vi.stubGlobal('fetch', async () => Response.json({ status: 'refused', code: 'number-conflict' }));
    await expect(moveList.append(append)).resolves.toEqual({ status: 'refused', code: 'number-conflict' });
    vi.stubGlobal('fetch', async () => Response.json({ status: 'opened', list }));
    await expect(moveList.append(append)).rejects.toThrow(/another change/);
});

it('refuses a value that is not JSON before any request', async () => {
    const paths: string[] = [];
    vi.stubGlobal('fetch', async (path: string) => {
        paths.push(path);
        return Response.json({ status: 'appended', move });
    });
    const moveList = createMoveList();
    await expect(moveList.append({ listId: 'list-1', expectedNumber: 1, value: { x: Infinity }, requestId })).rejects.toThrow();
    expect(paths).toEqual([]);
});

it('reads one page from the asked move and rejects a page that starts elsewhere', async () => {
    const paths: string[] = [];
    vi.stubGlobal('fetch', async (path: string) => {
        paths.push(path);
        return Response.json({ list, moves: [move] });
    });
    const moveList = createMoveList();
    await expect(moveList.read()).resolves.toEqual({ list, moves: [move] });
    await expect(moveList.read({ fromNumber: 2 })).rejects.toThrow(/another number/);
    expect(paths).toEqual([`${moveListPath}?from=1`, `${moveListPath}?from=2`]);
});

it('has no host that could hand the list over', async () => {
    await expect(createMoveList().handOver({ principalId: null })).resolves.toEqual({ status: 'refused', code: 'not-host' });
});

it('needs a session, and drops the answer to a session that was replaced meanwhile', async () => {
    const append = { listId: 'list-1', expectedNumber: 1, value: 0, requestId };
    const moveList = createMoveList();
    vi.stubGlobal('fetch', async () => {
        session = { ...ada, clientId: 'ben', sessionId: 'other-session' };
        return Response.json({ status: 'appended', move });
    });
    await expect(moveList.append(append)).rejects.toThrow(/obsolete session/);
    session = undefined;
    await expect(moveList.append(append)).rejects.toThrow(/auth session/);
});

it('stops when the listener aborts during its first delivery', () => {
    const watchers = new Set<(update: RoomMoveListPlace.Update) => void>();
    vi.spyOn(ServerRoomMoveList.prototype, 'watch').mockImplementation((listener) => {
        watchers.add(listener);
        listener({ status: 'current', place: 'server', list: null, moves: [] });
        return () => watchers.delete(listener);
    });
    const lifetime = new AbortController();
    createMoveList().watch(() => lifetime.abort(), { signal: lifetime.signal });
    expect(watchers.size).toBe(0);
});

it('sends a deal, a pass and a proof, and reads this seat’s own share', async () => {
    const share = { deal: 1, values: ['a'], passed: null };
    const requests: object[] = [];
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
        requests.push(init?.body === undefined ? { path } : JSON.parse(String(init.body)));
        return Response.json(init?.body === undefined ? share : { status: 'appended', move });
    });
    const moveList = createMoveList();
    const proof = { deal: 1, holds: ['a'], lacks: ['b'] };
    await moveList.deal({ listId: 'list-1', expectedNumber: 1, values: ['a', 'b'], pass: { count: 1, offset: 1 }, requestId });
    await moveList.pass({ listId: 'list-1', deal: 1, values: ['a'], requestId });
    await moveList.append({ listId: 'list-1', expectedNumber: 3, value: 'x', proof, requestId });
    await expect(moveList.readShare(1)).resolves.toEqual(share);
    expect(requests).toEqual([
        { action: 'deal', listId: 'list-1', expectedNumber: 1, values: ['a', 'b'], pass: { count: 1, offset: 1 } },
        { action: 'pass', listId: 'list-1', deal: 1, values: ['a'] },
        { action: 'append', listId: 'list-1', expectedNumber: 3, value: 'x', proof },
        { path: `${moveListPath}/shares/1` }
    ]);
    await expect(moveList.readShare(2)).rejects.toThrow(/another deal/);
});
