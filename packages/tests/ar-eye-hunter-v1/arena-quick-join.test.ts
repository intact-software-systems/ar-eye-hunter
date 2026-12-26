// @vitest-environment happy-dom
import {
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    arenaSnapshot,
    emitAuthState,
    mockRallar,
    renderArenaOperations,
    requireButton,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

import type { RallarRoomState } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import { createRallarGameEnvelope } from '@shared-web/game/mod.ts';
import type { QuickJoinGroupResult } from '@shared/api/mutation/group-quick-join.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const PREVIOUS_ARENA_KEPT = 'You are in the arena, but leaving the previous arena failed. Your membership there may remain.';

describe('AR Eye Quick Join action and controls', () => {
    const arena = new ArenaRuntimeTestHarness();
    const roomStates = new SynchronousNotifications<RallarRoomState>((error) => {
        throw error;
    });
    let root: Root;
    let container: HTMLDivElement;

    beforeEach(async () => {
        arena.reset();
        roomStates.clear();
        mockRallar.rooms.onChange.mockImplementation((listener) => roomStates.subscribe(listener).unsubscribe);
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        container = document.createElement('div');
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        await arena.dispose();
    });

    it('supplies the arena selector and adopts the selected room without creating one', async () => {
        const snapshot = createGroupSnapshotFixture({ applicationId: 'ar-eye-hunter', workspaceId: 'default', groupId: 'selected', sessionIds: ['session-1'] });
        mockRallar.rooms.quickJoin.mockResolvedValue({ status: 'joined', snapshot });
        mockRallar.rooms.refresh.mockResolvedValue({ rooms: [], currentRoomId: 'selected' });

        await act(async () => {
            await arena.current?.quickJoinArenaRoom();
        });

        expect(mockRallar.rooms.quickJoin).toHaveBeenCalledWith({ kind: 'room', q: 'eye hunter' });
        expect(arena.current?.roomId).toBe('selected');
        expect(mockRallar.rooms.createAndSwitch).not.toHaveBeenCalled();
    });

    it('shows progress and unavailable while retaining the current room and New Arena action', async () => {
        const result = Promise.withResolvers<QuickJoinGroupResult>();
        mockRallar.rooms.quickJoin.mockReturnValue(result.promise);
        await renderOperations();

        await act(async () => button('Quick Join').click());
        expect(button('Joining…').disabled).toBe(true);
        expect(button('New Arena')).toBeDefined();
        await act(async () => result.resolve({ status: 'unavailable' }));
        await renderOperations();

        expect(container.textContent).toContain('No available arena. Try again or create one.');
        expect(button('Quick Join').disabled).toBe(false);
        expect(arena.current?.roomId).toBe('arena-1');
    });

    it('shows a failure without treating it as unavailable', async () => {
        mockRallar.rooms.quickJoin.mockRejectedValue(new Error('Admission service unavailable'));
        await renderOperations();

        await act(async () => button('Quick Join').click());
        await renderOperations();

        expect(container.textContent).toContain('Could not enter the room. Check your connection and retry.');
        expect(container.textContent).not.toContain('No available arena.');
        expect(button('Quick Join').disabled).toBe(false);
        expect(arena.current?.roomId).toBe('arena-1');
    });

    it('clears old arena state after a successful switch with failed previous-room cleanup', async () => {
        await act(async () => {
            await vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0].onSnapshot?.(createRallarGameEnvelope({
                protocol: 'ar-eye-hunter.v1',
                kind: 'snapshot',
                roomRef: { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' },
                senderId: 'director-1',
                senderGenerationId: 'generation-' + ('director-1'),
                seq: 1,
                directorEpoch: 1,
                sentAtEpochMs: 123,
                payload: arenaSnapshot(7)
            }));
        });
        expect(arena.current?.arenaSnapshot?.revision).toBe(7);
        const snapshot = createGroupSnapshotFixture({
            applicationId: 'ar-eye-hunter',
            workspaceId: 'players',
            groupId: 'selected',
            sessionIds: ['session-1']
        });
        const failure = Object.assign(new Error('Joined selected, but leaving arena-1 failed.'), {
            name: 'RallarRoomSwitchPartialFailureError',
            operation: 'quick-join',
            joinedRoom: snapshot,
            previousRoomRef: arenaRoomRef,
            leaveError: new Error('leave failed')
        });
        mockRallar.rooms.quickJoin.mockRejectedValue(failure);
        mockRallar.rooms.state.mockReturnValue({ rooms: [], currentRoomId: 'selected', currentRoomRef: snapshot.group });
        mockRallar.rooms.refresh.mockResolvedValue({ rooms: [], currentRoomId: 'selected' });
        await renderOperations();

        await act(async () => button('Quick Join').click());

        expect(arena.current?.roomId).toBe('selected');
        expect(arena.current?.arenaSnapshot).toBeUndefined();
        expect(vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0].readSnapshot?.()).toBeUndefined();
        expect(container.textContent).toContain('Joined arena.');
        expect(container.textContent).not.toContain(failure.message);
        expect(arena.current?.error).toBe(PREVIOUS_ARENA_KEPT);
    });

    it('enters an arena from its row and says so when only leaving the previous one failed', async () => {
        const snapshot = createGroupSnapshotFixture({
            applicationId: 'ar-eye-hunter',
            workspaceId: 'players',
            groupId: 'selected',
            sessionIds: ['session-1']
        });
        mockRallar.rooms.enter.mockRejectedValue(Object.assign(new Error('API PUT failed: 403'), {
            name: 'RallarRoomSwitchPartialFailureError',
            operation: 'join',
            joinedRoom: snapshot,
            previousRoomRef: arenaRoomRef,
            leaveError: new Error('leave failed')
        }));
        mockRallar.rooms.state.mockReturnValue({ rooms: [], currentRoomId: 'selected', currentRoomRef: snapshot.group });
        mockRallar.rooms.refresh.mockResolvedValue({ rooms: [], currentRoomId: 'selected' });

        await act(async () => await arena.current?.joinRoom('selected'));

        expect(arena.current?.roomId).toBe('selected');
        expect(arena.current?.error).toBe(PREVIOUS_ARENA_KEPT);
    });

    it('adopts the joined room when previous-room cleanup fails before the cache observes the host in it', async () => {
        const snapshot = createGroupSnapshotFixture({
            applicationId: 'ar-eye-hunter',
            workspaceId: 'players',
            groupId: 'selected',
            sessionIds: ['session-1']
        });
        mockRallar.rooms.quickJoin.mockRejectedValue(Object.assign(new Error('Joined selected, but leaving arena-1 failed.'), {
            name: 'RallarRoomSwitchPartialFailureError',
            operation: 'quick-join',
            joinedRoom: { ...snapshot, activeSessions: [], onlineMemberCount: 0 },
            previousRoomRef: arenaRoomRef,
            leaveError: new Error('leave failed')
        }));
        // Until the host's presence in the joined room is observed, the cache still resolves the previous room.
        mockRallar.rooms.state.mockReturnValue({ rooms: [], currentRoomId: 'arena-1', currentRoomRef: arenaRoomRef });
        // The refresh is held so the room adopted by the catch is observed before any refresh result replaces it.
        const refresh = Promise.withResolvers<RallarRoomState>();
        mockRallar.rooms.refresh.mockReturnValue(refresh.promise);
        await renderOperations();

        await act(async () => button('Quick Join').click());

        expect(arena.current?.roomId).toBe('selected');
        await act(async () => refresh.resolve({ rooms: [], currentRoomId: 'selected', currentRoomRef: snapshot.group, shownRoom: snapshot, members: [] }));
    });

    it('clears the old snapshot as soon as the selected room is published, while cleanup is pending', async () => {
        await act(async () => {
            await vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0].onSnapshot?.(createRallarGameEnvelope({
                protocol: 'ar-eye-hunter.v1',
                kind: 'snapshot',
                roomRef: { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' },
                senderId: 'director-1',
                senderGenerationId: 'generation-' + ('director-1'),
                seq: 1,
                directorEpoch: 1,
                sentAtEpochMs: 123,
                payload: arenaSnapshot(7)
            }));
        });
        const result = Promise.withResolvers<QuickJoinGroupResult>();
        mockRallar.rooms.quickJoin.mockReturnValue(result.promise);
        await renderOperations();
        await act(async () => button('Quick Join').click());
        const snapshot = createGroupSnapshotFixture({
            applicationId: 'ar-eye-hunter',
            workspaceId: 'players',
            groupId: 'selected',
            sessionIds: ['session-1']
        });
        const selectedState = { rooms: [], members: [], currentRoomId: 'selected', currentRoomRef: snapshot.group, shownRoom: snapshot };
        mockRallar.rooms.state.mockReturnValue(selectedState);
        mockRallar.rooms.refresh.mockResolvedValue(selectedState);

        await act(async () => {
            roomStates.publishLatest(selectedState);
        });

        expect(button('Joining…').disabled).toBe(true);
        expect(arena.current?.roomId).toBe('selected');
        expect(arena.current?.arenaSnapshot).toBeUndefined();
        expect(vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0].readSnapshot?.()).toBeUndefined();
        await act(async () => {
            await vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0].onSnapshot?.(createRallarGameEnvelope({
                protocol: 'ar-eye-hunter.v1',
                kind: 'snapshot',
                roomRef: { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'selected' },
                senderId: 'director-2',
                senderGenerationId: 'generation-' + ('director-2'),
                seq: 2,
                directorEpoch: 2,
                sentAtEpochMs: 234,
                payload: arenaSnapshot(8)
            }));
        });
        await act(async () => result.resolve({ status: 'joined', snapshot }));
        expect(arena.current?.arenaSnapshot?.revision).toBe(8);
    });

    it('discards a completion from the old session after authentication changes', async () => {
        const result = Promise.withResolvers<QuickJoinGroupResult>();
        mockRallar.rooms.quickJoin.mockReturnValue(result.promise);
        let pending: Promise<boolean> | undefined;
        await act(async () => {
            pending = arena.current?.quickJoinArenaRoom();
        });
        await emitAuthState({ authenticated: true, reason: 'login', session: { ...session, sessionId: 'replacement' } });
        const roomBeforeCompletion = arena.current?.roomId;
        await act(async () => {
            result.resolve({
                status: 'joined',
                snapshot: createGroupSnapshotFixture({
                    applicationId: 'ar-eye-hunter',
                    workspaceId: 'default',
                    groupId: 'old-session-room',
                    sessionIds: ['session-1']
                })
            });
            await pending;
        });

        expect(arena.current?.roomId).toBe(roomBeforeCompletion);
    });

    async function renderOperations(): Promise<void> {
        await renderArenaOperations(arena, root);
    }

    function button(label: string): HTMLButtonElement {
        return requireButton(container, label);
    }
});
