import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RelicPublicSnapshot } from '@relic-hunters/mod.ts';
import type { RallarFacade, RallarRoomRealtimeJsonChannel, RallarRoomRealtimeJsonDefaults } from '@shared-web/browser/rallar.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import { createGroupSnapshotFixture } from '../../../packages/tests/shared-web/authoritative-group-fixtures.ts';
import { toExpiredRoomState } from '../../../packages/tests/shared-web/rooms/to-expired-room-state.ts';

import {
    applyRelicMotionPayload,
    broadcastLocalPosition,
    createRelicMotionState,
    isRelicMotionEstimateFreshForPlayer,
    isRelicMotionPayload,
    RELIC_MOTION_LANE_ID,
    RELIC_MOTION_MAX_AGE_MS,
    RELIC_MOTION_OPEN_TIMEOUT_MS,
    RELIC_MOTION_PROTOCOL,
    resolveRelicMotionPosition,
    subscribeRelicScenePositionUpdates,
    type RelicMotionPayload,
    type RelicScenePositionRuntime
} from '../src/game/scene/networking.ts';

const rallarMock = vi.hoisted(() => ({
    deadlineAfter: vi.fn<RallarFacade['deadlineAfter']>(),
    onJson: vi.fn<RallarFacade['realtime']['onJson']>(),
    room: vi.fn<(defaults: RallarRoomRealtimeJsonDefaults) => void>(),
    roomSend: vi.fn<RallarRoomRealtimeJsonChannel<RelicMotionPayload>['send']>(),
    roomState: vi.fn<RallarFacade['rooms']['state']>()
}));

vi.mock(import('@shared-web/browser/rallar.ts'), async (importOriginal) => {
    const original = await importOriginal();
    return {
        ...original,
        rallar: {
            ...original.rallar,
            deadlineAfter: rallarMock.deadlineAfter,
            realtime: {
                ...original.rallar.realtime,
                onJson: rallarMock.onJson,
                room: <T>(defaults: RallarRoomRealtimeJsonDefaults = {}) => {
                    rallarMock.room(defaults);
                    return {
                        ...original.rallar.realtime.room<T>(defaults),
                        send: async (data, options) => {
                            if (!isRelicMotionPayload(data)) {
                                throw new Error('Unexpected motion payload at the room send boundary.');
                            }
                            return rallarMock.roomSend(data, options);
                        }
                    };
                }
            },
            rooms: { ...original.rallar.rooms, state: rallarMock.roomState }
        }
    };
});

const gameRoomRef: GroupRef = { applicationId: 'relic-hunters', workspaceId: 'expeditions', groupId: 'room-1' };

