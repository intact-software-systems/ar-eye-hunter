// @vitest-environment happy-dom
import {
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    emitSocketLifecycle,
    mockMatch,
    mockRallar,
    waitForState
} from './arena-runtime-test-harness.ts';

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { arenaRoomEntry } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/arena-room-entry.ts';

const REPLACED = { kind: 'disconnected', reason: 'connection-replaced' } as const;
const HIDDEN = {
    kind: 'disconnected',
    reason: 'server-clock-ended: Browser page suspension invalidated its server clock.'
} as const;

describe('an arena connection that ended', () => {
    const arena = new ArenaRuntimeTestHarness();
    beforeEach(() => arena.reset());
    afterEach(() => arena.dispose());

    /** The page inside the arena its tab saved. */
    async function renderInArena(): Promise<void> {
        mockRallar.rooms.join.mockResolvedValue(undefined);
        arenaRoomEntry.start();
        arenaRoomEntry.enter({ intent: 'join', roomRef: { ...arenaRoomRef, workspaceId: 'default' }, joinCode: null, participation: 'preserve' });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        expect(arena.current?.roomId).toBe('arena-1');
        expect(mockRallar.rooms.join).toHaveBeenCalledTimes(1);
    }

    it.each([
        { ending: 'another tab took it', event: REPLACED, state: 'replaced' },
        { ending: 'the page was hidden', event: HIDDEN, state: 'lost' }
    ])('leaves the arena and stays disconnected when $ending', async ({ event, state }) => {
        await renderInArena();

        await emitSocketLifecycle(event);

        expect(arena.current?.connectionState).toBe(state);
        expect(arena.current?.roomId).toBeUndefined();
        expect(arena.current?.arenaSnapshot).toBeUndefined();
        expect(arena.current?.networkEnabled).toBe(false);
        expect(mockMatch.stop).toHaveBeenCalled();
        await act(async () => {
            document.dispatchEvent(new Event('visibilitychange'));
            window.dispatchEvent(new Event('focus'));
        });
        expect(mockRallar.start).toHaveBeenCalledTimes(1);
    });

    it('stays in the arena through a socket drop the platform repairs', async () => {
        await renderInArena();

        await emitSocketLifecycle({ kind: 'close', reason: 'network' });
        expect(arena.current?.connectionState).toBe('connected');
        await emitSocketLifecycle({ kind: 'open', reason: undefined });

        expect(arena.current?.connectionState).toBe('connected');
        expect(arena.current?.roomId).toBe('arena-1');
    });

    it('enters the tab\'s arena again when the player reconnects', async () => {
        await renderInArena();
        await emitSocketLifecycle(REPLACED);

        await act(async () => arena.current?.reconnect());

        expect(arena.current?.connectionState).toBe('connected');
        expect(arena.current?.roomId).toBe('arena-1');
        expect(mockRallar.rooms.join).toHaveBeenCalledTimes(2);
        expect(mockRallar.rooms.join.mock.calls[1]?.[0]).toMatchObject({ groupId: 'arena-1' });
    });

    it('lets the player try again after a reconnect that failed', async () => {
        await renderInArena();
        await emitSocketLifecycle(REPLACED);
        mockRallar.start.mockRejectedValueOnce(new Error('Server unreachable'));

        await act(async () => arena.current?.reconnect());
        expect(arena.current?.connectionState).toBe('lost');
        expect(arena.current?.error).toBe('Server unreachable');

        await act(async () => arena.current?.reconnect());
        expect(arena.current?.connectionState).toBe('connected');
        expect(arena.current?.error).toBeUndefined();
    });

    it('reports the end of a connection that was still starting', async () => {
        const starting = Promise.withResolvers<never>();
        mockRallar.start.mockReturnValueOnce(starting.promise);
        await arena.render();

        await emitSocketLifecycle(REPLACED);
        await act(async () => starting.reject(new Error('Rallar connection was replaced by another page of the session.')));

        expect(arena.current?.connectionState).toBe('replaced');
        expect(arena.current?.error).toBeUndefined();
    });
});
