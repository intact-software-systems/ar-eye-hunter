// @vitest-environment happy-dom
import {
    arenaMembershipSnapshot,
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    emitAuthState,
    emitSocketLifecycle,
    mockRallar,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { RallarRoomState } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import { toRallarRoomState } from '@shared-web/browser/rooms/room-group-state-translation.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { ArenaRoomEntry } from '../../../apps/ar-eye-hunter-v1/src/arena-ui/arena-room-entry.tsx';
import { ARENA_ROOM_SCOPE, arenaRoomEntry } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/arena-room-entry.ts';
import { toExpiredRoomState } from '../shared-web/rooms/to-expired-room-state.ts';

const REPLACED = { kind: 'disconnected', reason: 'connection-replaced' } as const;
const SUSPENDED = {
    kind: 'disconnected',
    reason: 'server-clock-ended: Browser page suspension invalidated its server clock.'
} as const;
/** Longer than the 15 minutes a page keeps trying, by one wait between attempts. */
const LONGER_THAN_ANY_RETURN_MS = 15 * 60_000 + 8_000;
const LEAVE_LIMIT_MS = 20_000;
const STILL_TRYING = 'No connection to the room right now. Still trying to connect you…';
const NO_ANSWER = 'Could not enter the room. Check your connection and retry.';

describe('an arena tab the platform disconnected', () => {
    const arena = new ArenaRuntimeTestHarness();
    let visibility: DocumentVisibilityState;
    /** The arenas the server was asked to take the player out of. */
    let leaves: (string | undefined)[];
    beforeEach(() => {
        arena.reset();
        visibility = 'visible';
        leaves = [];
        answerLeaves();
        vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    });
    afterEach(() => arena.dispose());

    /** Answers the leaves in this order, and each later one at once. */
    function answerLeaves(...answers: readonly (() => Promise<void>)[]): void {
        const remaining = [...answers];
        mockRallar.rooms.leave.mockImplementation(async ({ roomId }) => {
            leaves.push(roomId);
            await remaining.shift()?.();
        });
    }

    /** The page inside the arena its tab saved; answers the arenas it enters, that one first. */
    async function renderInArena(): Promise<readonly string[]> {
        const entered: string[] = [];
        mockRallar.rooms.join.mockImplementation(async (room: GroupRef) => {
            entered.push(room.groupId);
        });
        arenaRoomEntry.start();
        chooseArena('arena-1');
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        expect(arena.current?.roomId).toBe('arena-1');
        return entered;
    }

    function chooseArena(groupId: string): void {
        arenaRoomEntry.enter({
            intent: 'join',
            roomRef: { ...arenaRoomRef, workspaceId: 'default', groupId },
            joinCode: null,
            participation: 'preserve'
        });
    }

    const roomListeners = new Set<(state: ReturnType<typeof mockRallar.rooms.state>) => void>();

    /** Lets a test tell the page which arena the platform has it in; room entry must start after this. */
    function observeRooms(): (currentGroupId: string) => Promise<void> {
        roomListeners.clear();
        mockRallar.rooms.onChange.mockImplementation((listener) => {
            roomListeners.add(listener);
            return () => roomListeners.delete(listener);
        });
        return async (currentGroupId) => await act(async () => nameRoom(currentGroupId));
    }

    function nameRoom(currentGroupId: string): void {
        const currentRoomRef = { ...arenaRoomRef, workspaceId: 'default', groupId: currentGroupId };
        roomListeners.forEach((listener) => listener({ ...mockRallar.rooms.state(), currentRoomRef }));
    }

    function toNotInArenaNotices(): readonly string[] {
        return (arena.current?.presenceNotices ?? [])
            .filter((notice) => notice.message.startsWith('You are not in an arena.'))
            .map((notice) => notice.id);
    }

    async function setVisibility(next: DocumentVisibilityState): Promise<void> {
        visibility = next;
        await act(async () => {
            document.dispatchEvent(new Event('visibilitychange'));
        });
    }

    async function hidePage(): Promise<void> {
        await setVisibility('hidden');
        await emitSocketLifecycle(SUSPENDED);
    }

    it('keeps the arena on screen while hidden and enters it again when shown', async () => {
        const entered = await renderInArena();

        await hidePage();
        expect(arena.current?.connectionState).toBe('rejoining');
        expect(arena.current?.linkState.label).toBe('Rejoining arena...');
        expect(arena.current?.roomId).toBe('arena-1');
        expect(arena.current?.networkEnabled).toBe(false);
        expect(entered).toEqual(['arena-1']);

        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');
        expect(arena.current?.roomId).toBe('arena-1');
        expect(entered).toEqual(['arena-1', 'arena-1']);
    });

    it('enters its arena again when its cached room had expired before the connection ended', async () => {
        observeRooms();
        arenaRoomEntry.stop();
        const entered = await renderInArena();
        const expired = toExpiredRoomState(mockRallar.rooms.state());
        await act(async () => mockRallar.rooms.onChange.mock.calls.forEach(([listener]) => listener(expired)));
        await hidePage();
        // The next connection has not read the room yet.
        mockRallar.start.mockResolvedValue({ ...await mockRallar.start(), roomState: expired });

        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(entered).toEqual(['arena-1', 'arena-1']);
        expect(arena.current?.roomId).toBe('arena-1');
    });

    it('rejoins once shown when the page was hidden again during an attempt', async () => {
        await renderInArena();
        await hidePage();
        const interrupted = Promise.withResolvers<never>();
        mockRallar.start.mockReturnValueOnce(interrupted.promise);
        await setVisibility('visible');

        await hidePage();
        await act(async () => interrupted.reject(new Error('Cannot calibrate a hidden browser connection.')));
        expect(arena.current?.connectionState).toBe('rejoining');

        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');
        expect(arena.current?.roomId).toBe('arena-1');
    });

    it('says that the session has ended when it expired while the page was hidden', async () => {
        await renderInArena();
        await hidePage();
        const connect = Promise.withResolvers<never>();
        mockRallar.start.mockReturnValueOnce(connect.promise);
        await setVisibility('visible');
        await waitForState(() => mockRallar.start.mock.calls.length > 1);

        // The connect finds the session refused, ends it, and rejects once that is told.
        mockRallar.session.mockReturnValue(undefined);
        await emitAuthState({ authenticated: false, reason: 'unauthorized' });
        await act(async () => connect.reject(new ApiHttpError('POST', '/api/state/clients', 401, 'Unauthorized')));

        expect(arena.current?.connectionState).toBe('signed-out');
        expect(arena.current?.error).toBe('Your session has ended. Sign in to continue.');
    });

    it('leaves an arena that ended while the page was hidden and says so', async () => {
        await renderInArena();
        await hidePage();
        mockRallar.rooms.join.mockRejectedValueOnce(new ApiHttpError('PUT', '/groups/arena-1', 404, 'Group not found'));
        mockRallar.rooms.state.mockReturnValue({ rooms: [], currentRoomId: undefined });
        mockRallar.start.mockResolvedValueOnce({ ...await mockRallar.start(), roomState: { rooms: [], currentRoomId: undefined } });

        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(arena.current?.roomId).toBeUndefined();
        expect(arena.current?.presenceNotices.map((notice) => notice.message)).toEqual([
            expect.stringContaining('You are not in an arena.')
        ]);
    });

    it('asks its player once it stops trying, and lets them try again', async () => {
        await renderInArena();
        await hidePage();
        vi.useFakeTimers();
        const connects = mockRallar.start.getMockImplementation();
        mockRallar.start.mockRejectedValue(new Error('Server unreachable'));
        await setVisibility('visible');
        await act(async () => vi.advanceTimersByTimeAsync(LONGER_THAN_ANY_RETURN_MS));
        expect(arena.current?.connectionState).toBe('rejoin-failed');
        expect(arena.current?.error).toBe('Server unreachable');
        expect(arena.current?.roomId).toBeUndefined();

        vi.useRealTimers();
        mockRallar.start.mockImplementation(connects!);
        await act(async () => arena.current?.reconnect());
        await waitForState(() => arena.current?.connectionState === 'connected');
        expect(arena.current?.roomId).toBe('arena-1');
        expect(arena.current?.error).toBeUndefined();
    });

    it('leaves the arena to the tab that took the connection until its player reconnects', async () => {
        const entered = await renderInArena();

        await emitSocketLifecycle(REPLACED);
        expect(arena.current?.connectionState).toBe('replaced');
        expect(arena.current?.roomId).toBeUndefined();
        expect(arena.current?.arenaSnapshot).toBeUndefined();
        expect(arena.current?.networkEnabled).toBe(false);
        await setVisibility('hidden');
        await setVisibility('visible');
        expect(arena.current?.connectionState).toBe('replaced');
        expect(entered).toEqual(['arena-1']);

        await act(async () => arena.current?.reconnect());
        await waitForState(() => arena.current?.connectionState === 'connected');
        expect(arena.current?.roomId).toBe('arena-1');
        expect(entered).toEqual(['arena-1', 'arena-1']);
    });

    it.each([
        { moment: 'its first connect', hiddenFirst: false },
        { moment: 'a rejoin', hiddenFirst: true }
    ])('stops at a takeover during $moment', async ({ hiddenFirst }) => {
        const starting = Promise.withResolvers<never>();
        if (hiddenFirst) {
            await renderInArena();
            await hidePage();
        }
        mockRallar.start.mockReturnValueOnce(starting.promise);
        await (hiddenFirst ? setVisibility('visible') : arena.render());

        await emitSocketLifecycle(REPLACED);
        await act(async () => starting.reject(new Error('Rallar connection was replaced by another page of the session.')));
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 600));
        });

        expect(arena.current?.connectionState).toBe('replaced');
        expect(arena.current?.error).toBeUndefined();
    });

    it('says so when the arena ended before its player reconnected', async () => {
        await renderInArena();
        await emitSocketLifecycle(REPLACED);
        mockRallar.rooms.join.mockRejectedValueOnce(new ApiHttpError('PUT', '/groups/arena-1', 404, 'Group not found'));
        mockRallar.rooms.state.mockReturnValue({ rooms: [], currentRoomId: undefined });
        const started = await mockRallar.start();
        mockRallar.start.mockResolvedValueOnce({ ...started, roomState: { rooms: [], currentRoomId: undefined } });

        await act(async () => arena.current?.reconnect());
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(arena.current?.roomId).toBeUndefined();
        expect(arena.current?.presenceNotices.map((notice) => notice.message)).toContainEqual(
            expect.stringContaining('You are not in an arena.')
        );
    });

    it('connects once shown when the page was hidden during its first connect', async () => {
        const first = Promise.withResolvers<never>();
        mockRallar.start.mockReturnValueOnce(first.promise);
        await arena.render();
        await setVisibility('hidden');
        await act(async () => first.reject(new Error('Cannot calibrate a hidden browser connection.')));
        expect(arena.current?.connectionState).toBe('rejoining');
        expect(arena.current?.error).toBeUndefined();

        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');
    });

    it.each([
        ['did not answer', new TypeError('Failed to fetch')],
        ['could not use its database', new Error('Not connected.', { cause: new ApiHttpError('GET', '/time', 503, 'Down') })]
    ])('connects, without a press, when its first connect failed because the server %s', async (_, failure) => {
        const connects = mockRallar.start.getMockImplementation();
        mockRallar.start.mockRejectedValue(failure);
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'rejoining');
        expect(arena.current?.error).toBeUndefined();

        mockRallar.start.mockImplementation(connects!);
        await waitForState(() => arena.current?.connectionState === 'connected');
    });

    it.each([401, 403, 404, 409])('says at once that the server refused its first connect with %d', async (status) => {
        mockRallar.start.mockRejectedValueOnce(new ApiHttpError('POST', '/ws/ticket', status, 'Refused'));
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'error');
        expect(arena.current?.error).toContain('Refused');
    });

    it('drops an attempt that ended too late, so the next one starts the match', async () => {
        await renderInArena();
        await hidePage();
        // The recent-rooms store waits on setImmediate, so only the attempts' timers are held.
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const connects = mockRallar.start.getMockImplementation()!;
        const slow = Promise.withResolvers<void>();
        mockRallar.start.mockImplementationOnce(async () => {
            await slow.promise;
            return await connects();
        });
        await setVisibility('visible');
        await act(async () => vi.advanceTimersByTimeAsync(30_000));
        await act(async () => slow.resolve());
        expect(arena.current?.connectionState).toBe('rejoining');

        await act(async () => vi.advanceTimersByTimeAsync(500));
        expect(arena.current?.connectionState).toBe('connected');
        expect(arena.current?.roomId).toBe('arena-1');
    });

    it('returns to the arena it was in, not to one that refused the player', async () => {
        const entered = await renderInArena();
        mockRallar.rooms.join.mockRejectedValueOnce(new ApiHttpError('PUT', '/groups/typo', 404, 'Group not found'));
        await act(async () => {
            chooseArena('typo');
            await arenaRoomEntry.resume();
        });
        await hidePage();
        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(entered).toEqual(['arena-1', 'arena-1']);
        expect(arena.current?.presenceNotices.map((notice) => notice.message)).not.toContainEqual(
            expect.stringContaining('You are not in an arena.')
        );
    });

    it('keeps a new account out of the arena of the one before it', async () => {
        const entered = await renderInArena();
        await emitSocketLifecycle(REPLACED);
        await emitAuthState({ authenticated: false, reason: 'logout' });
        const other = { ...session, clientId: 'other-client', sessionId: 'other-session' };
        mockRallar.session.mockReturnValue(other);
        mockRallar.auth.restore.mockReturnValue(other);
        mockRallar.start.mockResolvedValue({ ...await mockRallar.start(), session: other });
        await emitAuthState({ authenticated: true, reason: 'login', session: other });
        await act(async () => arena.current?.login('player', 'secret'));
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(entered).toEqual(['arena-1']);
    });

    it.each(['replaced', 'suspended'])('enters the arena chosen while the page was %s', async (ending) => {
        const entered = await renderInArena();
        if (ending === 'replaced') {
            await emitSocketLifecycle(REPLACED);
        }
        else {
            await hidePage();
        }
        await act(async () => chooseArena('arena-2'));
        await (ending === 'replaced' ? act(async () => arena.current?.reconnect()) : setVisibility('visible'));
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(entered).toEqual(['arena-1', 'arena-2']);
    });

    it('keeps an open session preview', async () => {
        const entered = await renderInArena();
        await act(async () => {
            arenaRoomEntry.enter({
                intent: 'preview-session',
                roomRef: { ...arenaRoomRef, workspaceId: 'default', groupId: 'preview' },
                joinCode: null,
                participation: 'preserve'
            });
            await arenaRoomEntry.resume();
        });
        await hidePage();
        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(arenaRoomEntry.getState().destination?.roomRef.groupId).toBe('preview');
        expect(entered).toEqual(['arena-1']);
    });

    it('rejoins once shown when the page was hidden during a reconnect', async () => {
        await renderInArena();
        await emitSocketLifecycle(REPLACED);
        const interrupted = Promise.withResolvers<never>();
        mockRallar.start.mockReturnValueOnce(interrupted.promise);
        await act(async () => {
            void arena.current?.reconnect();
        });
        await setVisibility('hidden');
        await act(async () => interrupted.reject(new Error('Cannot calibrate a hidden browser connection.')));
        expect(arena.current?.connectionState).toBe('rejoining');

        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');
        expect(arena.current?.roomId).toBe('arena-1');
    });

    it('lets its player leave at once while the platform still reconnects the socket', async () => {
        observeRooms();
        arenaRoomEntry.stop();
        await renderInArena();
        const connects = mockRallar.start.getMockImplementation();
        mockRallar.start.mockRejectedValue(new Error('Server unreachable'));
        mockRallar.ws.status.mockReturnValue({ ...mockRallar.ws.status(), isOpen: false, reconnecting: true });
        expect(arena.current?.connectionState).toBe('connected');

        await act(async () => arena.current?.leaveRoom());
        expect(arena.current).toMatchObject({ connectionState: 'rejoining', roomId: undefined });
        expect(leaves).toEqual([]);

        const rooms = mockRallar.rooms.state();
        answerLeaves(async () => {
            mockRallar.rooms.state.mockReturnValue({ ...rooms, currentRoomId: undefined });
        });
        mockRallar.start.mockImplementation(async (...options) => {
            // The platform returns its player to the arena and tells of it before the page can tell of the leave.
            nameRoom('arena-1');
            return await connects!(...options);
        });
        await waitForState(() => arena.current?.connectionState === 'connected');
        expect(leaves).toEqual(['arena-1']);
        expect(arena.current?.roomId).toBeUndefined();
    });

    it('lets its player leave the arena while no server answers, and tells the server once it does', async () => {
        const entered = await renderInArena();
        const connects = mockRallar.start.getMockImplementation();
        mockRallar.start.mockRejectedValue(new Error('Server unreachable'));
        await emitSocketLifecycle(SUSPENDED);
        expect(arena.current).toMatchObject({ connectionState: 'rejoining', roomId: 'arena-1' });

        await act(async () => arena.current?.leaveRoom());
        expect(arena.current).toMatchObject({ roomId: undefined, arenaSnapshot: undefined, leaving: false });
        expect(leaves).toEqual([]);

        const entries = entered.length;
        // The platform still names the arena its player was in.
        const rooms = mockRallar.rooms.state();
        mockRallar.rooms.state.mockReturnValue({ ...rooms, currentRoomId: 'arena-1' });
        answerLeaves(async () => {
            mockRallar.rooms.state.mockReturnValue({ ...rooms, currentRoomId: undefined });
        });
        mockRallar.start.mockImplementation(connects!);
        await waitForState(() => arena.current?.connectionState === 'connected');
        await waitForState(() => leaves.length === 1);
        expect(leaves).toEqual(['arena-1']);
        expect(arena.current?.roomId).toBeUndefined();
        expect(entered).toHaveLength(entries);
    });

    it('keeps its player in the arena, with the reason, when the server does not confirm such a leave', async () => {
        await renderInArena();
        const connects = mockRallar.start.getMockImplementation();
        mockRallar.start.mockRejectedValue(new Error('Server unreachable'));
        await emitSocketLifecycle(SUSPENDED);
        await act(async () => arena.current?.leaveRoom());
        mockRallar.rooms.state.mockReturnValue({ ...mockRallar.rooms.state(), currentRoomId: 'arena-1' });
        answerLeaves(async () => {
            throw new Error('Unavailable');
        });
        mockRallar.start.mockImplementation(connects!);
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(arena.current).toMatchObject({
            roomId: 'arena-1',
            error: 'The server did not confirm that you left the arena. Try again.'
        });
    });

    /** Answers the arenas that the page enters after the leave. */
    async function leaveWhileNoServerAnswers(): Promise<() => readonly string[]> {
        const entered = await renderInArena();
        const connects = mockRallar.start.getMockImplementation();
        mockRallar.start.mockRejectedValue(new Error('Server unreachable'));
        await emitSocketLifecycle(SUSPENDED);
        await act(async () => arena.current?.leaveRoom());
        const enteredBefore = entered.length;
        mockRallar.start.mockImplementation(connects!);
        return () => entered.slice(enteredBefore);
    }

    it('tells the server again when it was too busy for such a leave, and stays out of the arena', async () => {
        // The shortest wait before the next attempt; the longest is as long as this test waits.
        vi.spyOn(Math, 'random').mockReturnValue(0.999);
        const enteredSince = await leaveWhileNoServerAnswers();
        answerLeaves(async () => {
            throw new ApiHttpError('PUT', '/members/hunter', 503, 'Unavailable');
        });
        await waitForState(() => leaves.length === 1);
        expect(arena.current).toMatchObject({ connectionState: 'rejoining', roomId: undefined });
        await waitForState(() => leaves.length === 2);
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(arena.current?.error).toBeUndefined();
        expect(enteredSince()).toEqual([]);
    });

    it('lets its player leave while the page is entering the arena again', async () => {
        await renderInArena();
        let entering = false;
        mockRallar.rooms.join.mockImplementationOnce(() => {
            entering = true;
            return new Promise(() => {});
        });
        await emitSocketLifecycle(SUSPENDED);
        await waitForState(() => entering);

        await act(async () => arena.current?.leaveRoom());
        await waitForState(() => arena.current?.connectionState === 'connected');
        expect(leaves).toEqual(['arena-1']);
    });

    it('takes its player out when the connection is lost during the leave, and tells the server later', async () => {
        await renderInArena();
        const connects = mockRallar.start.getMockImplementation();
        answerLeaves(async () => {
            mockRallar.start.mockRejectedValue(new Error('Server unreachable'));
            mockRallar.ws.status.mockReturnValue({ ...mockRallar.ws.status(), isOpen: false, reconnecting: true });
            throw new TypeError('Failed to fetch');
        });
        await act(async () => arena.current?.leaveRoom());

        expect(arena.current).toMatchObject({ connectionState: 'rejoining', roomId: undefined, leaving: false });
        mockRallar.start.mockImplementation(connects!);
        await waitForState(() => leaves.length === 2);
    });

    it('stays out when the connection is lost again before the server took such a leave', async () => {
        observeRooms();
        arenaRoomEntry.stop();
        const enteredSince = await leaveWhileNoServerAnswers();
        const connects = mockRallar.start.getMockImplementation()!;
        const rooms = mockRallar.rooms.state();
        mockRallar.start.mockImplementation(async (...options) => {
            nameRoom('arena-1');
            return await connects(...options);
        });
        answerLeaves(async () => {
            throw new ApiHttpError('PUT', '/members/hunter', 503, 'Unavailable');
        }, async () => {
            mockRallar.rooms.state.mockReturnValue({ ...rooms, currentRoomId: undefined });
        });
        await waitForState(() => leaves.length === 1);
        await emitSocketLifecycle(SUSPENDED);
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(leaves).toEqual(['arena-1', 'arena-1']);
        expect(enteredSince()).toEqual([]);
        expect(arena.current?.roomId).toBeUndefined();
    });

    it.each([
        { control: 'a refresh', room: 'current', press: () => arena.current?.refreshRooms() },
        { control: 'a refresh', room: 'expired', press: () => arena.current?.refreshRooms() },
        { control: 'an entry into another arena that failed', room: 'current', press: () => arena.current?.joinRoom('arena-2') },
        { control: 'an entry into another arena that failed', room: 'expired', press: () => arena.current?.joinRoom('arena-2') }
    ])('does not show the arena again, $room, after $control before the server took such a leave', async ({ room, press }) => {
        await leaveWhileNoServerAnswers();
        mockRallar.rooms.refresh.mockResolvedValue(createRoomStateIn('arena-1', room));
        mockRallar.rooms.enter.mockRejectedValue(new TypeError('Failed to fetch'));
        await act(async () => press());

        expect(mockRallar.rooms.refresh).toHaveBeenCalled();
        expect(leaves).toEqual([]);
        expect(arena.current?.roomId).toBeUndefined();
    });

    it.each(['current', 'expired'])('shows another arena, %s, its player entered before the server took such a leave', async (room) => {
        await leaveWhileNoServerAnswers();
        mockRallar.rooms.refresh.mockResolvedValue(createRoomStateIn('arena-2', room));
        await act(async () => arena.current?.refreshRooms());

        expect(leaves).toEqual([]);
        expect(arena.current?.roomId).toBe('arena-2');
        expect(arena.current?.rooms.map(({ roomId }) => roomId)).toEqual(['arena-2']);
    });

    it('keeps the arena its player chose again from the list after such a leave', async () => {
        await leaveWhileNoServerAnswers();
        mockRallar.rooms.enter.mockResolvedValueOnce({ roomId: 'arena-1' });
        await act(async () => arena.current?.joinRoom('arena-1'));
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(leaves).toEqual([]);
    });

    it('enters the arena its player chose to watch before the server took such a leave', async () => {
        const enteredSince = await leaveWhileNoServerAnswers();
        const enters = mockRallar.rooms.join.getMockImplementation()!;
        mockRallar.rooms.join.mockRejectedValue(new TypeError('Failed to fetch'));
        await act(async () => arena.current?.watchRoom('arena-2'));
        mockRallar.rooms.join.mockImplementation(enters);
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(leaves).toEqual(['arena-1']);
        expect(enteredSince()).toEqual(['arena-2']);
    });

    it('keeps the arena that Quick Join brought its player back into after such a leave', async () => {
        await leaveWhileNoServerAnswers();
        mockRallar.rooms.quickJoin.mockResolvedValue({ status: 'joined', snapshot: arenaMembershipSnapshot() });
        await act(async () => arena.current?.quickJoinArenaRoom());
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(leaves).toEqual([]);
    });

    it.each([
        { control: 'the list', choose: () => arena.current?.joinRoom('arena-1') },
        { control: 'Quick Join', choose: () => arena.current?.quickJoinArenaRoom() }
    ])('enters the arena chosen by $control only after such a leave has ended', async ({ choose }) => {
        await leaveWhileNoServerAnswers();
        const leaving = Promise.withResolvers<void>();
        answerLeaves(() => leaving.promise);
        await waitForState(() => leaves.length === 1);
        let isLeft = false;
        const enteredAfterLeave: boolean[] = [];
        mockRallar.rooms.enter.mockImplementationOnce(async () => {
            enteredAfterLeave.push(isLeft);
            return { roomId: 'arena-1' };
        });
        mockRallar.rooms.quickJoin.mockImplementation(async () => {
            enteredAfterLeave.push(isLeft);
            return { status: 'joined', snapshot: arenaMembershipSnapshot() };
        });
        await act(async () => {
            const chosen = choose();
            await new Promise((resolve) => setTimeout(resolve, 0));
            isLeft = true;
            leaving.resolve();
            await chosen;
        });
        expect(enteredAfterLeave).toEqual([true]);
    });

    it('tells the server of such a leave when its player only looks at a session of the arena', async () => {
        await leaveWhileNoServerAnswers();
        arenaRoomEntry.enter({
            intent: 'preview-session',
            roomRef: { ...arenaRoomRef, workspaceId: 'default', groupId: 'arena-1' },
            joinCode: null,
            participation: 'preserve'
        });
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(leaves).toEqual(['arena-1']);
    });

    it.each([
        { control: 'the list', choose: () => arena.current?.joinRoom('arena-2') },
        { control: 'Quick Join', choose: () => arena.current?.quickJoinArenaRoom() }
    ])('enters no arena chosen by $control for the account that signs in before such a leave ends', async ({ choose }) => {
        await leaveWhileNoServerAnswers();
        const leaving = Promise.withResolvers<void>();
        answerLeaves(() => leaving.promise);
        await waitForState(() => leaves.length === 1);
        const enteredAs: (string | undefined)[] = [];
        mockRallar.rooms.enter.mockImplementationOnce(async () => {
            enteredAs.push(mockRallar.session()?.clientId);
            return { roomId: 'arena-2' };
        });
        mockRallar.rooms.quickJoin.mockImplementation(async () => {
            enteredAs.push(mockRallar.session()?.clientId);
            return { status: 'unavailable' };
        });
        let chosen: ReturnType<typeof choose>;
        await act(async () => {
            chosen = choose();
        });
        await emitAuthState({ authenticated: false, reason: 'logout' });
        mockRallar.session.mockReturnValue({ ...session, clientId: 'other-client', sessionId: 'other-session' });
        await act(async () => {
            leaving.resolve();
            await chosen;
        });
        expect(enteredAs).toEqual([]);
    });

    it('says nothing when the arena of such a leave no longer exists', async () => {
        await leaveWhileNoServerAnswers();
        answerLeaves(async () => {
            throw new ApiHttpError('PUT', '/members/hunter', 404, 'Group not found: arena-1');
        });
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(leaves).toEqual(['arena-1']);
        expect(arena.current?.error).toBeUndefined();
    });

    it('says nothing when the server keeps the membership of a last owner after such a leave', async () => {
        await leaveWhileNoServerAnswers();
        answerLeaves(async () => {
            // The platform forgets the arena whose presence has ended.
            mockRallar.rooms.state.mockReturnValue({ ...mockRallar.rooms.state(), currentRoomId: undefined });
            throw lastOwnerRefusal();
        });
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(leaves).toEqual(['arena-1']);
        expect(arena.current).toMatchObject({ roomId: undefined, error: undefined });
    });

    it('says nothing after such a leave of an arena it only still showed, whose last owner the server keeps', async () => {
        await renderInArena();
        const connects = mockRallar.start.getMockImplementation();
        mockRallar.start.mockRejectedValue(new Error('Server unreachable'));
        await emitSocketLifecycle(SUSPENDED);
        const expired = createRoomStateIn('arena-1', 'expired');
        mockRallar.rooms.state.mockReturnValue(expired);
        await act(async () => mockRallar.rooms.onChange.mock.calls.forEach(([listener]) => listener(expired)));
        expect(arena.current?.roomId).toBe('arena-1');

        await act(async () => arena.current?.leaveRoom());
        expect(arena.current?.roomId).toBeUndefined();
        mockRallar.start.mockImplementation(connects!);
        answerLeaves(async () => {
            mockRallar.rooms.state.mockReturnValue({ ...expired, shownRoom: undefined });
            throw lastOwnerRefusal();
        });
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(leaves).toEqual(['arena-1']);
        expect(arena.current).toMatchObject({ roomId: undefined, error: undefined });
    });

    it('says that such a leave failed when the platform is to return to the arena, although it names none', async () => {
        await leaveWhileNoServerAnswers();
        answerLeaves(async () => {
            mockRallar.rooms.state.mockReturnValue({ ...mockRallar.rooms.state(), currentRoomId: undefined });
            mockRallar.rooms.selected.mockReturnValue({ ...ARENA_ROOM_SCOPE, groupId: 'arena-1' });
            throw lastOwnerRefusal();
        });
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(arena.current?.error).toBe('The server did not confirm that you left the arena. Try again.');
    });

    function lastOwnerRefusal(): ApiHttpError {
        return new ApiHttpError('PUT', '/members/hunter', 403, 'Cannot remove or demote the last active owner.');
    }

    it('forgets such a leave when its player signs out', async () => {
        await leaveWhileNoServerAnswers();
        await emitAuthState({ authenticated: false, reason: 'logout' });
        await waitForState(() => arena.current?.connectionState === 'signed-out');
        await emitAuthState({ authenticated: true, reason: 'login', session });
        await act(async () => arena.current?.login('hunter', 'password'));
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(leaves).toEqual([]);
    });

    it('takes its player out when no server answers the leave and the socket still counts as open', async () => {
        await renderInArena();
        const connects = mockRallar.start.getMockImplementation();
        mockRallar.start.mockRejectedValue(new Error('Server unreachable'));
        answerLeaves(async () => {
            throw new TypeError('Failed to fetch');
        });
        await act(async () => arena.current?.leaveRoom());

        expect(arena.current).toMatchObject({ connectionState: 'rejoining', roomId: undefined, leaving: false });
        expect(arena.current?.linkState.label).toBe('Reconnecting...');
        mockRallar.start.mockImplementation(connects!);
        await waitForState(() => leaves.length === 2);
    });

    it('forgets such a leave when another tab takes the connection, which shows the arena there', async () => {
        await leaveWhileNoServerAnswers();
        await emitSocketLifecycle({ kind: 'disconnected', reason: 'connection-replaced' });
        await act(async () => arena.current?.reconnect());
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(leaves).toEqual([]);
    });

    it('stays out of an arena its player was leaving when the page was hidden', async () => {
        const tellRooms = observeRooms();
        arenaRoomEntry.stop();
        const entered = await renderInArena();
        const leaving = Promise.withResolvers<void>();
        mockRallar.rooms.leave.mockReturnValueOnce(leaving.promise);
        let left: Promise<void> | undefined;
        await act(async () => {
            left = arena.current?.leaveRoom();
        });
        await setVisibility('hidden');
        // The platform tells of its rooms, still with the arena being left, before it tells of the end.
        await tellRooms('arena-1');
        await emitSocketLifecycle(SUSPENDED);
        await act(async () => {
            leaving.resolve();
            await left;
        });
        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(entered).toEqual(['arena-1']);
    });

    it.each([
        { outcome: 'finished', failure: undefined, entries: ['arena-1'] },
        {
            outcome: 'refused to its last owner, who is out all the same',
            failure: new ApiHttpError('PUT', '/members/last-owner', 403, 'Cannot remove or demote the last active owner.'),
            entries: ['arena-1']
        },
        {
            outcome: 'not confirmed, so the server is told again',
            failure: new ApiHttpError('PUT', '/members/last-owner', 503, 'Unavailable'),
            entries: ['arena-1']
        }
    ])('waits on its return for a leave that is still running, which is then $outcome', async ({ failure, entries }) => {
        const entered = await renderInArena();
        const leaving = Promise.withResolvers<void>();
        mockRallar.rooms.leave.mockReturnValueOnce(leaving.promise);
        let left: Promise<void> | undefined;
        await act(async () => {
            left = arena.current?.leaveRoom();
        });
        await hidePage();
        await setVisibility('visible');
        await act(async () => {
            if (failure) {
                leaving.reject(failure);
            }
            else {
                leaving.resolve();
            }
            await left;
        });
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(entered).toEqual(entries);
    });

    it('enters the arena chosen again during the leave of it when the page was hidden', async () => {
        const entered = await renderInArena();
        const leaving = Promise.withResolvers<void>();
        mockRallar.rooms.leave.mockReturnValueOnce(leaving.promise);
        await act(async () => {
            void arena.current?.leaveRoom();
            chooseArena('arena-1');
        });
        await hidePage();
        await act(async () => leaving.resolve());
        expect(entered).toEqual(['arena-1']);

        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');
        expect(entered).toEqual(['arena-1', 'arena-1']);
    });

    it.each(['finished', 'refused'])('enters no arena after a leave that is %s when another arena had refused its player', async (outcome) => {
        const entered = await renderInArena();
        mockRallar.rooms.join.mockRejectedValueOnce(new ApiHttpError('PUT', '/groups/typo', 404, 'Group not found'));
        await act(async () => {
            chooseArena('typo');
            await arenaRoomEntry.resume();
        });
        const leaving = Promise.withResolvers<void>();
        mockRallar.rooms.leave.mockReturnValueOnce(leaving.promise);
        await act(async () => void arena.current?.leaveRoom());
        await hidePage();
        await act(async () => outcome === 'refused' ? leaving.reject(new Error('Refused')) : leaving.resolve());
        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(entered.filter((groupId) => groupId === 'arena-1')).toHaveLength(1);
    });

    it('stays out of an arena its player left while the page was still to enter it again', async () => {
        const entered = await renderInArena();
        mockRallar.rooms.join.mockReturnValueOnce(new Promise(() => {}));
        await act(async () => chooseArena('arena-1'));
        await hidePage();
        expect(arenaRoomEntry.getState().status).toBe('pending');
        await act(async () => arena.current?.leaveRoom());
        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(entered).toEqual(['arena-1']);
    });

    it('rejoins once a leave has run out of time, and connects no earlier', async () => {
        const entered = await renderInArena();
        answerLeaves(() => new Promise(() => {}));
        vi.useFakeTimers();
        await act(async () => void arena.current?.leaveRoom());
        await hidePage();
        await setVisibility('visible');
        await act(async () => vi.advanceTimersByTimeAsync(LEAVE_LIMIT_MS - 1_000));
        expect(arena.current?.connectionState).toBe('rejoining');
        expect(entered).toEqual(['arena-1']);

        await act(async () => vi.advanceTimersByTimeAsync(2_000));

        expect(arena.current?.connectionState).toBe('connected');
        expect(entered).toEqual(['arena-1']);
        expect(leaves).toEqual(['arena-1', 'arena-1']);
    });

    it('enters no arena after a refused leave when the page was hidden again while it waited', async () => {
        const entered = await renderInArena();
        const leaving = Promise.withResolvers<void>();
        mockRallar.rooms.leave.mockReturnValueOnce(leaving.promise);
        await act(async () => void arena.current?.leaveRoom());
        await hidePage();
        await setVisibility('visible');
        await hidePage();

        vi.useFakeTimers();
        await act(async () => leaving.reject(new Error('Refused')));
        await act(async () => vi.advanceTimersByTimeAsync(LONGER_THAN_ANY_RETURN_MS));

        expect(arena.current?.connectionState).toBe('rejoining');
        expect(entered).toEqual(['arena-1']);
    });

    it('says so when the arena its player was entering while hidden refused them', async () => {
        await renderInArena();
        const entering = Promise.withResolvers<never>();
        mockRallar.rooms.join.mockReturnValueOnce(entering.promise);
        await act(async () => {
            chooseArena('typo');
            void arenaRoomEntry.resume();
        });
        await hidePage();
        mockRallar.rooms.join.mockRejectedValueOnce(new ApiHttpError('PUT', '/groups/typo', 404, 'Group not found'));
        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(arena.current?.presenceNotices.map((notice) => notice.message)).toContainEqual(
            expect.stringContaining('You are not in an arena.')
        );
    });

    it('says once that its arena is closed', async () => {
        await renderInArena();
        await hidePage();
        mockRallar.rooms.join.mockRejectedValue(new ApiHttpError('PUT', '/groups/arena-1', 404, 'Group not found'));
        mockRallar.start.mockResolvedValue({ ...await mockRallar.start(), roomState: { rooms: [], currentRoomId: undefined } });
        await setVisibility('visible');
        await waitForState(() => toNotInArenaNotices().length === 1);
        const told = toNotInArenaNotices();

        await hidePage();
        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(toNotInArenaNotices()).toEqual(told);
    });

    it('keeps an invitation that was refused, and tells of the lost arena once', async () => {
        await renderInArena();
        const entering = Promise.withResolvers<never>();
        mockRallar.rooms.join.mockReturnValueOnce(entering.promise);
        await act(async () => {
            chooseArena('invited');
            void arenaRoomEntry.resume();
        });
        await hidePage();
        mockRallar.rooms.join.mockRejectedValue(new ApiHttpError('PUT', '/groups/invited', 403, 'Wrong join code'));
        mockRallar.start.mockResolvedValue({ ...await mockRallar.start(), roomState: { rooms: [], currentRoomId: undefined } });
        await setVisibility('visible');
        await waitForState(() => toNotInArenaNotices().length === 1);
        const told = toNotInArenaNotices();
        expect(arenaRoomEntry.getState()).toMatchObject({
            status: 'failed',
            destination: { roomRef: { groupId: 'invited' } }
        });

        await hidePage();
        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');
        expect(toNotInArenaNotices()).toEqual(told);
    });

    it('keeps the arena its player chose while leaving another', async () => {
        await renderInArena();
        const leaving = Promise.withResolvers<void>();
        mockRallar.rooms.leave.mockReturnValueOnce(leaving.promise);
        await act(async () => {
            const left = arena.current?.leaveRoom();
            chooseArena('arena-2');
            leaving.resolve();
            await left;
        });

        expect(arenaRoomEntry.getState().destination?.roomRef.groupId).toBe('arena-2');
    });

    it('keeps another arena that a control pressed before the leave brought its player into', async () => {
        const tellRooms = observeRooms();
        arenaRoomEntry.stop();
        await renderInArena();
        const leaving = Promise.withResolvers<void>();
        mockRallar.rooms.leave.mockReturnValueOnce(leaving.promise);
        await act(async () => void arena.current?.leaveRoom());
        await tellRooms('arena-2');
        await act(async () => leaving.resolve());

        expect(arenaRoomEntry.getState()).toMatchObject({
            status: 'entered',
            destination: { roomRef: { groupId: 'arena-2' } }
        });
    });

    it('tells a new account nothing of the arena of the one before it', async () => {
        await renderInArena();
        await emitAuthState({ authenticated: false, reason: 'logout' });
        const other = { ...session, clientId: 'other-client', sessionId: 'other-session' };
        mockRallar.session.mockReturnValue(other);
        mockRallar.auth.restore.mockReturnValue(other);
        mockRallar.start.mockResolvedValue({
            ...await mockRallar.start(),
            session: other,
            roomState: { rooms: [], currentRoomId: undefined }
        });
        await emitAuthState({ authenticated: true, reason: 'login', session: other });
        await act(async () => arena.current?.login('player', 'secret'));
        await waitForState(() => arena.current?.connectionState === 'connected');

        await hidePage();
        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(toNotInArenaNotices()).toEqual([]);
    });

    it('tries again when it connected but could not reach its arena', async () => {
        const entered = await renderInArena();
        await hidePage();
        mockRallar.rooms.join.mockRejectedValueOnce(new Error('Failed to fetch'));
        await setVisibility('visible');
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(arena.current?.roomId).toBe('arena-1');
        expect(entered).toEqual(['arena-1', 'arena-1']);
    });

    /** What the entry panel tells the player now. */
    async function readEntryPanel(): Promise<string> {
        const container = document.createElement('div');
        const root = createRoot(container);
        await act(async () => root.render(createElement(ArenaRoomEntry, { arena: arena.current!, reconnecting: false })));
        const shown = container.textContent;
        await act(async () => root.unmount());
        return shown;
    }

    it('says that it is still trying for as long as it tries, and what to do once it has given up', async () => {
        await renderInArena();
        await hidePage();
        vi.useFakeTimers();
        mockRallar.rooms.join.mockRejectedValue(new TypeError('Failed to fetch'));
        await setVisibility('visible');
        await act(async () => vi.advanceTimersByTimeAsync(60_000));
        expect(arena.current?.connectionState).toBe('rejoining');
        expect(await readEntryPanel()).toContain(STILL_TRYING);
        expect(await readEntryPanel()).not.toContain(NO_ANSWER);

        await act(async () => vi.advanceTimersByTimeAsync(LONGER_THAN_ANY_RETURN_MS));
        expect(arena.current).toMatchObject({ connectionState: 'rejoin-failed', error: NO_ANSWER });
        const givenUp = await readEntryPanel();
        expect(givenUp).toContain(NO_ANSWER);
        expect(givenUp).not.toContain(STILL_TRYING);
    });

    it('says that it is still trying, and nothing of its arena, while no server answers its connect', async () => {
        await renderInArena();
        mockRallar.start.mockRejectedValue(new Error('Server unreachable'));
        await emitSocketLifecycle(SUSPENDED);

        const shown = await readEntryPanel();
        expect(shown).toContain(STILL_TRYING);
        expect(shown).not.toContain('Entered arena-1.');
    });

    it('says that it is still trying, and not that it enters, while no server answers its entry', async () => {
        await renderInArena();
        await hidePage();
        mockRallar.rooms.join.mockReturnValue(new Promise(() => {}));
        await setVisibility('visible');
        await waitForState(() => arenaRoomEntry.getState().status === 'joining');

        const shown = await readEntryPanel();
        expect(shown).toContain(STILL_TRYING);
        expect(shown).not.toContain('Entering the arena…');
    });

    it('says that it enters the arena while a connected page does', async () => {
        await renderInArena();
        mockRallar.rooms.join.mockReturnValue(new Promise(() => {}));
        await act(async () => {
            chooseArena('arena-2');
            void arenaRoomEntry.resume();
        });
        expect(arena.current?.connectionState).toBe('connected');
        expect(await readEntryPanel()).toContain('Entering the arena…');
    });

    it('says nothing of a room while a page that only previews a session reconnects to the server', async () => {
        mockRallar.start.mockRejectedValue(new ApiHttpError('GET', '/time', 503, 'Down'));
        arenaRoomEntry.start();
        arenaRoomEntry.enter({
            intent: 'preview-session',
            roomRef: { ...arenaRoomRef, workspaceId: 'default', groupId: 'preview' },
            joinCode: null,
            participation: 'preserve'
        });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'rejoining');

        const shown = await readEntryPanel();
        expect(shown).toContain('Room destination: preview');
        expect(shown).not.toContain(STILL_TRYING);
    });

    it('says why the arena refused its player when they pressed retry themselves, not that it is still trying', async () => {
        await renderInArena();
        await hidePage();
        vi.useFakeTimers();
        mockRallar.rooms.join.mockRejectedValue(new TypeError('Failed to fetch'));
        await setVisibility('visible');
        await act(async () => vi.advanceTimersByTimeAsync(60_000));
        mockRallar.rooms.join.mockRejectedValue(
            new ApiHttpError('PUT', '/groups/arena-1', 403, JSON.stringify({ code: 'group-invite-required' }))
        );
        await act(async () => void await arenaRoomEntry.resume());
        expect(arena.current?.connectionState).toBe('rejoining');

        const shown = await readEntryPanel();
        expect(shown).toContain('Room entry was denied.');
        expect(shown).not.toContain(STILL_TRYING);
    });

    it('waits as long as the server says when the arena takes no more entries', async () => {
        const entered = await renderInArena();
        await hidePage();
        mockRallar.rooms.join.mockRejectedValueOnce(
            new ApiHttpError('PUT', '/groups/arena-1', 429, 'Too many requests', new Headers({ 'Retry-After': '5' }))
        );
        vi.useFakeTimers();
        await setVisibility('visible');
        await act(async () => vi.advanceTimersByTimeAsync(4_900));
        expect(arena.current?.connectionState).toBe('rejoining');
        expect(entered).toEqual(['arena-1']);

        await act(async () => vi.advanceTimersByTimeAsync(1_200));
        vi.useRealTimers();
        await waitForState(() => arena.current?.connectionState === 'connected');
        expect(entered).toEqual(['arena-1', 'arena-1']);
    });

    it('shows a first connect that failed in view as an error', async () => {
        mockRallar.start.mockRejectedValueOnce(new Error('Server unreachable'));
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'error');

        expect(arena.current?.error).toBe('Server unreachable');
    });

    it('ends its rejoin at a sign-out, so a later sign-in connects once', async () => {
        await renderInArena();
        await hidePage();
        mockRallar.start.mockRejectedValueOnce(new Error('Server unreachable'));
        await setVisibility('visible');
        await emitAuthState({ authenticated: false, reason: 'logout' });
        const connects = mockRallar.start.getMockImplementation()!;
        const attempts: string[] = [];
        mockRallar.start.mockImplementation(async () => {
            attempts.push('connect');
            return await connects();
        });
        await emitAuthState({ authenticated: true, reason: 'login', session });
        await act(async () => arena.current?.login('player', 'secret'));
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 700));
        });

        expect(arena.current?.connectionState).toBe('connected');
        expect(attempts).toEqual(['connect']);
    });

    it('spends no attempt on leaving the match when it is disconnected while in view', async () => {
        await renderInArena();
        const attempts: string[] = [];
        const connects = mockRallar.start.getMockImplementation()!;
        mockRallar.start.mockImplementation(async (options?: { signal?: AbortSignal; }) => {
            await new Promise((resolve) => setTimeout(resolve, 50));
            attempts.push(options?.signal?.aborted ? 'ended' : 'connected');
            return await connects();
        });
        await emitSocketLifecycle(SUSPENDED);
        await waitForState(() => arena.current?.connectionState === 'connected');

        expect(attempts).toEqual(['connected']);
    });

    it('stays in the arena through a socket drop the platform repairs', async () => {
        await renderInArena();

        await emitSocketLifecycle({ kind: 'close', reason: 'network' });
        expect(arena.current?.connectionState).toBe('connected');
        await emitSocketLifecycle({ kind: 'open', reason: undefined });

        expect(arena.current?.connectionState).toBe('connected');
        expect(arena.current?.roomId).toBe('arena-1');
    });
});

/** What the page reports of the arena it is in: with its snapshot, or once that expired. */
function createRoomStateIn(groupId: string, room: string): RallarRoomState {
    const snapshot = arenaMembershipSnapshot();
    const currentRoom = { ...snapshot, group: { ...snapshot.group, groupId } };
    const entered = toRallarRoomState({
        groupSnapshots: [currentRoom],
        clientViews: [],
        sessionId: session.sessionId,
        currentRoomRef: { ...arenaRoomRef, groupId },
        currentRoom
    });
    return room === 'expired' ? toExpiredRoomState(entered) : entered;
}