describe('Relic scene realtime motion networking', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(Date, 'now').mockReturnValue(1000);
        rallarMock.deadlineAfter.mockImplementation((durationMs) => 1000 + durationMs);
        rallarMock.room.mockReset();
        rallarMock.roomSend.mockResolvedValue({
            status: 'sent',
            peerIds: ['bob-session'],
            desiredPeerIds: ['bob-session'],
            results: [{
                peerId: 'bob-session',
                laneId: RELIC_MOTION_LANE_ID,
                result: { status: 'sent', bufferedAmount: 0 }
            }],
            transport: 'rtc',
            laneId: RELIC_MOTION_LANE_ID
        });
        rallarMock.roomState.mockReturnValue(createRoomState('flowing'));
    });

    afterEach(() => vi.restoreAllMocks());

    it('rejects impersonated player motion and spectator motion without modifying the buffer', () => {
        const runtime = sceneRuntime();
        const payload = motionPayload({ pid: 'bob-session', seq: 1 });
        expect(applyRelicMotionPayload({ runtime, payload, senderPeerId: 'alice-session', receivedAtEpochMs: 1000 })).toBe(false);
        const state = createRoomState('flowing');
        rallarMock.roomState.mockReturnValue({
            ...state,
            currentRoom: state.currentRoom &&
                {
                    ...state.currentRoom,
                    members: state.currentRoom.members.map((member) => member.principalId === 'bob-session' ? { ...member, role: 'spectator' } : member)
                }
        });
        expect(applyRelicMotionPayload({ runtime, payload, senderPeerId: 'bob-session', receivedAtEpochMs: 1000 })).toBe(false);
        expect(runtime.motion.buffer.sample('bob-session', 1100)).toBeUndefined();
    });

    it.each(['session', 'group'] as const)('stops receiving and publishing motion at %s expiry without a cache update', async (expiry) => {
        const state = createRoomState('flowing');
        const room = state.currentRoom;
        if (!room) {
            throw new Error('The expiry scenario requires an admitted room.');
        }
        rallarMock.roomState.mockReturnValue({
            ...state,
            currentRoom: {
                ...room,
                group: { ...room.group, expiresAtEpochMs: expiry === 'group' ? 2000 : null },
                activeSessions: room.activeSessions.map((session) => ({ ...session, expiresAtEpochMs: expiry === 'session' ? 2000 : 60_000 }))
            }
        });
        const runtime = sceneRuntime();
        expect(
            applyRelicMotionPayload({ runtime, payload: motionPayload({ pid: 'bob-session', seq: 1 }), senderPeerId: 'bob-session', receivedAtEpochMs: 1000 })
        ).toBe(true);
        await broadcastLocalPosition(runtime);
        expect(rallarMock.roomSend).toHaveBeenCalledTimes(1);
        rallarMock.deadlineAfter.mockImplementation((durationMs) => 2000 + durationMs);
        expect(
            applyRelicMotionPayload({ runtime, payload: motionPayload({ pid: 'bob-session', seq: 2 }), senderPeerId: 'bob-session', receivedAtEpochMs: 1500 })
        ).toBe(false);
        await broadcastLocalPosition(runtime);
        expect(rallarMock.roomSend).toHaveBeenCalledTimes(1);
    });

    it('neither moves nor sends a hunter by an expired room', async () => {
        const received: RelicMotionPayload[] = [];
        rallarMock.roomSend.mockImplementation(async (payload) => {
            received.push(payload);
            return { status: 'sent', peerIds: [], desiredPeerIds: [], results: [], transport: 'rtc', laneId: RELIC_MOTION_LANE_ID };
        });
        rallarMock.roomState.mockReturnValue(toExpiredRoomState(createRoomState('flowing')));
        const runtime = sceneRuntime();

        expect(
            applyRelicMotionPayload({ runtime, payload: motionPayload({ pid: 'bob-session', seq: 1 }), senderPeerId: 'bob-session', receivedAtEpochMs: 1000 })
        ).toBe(false);
        expect(runtime.motion.buffer.sample('bob-session', 1000)).toBeUndefined();
        await broadcastLocalPosition(runtime);
        expect(received).toEqual([]);

        rallarMock.roomState.mockReturnValue(createRoomState('flowing'));
        await broadcastLocalPosition(sceneRuntime());
        expect(received).toMatchObject([{ kind: 'relic-motion', pid: 'alice-session', roomRef: gameRoomRef }]);
    });

    it('moves hunters on a device whose clock is past their leases', async () => {
        vi.mocked(Date.now).mockReturnValue(10_000_000_000_000);
        const runtime = sceneRuntime();

        expect(
            applyRelicMotionPayload({ runtime, payload: motionPayload({ pid: 'bob-session', seq: 1 }), senderPeerId: 'bob-session', receivedAtEpochMs: 1000 })
        ).toBe(true);
        await broadcastLocalPosition(runtime);
        expect(runtime.motion.diagnostics.lastSendStatus).toBe('sent');
    });

    it('keeps the hunters it shows while the page holds no server time, and neither moves nor sends one', async () => {
        const runtime = sceneRuntime();
        applyRelicMotionPayload({ runtime, payload: motionPayload({ pid: 'bob-session', seq: 1 }), senderPeerId: 'bob-session', receivedAtEpochMs: 1000 });
        const shown = runtime.motion.buffer.sample('bob-session', 1100);
        rallarMock.deadlineAfter.mockReturnValue(undefined);

        expect(
            applyRelicMotionPayload({ runtime, payload: motionPayload({ pid: 'bob-session', seq: 2 }), senderPeerId: 'bob-session', receivedAtEpochMs: 1050 })
        ).toBe(false);
        await broadcastLocalPosition(runtime);

        expect(shown).toBeDefined();
        expect(runtime.motion.buffer.sample('bob-session', 1100)).toEqual(shown);
        expect(runtime.motion.seq.value).toBe(0);
        expect(runtime.motion.diagnostics.lastSendStatus).toBeUndefined();
    });

    it('sends local avatar motion through a Rallar room realtime channel', async () => {
        const runtime = sceneRuntime();
        const snapshot: RelicPublicSnapshot = {
            ...createSceneSnapshot(),
            map: [{ id: 'entrance', name: 'Entrance', kind: 'entrance', x: 2, z: -1, neighbors: [] }]
        };
        runtime.snapshot.value = snapshot;
        await broadcastLocalPosition(runtime);

        expect(rallarMock.room).toHaveBeenCalledWith(expect.objectContaining({
            laneId: RELIC_MOTION_LANE_ID,
            roomRef: gameRoomRef,
            openTimeoutMs: RELIC_MOTION_OPEN_TIMEOUT_MS,
            waitTimeoutMs: 1000
        }));
        expect(rallarMock.roomSend).toHaveBeenCalledWith(
            expect.objectContaining({
                protocol: RELIC_MOTION_PROTOCOL,
                kind: 'relic-motion',
                version: 2,
                roomRef: gameRoomRef,
                pid: 'alice-session',
                roomId: 'entrance',
                y: 0.65,
                ox: 1.25,
                oz: -0.5,
                r: 0.75,
                phase: 'walk'
            }),
            expect.objectContaining({
                key: 'relic-motion:alice-session',
                maxAgeMs: RELIC_MOTION_MAX_AGE_MS
            })
        );
        expect(runtime.motion.diagnostics.lastSendStatus).toBe('sent');
        const receiver = sceneRuntime();
        receiver.snapshot.value = snapshot;
        receiver.localPlayerId.value = 'bob-session';
        const [payload] = rallarMock.roomSend.mock.calls[0];
        expect(applyRelicMotionPayload({
            runtime: receiver,
            payload,
            senderPeerId: 'alice-session',
            receivedAtEpochMs: 1000
        })).toBe(true);
        const received = receiver.motion.buffer.sample('alice-session', 1100);
        expect(received?.position).toEqual([31.65, 0.65, -15.7]);
    });

    it('does not send motion until a realtime room lane has a ready peer', async () => {
        rallarMock.roomSend.mockResolvedValue({
            status: 'not-ready',
            peerIds: [],
            desiredPeerIds: ['bob-session'],
            results: [],
            transport: 'rtc',
            laneId: RELIC_MOTION_LANE_ID
        });
        const runtime = sceneRuntime();

        await broadcastLocalPosition(runtime);

        expect(runtime.motion.diagnostics.lastSendStatus).toBe('not-ready');
    });

    it('does not advance or send per-frame motion while room transport is halted', async () => {
        rallarMock.roomState.mockReturnValue(createRoomState('halted'));
        rallarMock.room.mockImplementation(() => {
            throw new Error('Halted motion cannot resolve a realtime room.');
        });
        rallarMock.roomSend.mockImplementation(() => {
            throw new Error('Halted motion cannot send.');
        });
        const runtime = sceneRuntime();

        await broadcastLocalPosition(runtime);

        expect(runtime.motion.seq.value).toBe(0);
        expect(runtime.motion.diagnostics).toMatchObject({
            laneReady: false,
            readyPeerCount: 0,
            lastSendStatus: 'halted',
            lastSendReason: 'Room transport is halted by authoritative group state.'
        });
    });

    it('keeps motion eligible after a room attempt reports a late halt', async () => {
        const runtime = sceneRuntime();
        rallarMock.roomSend.mockResolvedValueOnce({
            transport: 'rtc',
            status: 'halted',
            laneId: RELIC_MOTION_LANE_ID,
            peerIds: [],
            desiredPeerIds: [],
            results: [],
            reason: 'Room transport changed while waiting for peers.'
        });

        await broadcastLocalPosition(runtime);

        expect(runtime.motion.seq.value).toBe(1);
        expect(runtime.motion.diagnostics.lastSendStatus).toBe('halted');
        await broadcastLocalPosition(runtime);
        expect(runtime.motion.seq.value).toBe(2);
        expect(rallarMock.roomSend.mock.calls.at(-1)?.[0]).toMatchObject({ seq: 2 });
        expect(runtime.motion.diagnostics.lastSendStatus).toBe('sent');
    });

    it('starts no second send of an unchanged position while the first still waits for a peer', async () => {
        const waiting = Promise.withResolvers<Awaited<ReturnType<RallarRoomRealtimeJsonChannel<RelicMotionPayload>['send']>>>();
        const sentSeqs: number[] = [];
        rallarMock.roomSend.mockImplementation(async ({ seq }) => {
            sentSeqs.push(seq);
            return await waiting.promise;
        });
        const runtime = sceneRuntime();

        const frames = [broadcastLocalPosition(runtime), broadcastLocalPosition(runtime)];
        waiting.resolve({ status: 'sent', peerIds: [], desiredPeerIds: [], results: [], transport: 'rtc', laneId: RELIC_MOTION_LANE_ID });
        await Promise.all(frames);

        expect(sentSeqs).toEqual([1]);
    });

    it('reports a thrown send failure and leaves the next motion frame eligible', async () => {
        const runtime = sceneRuntime();
        runtime.motion.diagnostics.readyPeerCount = 1;
        rallarMock.roomSend.mockRejectedValueOnce('RTC transport unavailable');

        await broadcastLocalPosition(runtime);

        expect(runtime.motion.diagnostics).toMatchObject({
            laneReady: false,
            readyPeerCount: 0,
            lastSendStatus: 'failed',
            lastSendReason: 'RTC transport unavailable'
        });
        await broadcastLocalPosition(runtime);
        expect(runtime.motion.diagnostics.lastSendStatus).toBe('sent');
    });

    it('delivers subscribed motion and releases the subscription on cleanup', async () => {
        let subscribed = true;
        rallarMock.onJson.mockReturnValue(() => {
            subscribed = false;
        });
        const runtime = sceneRuntime();
        const unsubscribe = subscribeRelicScenePositionUpdates(runtime);
        const registration = rallarMock.onJson.mock.calls.at(-1);
        if (!registration) {
            throw new Error('Motion reception was not registered.');
        }
        const [laneId, receive] = registration;
        const data = motionPayload({ pid: 'bob-session', ox: 2, oz: 3 });
        await receive({
            peerId: 'bob-session',
            laneId,
            data,
            event: new MessageEvent('message', { data: JSON.stringify(data) }),
            receivedAtEpochMs: 1_000
        });

        expect(laneId).toBe('realtime');
        expect(runtime.motion.buffer.sample('bob-session', 1_100)?.position).toEqual([2, 0.65, 3]);
        unsubscribe();
        expect(subscribed).toBe(false);
    });

    it('resolves incoming room-relative avatar coordinates against the local scene map', () => {
        const position = resolveRelicMotionPosition(
            motionPayload({
                pid: 'bob-session',
                roomId: 'entrance',
                ox: 1.2,
                oz: -0.8
            }),
            {
                ...createSceneSnapshot(),
                map: [{ id: 'entrance', name: 'Entrance', kind: 'entrance', x: 2, z: -1, neighbors: [] }]
            }
        );

        expect(position?.[0]).toBeCloseTo(31.6);
        expect(position?.[1]).toBe(0.65);
        expect(position?.[2]).toBeCloseTo(-16);
    });

    it('pushes received realtime motion into the Rallar Motion buffer', () => {
        const runtime = sceneRuntime();

        expect(applyRelicMotionPayload({
            runtime: runtime,
            payload: motionPayload({
                pid: 'bob-session',
                roomId: 'entrance',
                ox: 0.5,
                oz: 0.75,
                r: 1.2,
                seq: 7
            }),
            senderPeerId: 'bob-session',
            receivedAtEpochMs: 1_000
        })).toBe(true);

        const estimate = runtime.motion.buffer.sample('bob-session', 1_100);
        expect(estimate).toMatchObject({
            entityId: 'bob-session',
            position: [0.5, 0.65, 0.75],
            rotation: [0, 1.2, 0],
            metadata: {
                roomId: 'entrance',
                senderPeerId: 'bob-session',
                phase: 'walk'
            }
        });
        expect(runtime.motion.diagnostics.acceptedSamples).toBe(1);
    });

    it.each([
        { applicationId: 'other-app', workspaceId: 'expeditions', groupId: 'room-1' },
        { applicationId: 'relic-hunters', workspaceId: 'other-workspace', groupId: 'room-1' },
        { applicationId: 'relic-hunters', workspaceId: 'expeditions', groupId: 'other-room' }
    ])('rejects motion from a different game scope: %j', (roomRef) => {
        const runtime = sceneRuntime();
        const payload = { ...motionPayload({ pid: 'bob-session' }), roomRef };

        expect(applyRelicMotionPayload({ runtime: runtime, payload: payload, senderPeerId: 'bob-session', receivedAtEpochMs: 1_000 })).toBe(false);
        expect(runtime.motion.buffer.sample('bob-session', 1_100)).toBeUndefined();
        expect(runtime.motion.diagnostics.acceptedSamples).toBe(0);
    });

    it('rejects motion without the complete game room identity', () => {
        const runtime = sceneRuntime();
        const payload = { ...motionPayload({ pid: 'bob-session' }), roomRef: undefined };

        expect(applyRelicMotionPayload({ runtime: runtime, payload: payload, senderPeerId: 'bob-session', receivedAtEpochMs: 1_000 })).toBe(false);
        expect(runtime.motion.buffer.sample('bob-session', 1_100)).toBeUndefined();
    });

    it('rejects motion whose dungeon room is absent from the authoritative scene map', () => {
        const runtime = sceneRuntime();
        runtime.snapshot.value = { ...createSceneSnapshot(), map: [] };

        expect(applyRelicMotionPayload({
            runtime,
            payload: motionPayload({ pid: 'bob-session' }),
            senderPeerId: 'bob-session',
            receivedAtEpochMs: 1_000
        })).toBe(false);
        expect(runtime.motion.buffer.sample('bob-session', 1_100)).toBeUndefined();
    });

    it('rejects duplicate and stale sequence samples', () => {
        const runtime = sceneRuntime();
        const first = motionPayload({ pid: 'bob-session', seq: 9 });

        expect(applyRelicMotionPayload({ runtime: runtime, payload: first, senderPeerId: 'bob-session', receivedAtEpochMs: 1_000 })).toBe(true);
        expect(applyRelicMotionPayload({ runtime: runtime, payload: first, senderPeerId: 'bob-session', receivedAtEpochMs: 1_020 })).toBe(false);
        expect(
            applyRelicMotionPayload({
                runtime: runtime,
                payload: motionPayload({ pid: 'bob-session', seq: 8 }),
                senderPeerId: 'bob-session',
                receivedAtEpochMs: 1_040
            })
        ).toBe(false);

        expect(runtime.motion.diagnostics.duplicateSamples).toBe(1);
        expect(runtime.motion.diagnostics.staleSamples).toBe(1);
    });

    it('rejects motion payloads that do not match the protocol schema', () => {
        expect(isRelicMotionPayload({ ...motionPayload(), protocol: 'relic.motion.v1', version: 1 })).toBe(false);
        expect(isRelicMotionPayload({ ...motionPayload(), roomRef: { applicationId: 'relic-hunters', groupId: 'room-1' } })).toBe(false);
        expect(isRelicMotionPayload(motionPayload({ pid: 'bob-session' }))).toBe(true);
    });

    it.each([
        { label: 'null', candidate: () => null },
        { label: 'a string', candidate: () => 'relic-motion' },
        { label: 'a number', candidate: () => 7 },
        { label: 'an empty array', candidate: () => [] },
        { label: 'an array holding a valid payload', candidate: () => [motionPayload({ pid: 'bob-session' })] },
        { label: 'a null roomRef', candidate: () => ({ ...motionPayload({ pid: 'bob-session' }), roomRef: null }) },
        { label: 'a string roomRef', candidate: () => ({ ...motionPayload({ pid: 'bob-session' }), roomRef: 'relic-hunters/room-1' }) },
        { label: 'an empty array as roomRef', candidate: () => ({ ...motionPayload({ pid: 'bob-session' }), roomRef: [] }) },
        { label: 'an array holding a valid roomRef', candidate: () => ({ ...motionPayload({ pid: 'bob-session' }), roomRef: [gameRoomRef] }) }
    ])('refuses motion that is $label', ({ candidate }) => {
        expect(isRelicMotionPayload(candidate())).toBe(false);
    });

    it('treats motion estimates from a different room as stale for the player', () => {
        const runtime = sceneRuntime();
        applyRelicMotionPayload({
            runtime: runtime,
            payload: motionPayload({ pid: 'bob-session', roomId: 'entrance' }),
            senderPeerId: 'bob-session',
            receivedAtEpochMs: 1_000
        });

        const estimate = runtime.motion.buffer.sample('bob-session', 1_100);
        expect(isRelicMotionEstimateFreshForPlayer(estimate, 'hallway', 1_100)).toBe(false);
        expect(isRelicMotionEstimateFreshForPlayer(estimate, 'entrance', 1_100)).toBe(true);
    });
});

