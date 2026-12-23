// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RelicPublicSnapshot } from '@relic-hunters/mod.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { BrowserActivity } from '@shared-web/browser/browser-activity.ts';

import type { RelicHuntersRuntime } from '../src/game/relic-hunters-runtime.ts';
import { isRelicReloadSafePoint } from '../src/is-relic-reload-safe-point.ts';
import { createRuntime, RelicRuntimeBackend, relicSnapshot } from './relic-runtime-backend.ts';

const SUSPENDED = 'server-clock-ended: Browser page suspension invalidated its server clock.';
const REPLACED = 'connection-replaced';
/** Longer than every wait between the attempts to rejoin. */
const ALL_ATTEMPTS_MS = 20_000;
const ROOM_SCOPE = { applicationId: 'rallar-server', workspaceId: 'default' };

describe('a Relic Hunters tab the platform disconnected', () => {
    let visibility: DocumentVisibilityState;
    let backend: RelicRuntimeBackend;
    beforeEach(() => {
        visibility = 'visible';
        vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
        backend = new RelicRuntimeBackend();
        backend.activity = new BrowserActivity();
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    async function startInExpedition(): Promise<RelicHuntersRuntime> {
        backend.deliverSnapshot(expedition('room-1', 'alice-session', 20));
        const runtime = createRuntime(backend);
        await runtime.start();
        expect(runtime.getState()).toMatchObject({ roomId: 'room-1', snapshot: { updatedAtEpochMs: 20 } });
        return runtime;
    }

    function setVisibility(next: DocumentVisibilityState): void {
        visibility = next;
        document.dispatchEvent(new Event('visibilitychange'));
    }

    function hidePage(): void {
        setVisibility('hidden');
        backend.disconnect(SUSPENDED);
    }

    /** Every later room entry fails with the error, until the test replaces the operation. */
    function failEntries(error: Error): string[] {
        const attempts: string[] = [];
        backend.enterRoom = async (roomId) => {
            attempts.push(roomId);
            throw error;
        };
        return attempts;
    }

    async function waitUntilBack(runtime: RelicHuntersRuntime): Promise<void> {
        await vi.waitFor(() =>
            expect(runtime.getState()).toMatchObject({
                roomId: 'room-1',
                error: undefined,
                diagnostics: { middlewareConnected: true, commandInFlight: undefined }
            })
        );
        await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('ready'));
    }

    it('keeps the expedition on screen while hidden, sends nothing, and enters its room again when shown', async () => {
        const runtime = await startInExpedition();
        hidePage();
        expect(runtime.getState()).toMatchObject({
            connectionState: 'rejoining',
            roomId: 'room-1',
            snapshot: { updatedAtEpochMs: 20 }
        });
        await runtime.getState().submitAction({ kind: 'hide' });
        await runtime.getState().leaveRoom();
        await runtime.getState().joinRoom('room-2');
        await runtime.getState().refreshRooms();
        expect(backend.commands).toEqual([]);
        expect(runtime.getState().connectionState).toBe('rejoining');

        setVisibility('visible');
        await waitUntilBack(runtime);
        await runtime.getState().takeKeeper();
        expect(backend.commands).toMatchObject([{ roomId: 'room-1', command: { kind: 'take-keeper' } }]);
    });

    it('shows what happened meanwhile, such as another hunter who took over as Keeper', async () => {
        const runtime = await startInExpedition();
        hidePage();
        backend.deliverSnapshot(expedition('room-1', 'bob-session', 60));
        setVisibility('visible');
        await waitUntilBack(runtime);
        await vi.waitFor(() => expect(runtime.getState().snapshot?.updatedAtEpochMs).toBe(60));
    });

    it('returns to a room it entered through a lobby action, which room entry had not saved', async () => {
        const runtime = await startInExpedition();
        backend.roomEntry.cancel();
        hidePage();
        setVisibility('visible');
        await waitUntilBack(runtime);
    });

    it('returns to its own room after the invitation it opened was refused', async () => {
        const runtime = await startInExpedition();
        const admitted = backend.enterRoom;
        failEntries(new ApiHttpError('POST', '/join', 403, 'This room is closed.'));
        backend.roomEntry.enter({
            intent: 'join',
            roomRef: { ...ROOM_SCOPE, groupId: 'closed-room' },
            joinCode: null,
            participation: 'preserve'
        });
        await vi.waitFor(() => expect(backend.roomEntry.getState().status).toBe('failed'));
        backend.enterRoom = admitted;
        hidePage();
        setVisibility('visible');
        await waitUntilBack(runtime);
    });

    it('can act after a command that was in flight when the page was hidden', async () => {
        const runtime = await startInExpedition();
        backend.sendRestCommand = () => new Promise<RelicPublicSnapshot>(() => undefined);
        void runtime.getState().takeKeeper();
        await vi.waitFor(() => expect(runtime.getState().diagnostics.commandInFlight).toBe('take-keeper'));
        hidePage();
        setVisibility('visible');
        await waitUntilBack(runtime);
    });

    it('does not enter the room again when the page was hidden while its player left', async () => {
        const runtime = await startInExpedition();
        backend.roomEntry.returnTo({ ...ROOM_SCOPE, groupId: 'room-1' }, 'client-1');
        await vi.waitFor(() => expect(backend.roomEntry.getState().status).toBe('entered'));
        backend.leaveRoom = () => new Promise<void>(() => undefined);
        void runtime.getState().leaveRoom();
        await vi.waitFor(() => expect(runtime.getState().diagnostics.commandInFlight).toBe('leave-expedition'));
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('connected'));
        expect(runtime.getState()).toMatchObject({ roomId: undefined, snapshot: undefined });
    });

    it('says why when the room is closed to its player, who is connected without it', async () => {
        const runtime = await startInExpedition();
        const attempts = failEntries(new ApiHttpError('POST', '/join', 403, 'This room is closed.'));
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(runtime.getState().connectionState).toBe('connected'));
        expect(runtime.getState()).toMatchObject({ roomId: undefined, snapshot: undefined });
        expect(backend.roomEntry.getState().failure?.message).toBeTruthy();
        expect(attempts).toEqual(['room-1']);
    });

    it('waits as long as a rate limit states before it tries again', async () => {
        const runtime = await startInExpedition();
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const attempts = failEntries(
            new ApiHttpError('POST', '/join', 429, 'Too many requests', new Headers({ 'Retry-After': '30' }))
        );
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(attempts).toHaveLength(1));
        await vi.advanceTimersByTimeAsync(25_000);
        expect(attempts).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(attempts).toHaveLength(2);
        expect(runtime.getState().connectionState).toBe('rejoining');
    });

    it('says so when it could not return, and returns when its player asks', async () => {
        const runtime = await startInExpedition();
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const admitted = backend.enterRoom;
        const attempts = failEntries(new Error('The network is unreachable.'));
        hidePage();
        setVisibility('visible');
        await vi.advanceTimersByTimeAsync(ALL_ATTEMPTS_MS);
        expect(attempts).toHaveLength(6);
        expect(runtime.getState()).toMatchObject({
            connectionState: 'rejoin-failed',
            error: 'Could not enter the room. Check your connection and retry.'
        });

        backend.enterRoom = admitted;
        runtime.getState().reconnect();
        await vi.advanceTimersByTimeAsync(100);
        await waitUntilBack(runtime);
    });

    it('leaves the connection to the tab that took it until its player asks for it', async () => {
        const runtime = await startInExpedition();
        const entries: string[] = [];
        const admitted = backend.enterRoom;
        backend.enterRoom = async (roomId) => {
            entries.push(roomId);
            return await admitted(roomId);
        };
        vi.useFakeTimers({ shouldAdvanceTime: true });
        backend.disconnect(REPLACED);
        setVisibility('hidden');
        setVisibility('visible');
        await vi.advanceTimersByTimeAsync(ALL_ATTEMPTS_MS);
        expect(runtime.getState().connectionState).toBe('replaced');
        expect(entries).toEqual([]);

        runtime.getState().reconnect();
        await vi.advanceTimersByTimeAsync(100);
        await waitUntilBack(runtime);
        expect(entries).toEqual(['room-1']);
    });

    it('stays signed out when its player signs out while it is away', async () => {
        const runtime = await startInExpedition();
        vi.useFakeTimers({ shouldAdvanceTime: true });
        hidePage();
        backend.signOut();
        setVisibility('visible');
        await vi.advanceTimersByTimeAsync(ALL_ATTEMPTS_MS);
        expect(runtime.getState()).toMatchObject({ connectionState: 'signed-out', error: undefined });
    });

    it('finishes a first connect that failed because the page was hidden', async () => {
        const start = backend.start.bind(backend);
        const connecting = Promise.withResolvers<void>();
        backend.start = async () => {
            await connecting.promise;
            throw new Error('The page was hidden.');
        };
        const runtime = createRuntime(backend);
        const started = runtime.start();
        setVisibility('hidden');
        connecting.resolve();
        await started;
        expect(runtime.getState()).toMatchObject({ connectionState: 'rejoining', error: undefined });
        backend.start = start;
        setVisibility('visible');
        await waitUntilBack(runtime);
    });

    it('returns once when it is hidden again while it returns', async () => {
        const runtime = await startInExpedition();
        const admitted = backend.enterRoom;
        const stalled = Promise.withResolvers<void>();
        const entries: string[] = [];
        backend.enterRoom = async (roomId) => {
            entries.push(roomId);
            if (entries.length === 1) {
                await stalled.promise;
                throw new Error('The page was hidden.');
            }
            return await admitted(roomId);
        };
        hidePage();
        setVisibility('visible');
        await vi.waitFor(() => expect(entries).toHaveLength(1));
        hidePage();
        setVisibility('visible');
        await waitUntilBack(runtime);
        stalled.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(runtime.getState()).toMatchObject({ connectionState: 'ready', roomId: 'room-1' });
        expect(entries).toEqual(['room-1', 'room-1']);
    });

    it.each(['rejoining', 'replaced', 'rejoin-failed'] as const)('does not reload itself while %s', (connectionState) => {
        expect(isRelicReloadSafePoint({ snapshot: undefined, playerId: undefined, connectionState })).toBe(false);
    });
});

/** A started expedition of its Keeper and one hunter. */
function expedition(roomId: string, keeperId: string, atEpochMs: number): RelicPublicSnapshot {
    return { ...relicSnapshot(roomId, 20), adminPlayerId: keeperId, updatedAtEpochMs: atEpochMs };
}
