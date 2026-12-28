// @vitest-environment happy-dom
import { act } from 'react';
import {
    arenaMembershipSnapshot,
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    arenaSnapshot,
    mockMatch,
    mockRallar,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RallarRoomState } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import { toRallarRoomState } from '@shared-web/browser/rooms/room-group-state-translation.ts';
import type { GroupRole } from '@shared/api/group-types.ts';

import { createInitialArenaState, upsertPlayerPose } from '@ar-eye-hunter/simulation.ts';

import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { toExpiredRoomState } from '../shared-web/rooms/to-expired-room-state.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

const NO_ROOM: RallarRoomState = { rooms: [], shownRoom: undefined, members: [] };

describe('an arena whose cached room expired while the page waits for the server', () => {
    const arena = new ArenaRuntimeTestHarness();
    beforeEach(() => arena.reset());
    afterEach(() => arena.dispose());

    /** The page's room, in which this page's player has the given role. */
    function enterRoom(role: GroupRole): RallarRoomState {
        const room = arenaMembershipSnapshot();
        const currentRoom = { ...room, members: room.members.map((member) => member.principalId === session.clientId ? { ...member, role } : member) };
        const state = toRallarRoomState({
            groupSnapshots: [currentRoom],
            clientViews: [],
            sessionId: session.sessionId,
            currentRoomRef: arenaRoomRef,
            currentRoom
        });
        mockRallar.rooms.state.mockReturnValue(state);
        mockRallar.start.mockResolvedValue({ session, connected: true, roomState: state });
        return state;
    }

    async function publishRoom(state: RallarRoomState): Promise<void> {
        mockRallar.rooms.state.mockReturnValue(state);
        await act(async () => mockRallar.rooms.onChange.mock.calls.forEach(([listener]) => listener(state)));
    }

    /** The arena the room's director sends the match the page has now; a match the page has left takes none. */
    function createArenaDelivery(revision: number): () => Promise<void> {
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const held = arena.current!.arenaSnapshot!;
        return async () => {
            await act(async () => {
                await config?.onSnapshot?.({
                    protocol: 'ar-eye-hunter.v1',
                    kind: 'snapshot',
                    directorEpoch: 1,
                    roomRef: arenaRoomRef,
                    senderId: 'peer-1',
                    senderGenerationId: 'peer-1-generation',
                    seq: 3,
                    sentAtEpochMs: Date.now(),
                    payload: { ...held, revision }
                });
            });
        };
    }

    /** The page plays in its arena beside `peer-1`. */
    async function renderPlaying(role: GroupRole): Promise<RallarRoomState> {
        const state = enterRoom(role);
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await publishRoom(state);
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const now = Date.now();
        const { players } = [session.sessionId, 'peer-1'].reduce(
            (state, sessionId) => upsertPlayerPose(state, createPlayerPoseFixture(sessionId, 4, now), now),
            createInitialArenaState(44, now)
        );
        await act(async () => {
            await config?.onSnapshot?.({
                protocol: 'ar-eye-hunter.v1',
                kind: 'snapshot',
                directorEpoch: 1,
                roomRef: arenaRoomRef,
                senderId: 'peer-1',
                senderGenerationId: 'peer-1-generation',
                seq: 1,
                sentAtEpochMs: Date.now(),
                payload: { ...arenaSnapshot(4), players }
            });
            await config?.onPresence?.({
                protocol: 'ar-eye-hunter.v1',
                kind: 'presence',
                directorEpoch: 1,
                roomRef: arenaRoomRef,
                senderId: 'peer-1',
                senderGenerationId: 'peer-1-generation',
                seq: 2,
                sentAtEpochMs: now,
                payload: { protocol: 'ar-eye-hunter.v1', kind: 'player-pose', pose: createPlayerPoseFixture('peer-1', 5, now) }
            });
        });
        expect(readPlayerIds()).toEqual(role === 'spectator' ? ['peer-1'] : [session.sessionId, 'peer-1']);
        expect([...arena.current!.remotePlayers.keys()]).toEqual(['peer-1']);
        return state;
    }

    const readPlayerIds = () => arena.current?.arenaSnapshot?.players.map((player) => player.sessionId);
    const readShownRoom = () => arena.current?.rooms.find((room) => room.roomId === arena.current?.roomId)?.name;

    it('keeps the arena, its players, its name and its match until the room is back', async () => {
        const state = await renderPlaying('owner');
        const name = readShownRoom();
        expect(name).toBeTruthy();
        const held = arena.current?.arenaSnapshot;
        const deliverNextArena = createArenaDelivery(5);

        await publishRoom(toExpiredRoomState(state));

        expect(arena.current?.roomId).toBe('arena-1');
        expect(arena.current?.arenaSnapshot).toBe(held);
        expect([...arena.current!.remotePlayers.keys()]).toEqual(['peer-1']);
        expect(readShownRoom()).toBe(name);
        await publishRoom(state);
        expect(arena.current?.arenaSnapshot).toBe(held);
        await deliverNextArena();
        expect(arena.current?.arenaSnapshot?.revision).toBe(5);
    });

    it.each(['owner', 'spectator'] as const)('asks once for the arena it refused meanwhile, when the room of its %s is back', async (role) => {
        const state = await renderPlaying(role);
        await waitForState(() => mockMatch.requestSync.mock.calls.length > 0);
        await publishRoom(state);
        const readReasons = () => mockMatch.requestSync.mock.calls.map(([payload]) => payload);
        expect(readReasons()).toEqual([{ reason: 'arena-join' }]);
        await publishRoom(toExpiredRoomState(state));
        await publishRoom(toExpiredRoomState(state));
        expect(readReasons()).toHaveLength(1);

        await publishRoom(state);
        await publishRoom(state);

        expect(readReasons()).toEqual([{ reason: 'arena-join' }, { reason: 'arena-room-back' }]);
    });

    it('leaves the question to the new match when the room is back with another role', async () => {
        const state = await renderPlaying('owner');
        await publishRoom(toExpiredRoomState(state));
        const questions: Parameters<typeof mockMatch.requestSync>[0][] = [];
        mockMatch.requestSync.mockImplementation(async (payload) => {
            questions.push(payload);
            return { status: 'sent' };
        });

        await publishRoom(enterRoom('spectator'));
        await waitForState(() => questions.length > 0);

        expect(questions).toEqual([{ reason: 'arena-join' }]);
    });

    it('ends the arena once the page shows no room', async () => {
        const state = await renderPlaying('owner');
        await publishRoom(toExpiredRoomState(state));

        await publishRoom(NO_ROOM);

        expect(arena.current?.roomId).toBeUndefined();
        expect(arena.current?.arenaSnapshot).toBeUndefined();
    });

    it('keeps a spectator watching the same match, and sends nothing for it', async () => {
        const state = await renderPlaying('spectator');
        expect(arena.current?.spectating).toBe(true);
        const held = arena.current?.arenaSnapshot;
        const deliverNextArena = createArenaDelivery(5);

        await publishRoom(toExpiredRoomState(state));

        expect(arena.current?.spectating).toBe(true);
        expect(arena.current?.arenaSnapshot).toBe(held);
        expect(arena.current?.directorAttempt).toEqual({ status: 'idle' });
        await publishRoom(state);
        await deliverNextArena();
        expect(arena.current?.arenaSnapshot?.revision).toBe(5);
    });

    it('keeps the arena over a list of rooms that leaves it out', async () => {
        const state = await renderPlaying('owner');
        const held = arena.current?.arenaSnapshot;
        await publishRoom(toExpiredRoomState(state));
        mockRallar.rooms.refresh.mockResolvedValue(toExpiredRoomState(state));

        await act(async () => arena.current?.refreshRooms());
        expect(readShownRoom()).toBeTruthy();
        await publishRoom(toExpiredRoomState(state));

        expect(arena.current?.roomId).toBe('arena-1');
        expect(readShownRoom()).toBeTruthy();
        expect(arena.current?.arenaSnapshot).toBe(held);
    });
});