function motionPayload(overrides: Partial<RelicMotionPayload> = {}): RelicMotionPayload {
    return {
        protocol: RELIC_MOTION_PROTOCOL,
        version: 2,
        roomRef: gameRoomRef,
        kind: 'relic-motion',
        pid: 'alice-session',
        roomId: 'entrance',
        seq: 1,
        y: 0.65,
        ox: 0,
        oz: 0,
        r: 0,
        phase: 'walk',
        sentAtEpochMs: 900,
        ...overrides
    };
}

function sceneRuntime(): RelicScenePositionRuntime {
    return {
        snapshot: { value: createSceneSnapshot() },
        localPlayerId: { value: 'alice-session' },
        rtcReady: { value: true },
        roamOffset: new Vector3(1.25, 0, -0.5),
        cameraYaw: { value: 0.75 },
        motionPhase: { value: 'walk' },
        motion: createRelicMotionState()
    };
}

function createSceneSnapshot(): RelicPublicSnapshot {
    return {
        tournament: null,
        protocolVersion: 1,
        gameId: 'room-1',
        roomId: 'room-1',
        phase: 'planning',
        round: 1,
        maxRounds: 10,
        createdAtEpochMs: 1,
        updatedAtEpochMs: 1,
        roundTimeLimitMs: 60_000,
        map: [{ id: 'entrance', name: 'Entrance', kind: 'entrance', x: 0, z: 0, neighbors: [] }],
        relics: [],
        roomInvestigations: [],
        players: ['alice-session', 'bob-session'].map((playerId) => ({
            playerId,
            username: playerId,
            characterId: 'kael-ironstride',
            roomId: 'entrance',
            health: 3,
            escaped: false,
            defeated: false,
            score: 0,
            relicIds: []
        })),
        submittedPlayerIds: [],
        events: [],
        winnerIds: []
    };
}

function createRoomState(transportState: 'flowing' | 'halted'): ReturnType<RallarFacade['rooms']['state']> {
    const snapshot = createGroupSnapshotFixture({ ...gameRoomRef, sessionIds: ['alice-session', 'bob-session'] });
    const currentRoom: GroupSnapshot = { ...snapshot, group: { ...snapshot.group, transportState } };
    return {
        rooms: [],
        members: snapshot.members.map((member) => ({
            principalId: member.principalId,
            username: member.principalId,
            role: member.role,
            status: member.status,
            isOwner: member.role === 'owner',
            isOnline: true,
            sessionIds: [member.principalId],
            topicGrants: {}
        })),
        currentRoomId: gameRoomRef.groupId,
        currentRoomRef: gameRoomRef,
        currentRoom,
        shownRoom: currentRoom
    };
}
