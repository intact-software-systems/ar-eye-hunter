// @vitest-environment happy-dom
import { act, type SetStateAction } from 'react';
import {
    answerDirectorOfferWithoutArena,
    arenaMembershipSnapshot,
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    arenaSnapshot,
    emitAuthState,
    freshDirectorStatus,
    mockMatch,
    mockRallar,
    session,
    settleDirectorStateRecovery,
    waitForState
} from './arena-runtime-test-harness.ts';

import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import type { RallarRoomRealtimeJsonDefaults } from '@shared-web/browser/rallar-realtime.ts';

import { createRallarGameEnvelope, type RallarGameMatchStatus } from '@shared-web/game/mod.ts';

import type { GroupRef } from '@shared/api/group-types.ts';
import { validateRallarJsonPayload } from '@shared/api/rallar-validation.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { acceptArenaMatchIntent } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/acceptance/accept-arena-match-intent.ts';
import { ArenaHeldPlaces } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/arena-held-places.ts';
import {
    createArenaMatchRuntime,
    type ArenaMatchRuntimeInput
} from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/create-arena-match-runtime.ts';
import type { ArenaPeerShotMessage } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/messages/use-arena-peer-message-acceptance.ts';

import type {
    ArenaEvent,
    ArenaPickupState,
    ArenaSnapshot,
    PickupIntent
} from '@ar-eye-hunter/arena-contracts.ts';
import { createInitialVitalsState } from '@ar-eye-hunter/arena-player-state.ts';
import {
    createInitialArenaState,
    HIT_MAX_AGE_MS,
    spawnWeaponPickup,
    toArenaSnapshot,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';
import type { GameRealtimeMessage, PlayerPose } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { ArenaDirectorOfferAnswers } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/arena-director-offer-answers.ts';
import { ArenaDirectorStateRecovery } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/arena-director-state-recovery.ts';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { toExpiredRoomState } from '../shared-web/rooms/to-expired-room-state.ts';
import { createLiveArenaSnapshotFixture } from './live-arena-snapshot-fixture.ts';

interface PickupSnapshotFixture {
    readonly snapshot: ArenaSnapshot;
    readonly pickup: ArenaPickupState;
    readonly intent: PickupIntent;
}

interface AcceptedIntentFixture {
    readonly nowEpochMs: number;
    readonly snapshot: ArenaSnapshot;
    readonly message: GameRealtimeMessage;
}

describe('arena game realtime acceptance and egress', () => {
    const arena = new ArenaRuntimeTestHarness();
    beforeEach(() => arena.reset());
    afterEach(() => arena.dispose());

    it('still publishes the local director pose through Rallar Game presence', async () => {
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        mockMatch.status.mockReturnValue(localDirectorMatchStatus());

        await act(async () => {
            arena.current?.sendPose({
                position: [1, 2, 3],
                rotation: [0, 0.5, 0],
                velocity: [0.1, 0, 0.2],
                score: 12,
                combo: 2,
                seq: 7,
                sentAtEpochMs: 123
            });
        });

        expect(mockMatch.sendInput).toHaveBeenCalledWith(expect.objectContaining({
            kind: 'player-pose-intent',
            pose: expect.objectContaining({
                sessionId: session.sessionId
            })
        }));
        expect(mockMatch.sendPresence).toHaveBeenCalledWith(
            expect.objectContaining({
                kind: 'player-pose',
                pose: expect.objectContaining({
                    sessionId: session.sessionId,
                    position: [1, 2, 3]
                })
            }),
            expect.objectContaining({
                laneId: 'motion',
                key: `pose:${session.sessionId}`,
                maxAgeMs: 250,
                openTimeoutMs: 1500
            })
        );
        expect(mockRallar.realtime.sendJson).not.toHaveBeenCalledWith(expect.objectContaining({
            laneId: 'motion',
            key: `pose:${session.sessionId}`
        }));
    });

    it('sends Rallar JSON-compatible pose envelopes when optional vitals are unset', async () => {
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        mockMatch.status.mockReturnValue(localDirectorMatchStatus());

        await act(async () => {
            arena.current?.sendPose({
                position: [1, 2, 3],
                rotation: [0, 0.5, 0],
                score: 12,
                seq: 8,
                sentAtEpochMs: 456,
                vitals: {
                    ...createInitialVitalsState(),
                    deadUntilEpochMs: undefined
                }
            });
        });

        const input = mockMatch.sendInput.mock.calls[0]?.[0];
        const presence = mockMatch.sendPresence.mock.calls[0]?.[0];

        expect(validateRallarJsonPayload(input, { path: '$.payload' }).ok).toBe(true);
        expect(validateRallarJsonPayload(presence, { path: '$.payload' }).ok).toBe(true);
    });

    // The scene publishes each frame through `publishArenaSnapshot` (`arena-scene-step.ts`), from a new arena when the
    // page holds none of the room's (`ArenaSceneRuntime`).
    it('holds a new director\'s scene arena back until its players answered what they hold', async () => {
        mockRallar.director.status.mockReturnValue(freshDirectorStatus());
        mockMatch.status.mockReturnValue(localDirectorMatchStatus());
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        const scene = arenaSnapshot(1);

        let published: boolean | undefined;
        await act(async () => {
            published = arena.current?.publishArenaSnapshot(scene, undefined);
        });
        expect(published).toBe(false);
        expect(mockMatch.publishSnapshot).not.toHaveBeenCalled();
        expect(mockMatch.publishEvent.mock.calls.map(([event]) => event.kind)).toContain('director-hand-over-offer');

        await answerDirectorOfferWithoutArena();
        await waitForState(() => arena.current?.publishArenaSnapshot(scene, undefined) === true);

        expect(mockMatch.publishSnapshot).toHaveBeenCalledWith(scene, { reliable: true });
    });

    // An intent a new director judged while it holds its arena back would move that arena past the one its players
    // answer with; one it dropped would lose its player's touch, since a page does not send a pickup again while the
    // pickup stays in the arena (`detectLocalPickup`). The director judges it once the hold ends, against the arena it
    // then holds.
    it.each(['hit', 'pickup', 'start'] as const)(
        'judges a %s intent that reaches a new director while it asks its players for the room\'s arena once they answered',
        async (kind) => {
            mockRallar.director.status.mockReturnValue(freshDirectorStatus());
            mockMatch.status.mockReturnValue(localDirectorMatchStatus());
            await arena.render();
            await waitForState(() => arena.current?.connectionState === 'connected');
            const fixture = acceptedIntentFixture(kind === 'start' ? 'hit' : kind, Date.now());
            await receiveDirectorSnapshot(fixture.snapshot);
            const message: GameRealtimeMessage = kind === 'start'
                ? {
                    protocol: 'ar-eye-hunter.v1',
                    kind: 'match-start-intent',
                    intent: { matchId: 'during-recovery', directorSessionId: session.sessionId, durationMs: 60_000, sentAtEpochMs: Date.now() }
                }
                : fixture.message;
            const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];

            // The director's own start is delivered on its page alone, and its delivery ends once the start is settled.
            await act(async () => void config?.onIntent?.(intentEnvelope(kind === 'start' ? session.sessionId : 'peer-1', message)));
            expect(mockMatch.publishEvent.mock.calls.map(([event]) => event.kind)).toEqual(['director-hand-over-offer']);
            expect(mockMatch.publishSnapshot).not.toHaveBeenCalled();
            expect(arena.current?.arenaSnapshot?.revision).toBe(fixture.snapshot.revision);

            await answerDirectorOfferWithoutArena();
            await waitForState(() => (arena.current?.arenaSnapshot?.revision ?? 0) > fixture.snapshot.revision);

            if (kind === 'start') {
                expect(arena.current?.arenaSnapshot?.match).toMatchObject({ matchId: 'during-recovery', status: 'active' });
            }
            else {
                await waitForState(() => mockMatch.publishEvent.mock.calls.some(([event]) => event.kind !== 'director-hand-over-offer'));
                expect(mockMatch.publishEvent.mock.calls.map(([event]) => event.kind)).toContain(
                    kind === 'hit' ? 'director-combat-tick' : 'director-pickup-accepted'
                );
            }
        }
    );

    it('refuses another page\'s match start at once, while it asks its players for the room\'s arena', async () => {
        mockRallar.director.status.mockReturnValue(freshDirectorStatus());
        mockMatch.status.mockReturnValue(localDirectorMatchStatus());
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await receiveDirectorSnapshot(arenaSnapshot(1));
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];

        await act(async () =>
            config?.onIntent?.(intentEnvelope('peer-1', {
                protocol: 'ar-eye-hunter.v1',
                kind: 'match-start-intent',
                intent: { matchId: 'foreign-start', directorSessionId: 'peer-1', durationMs: 60_000, sentAtEpochMs: Date.now() }
            }))
        );
        expect(arena.current?.publishArenaSnapshot(arenaSnapshot(2), arena.current?.arenaSnapshot)).toBe(false);
        await answerDirectorOfferWithoutArena();
        await waitForState(() => mockMatch.publishSnapshot.mock.calls.length > 0);

        expect(arena.current?.arenaSnapshot?.match).toBeUndefined();
    });

    // `resolvePlayerHitIntent` refuses a hit 1.5 s after it was sent, so a hit that waited out a long hold is refused
    // as any stale hit is, and its player fires again.
    it('refuses a hit that went stale while a new director asked its players for the room\'s arena', async () => {
        mockRallar.director.status.mockReturnValue(freshDirectorStatus());
        mockMatch.status.mockReturnValue(localDirectorMatchStatus());
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        const fixture = acceptedIntentFixture('hit', Date.now() - 2_000);
        await receiveDirectorSnapshot(fixture.snapshot);
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];

        await act(async () => config?.onIntent?.(intentEnvelope('peer-1', fixture.message)));
        await answerDirectorOfferWithoutArena();
        await waitForState(() => mockMatch.publishSnapshot.mock.calls.length > 0);

        expect(mockMatch.publishEvent.mock.calls.map(([event]) => event.kind)).not.toContain('director-combat-tick');
    });

    // `acceptArenaMatchIntent` counts an answer only from the session it names.
    it('keeps holding a new director\'s arena back on an answer whose session is not its sender\'s', async () => {
        mockRallar.director.status.mockReturnValue(freshDirectorStatus());
        mockMatch.status.mockReturnValue(localDirectorMatchStatus());
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        const scene = arenaSnapshot(1);
        await act(async () => {
            arena.current?.publishArenaSnapshot(scene, undefined);
        });
        const offer = mockMatch.publishEvent.mock.calls.map(([event]) => event)
            .findLast((event) => event.kind === 'director-hand-over-offer');
        if (offer?.kind !== 'director-hand-over-offer') {
            throw new Error('The new director made no offer.');
        }
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const others = arenaMembershipSnapshot().activeSessions.map((presence) => presence.sessionId)
            .filter((sessionId) => sessionId !== session.sessionId);

        // One player's page answers for every other player in the room, each answer naming that player's session.
        for (const sessionId of others) {
            await act(async () =>
                config?.onIntent?.(intentEnvelope('peer-1', {
                    protocol: 'ar-eye-hunter.v1',
                    kind: 'player-hand-over-answer',
                    sessionId,
                    offerId: offer.offerId,
                    snapshot: sessionId === 'peer-1' ? null : arenaSnapshot(9)
                }))
            );
        }

        expect(arena.current?.publishArenaSnapshot(scene, undefined)).toBe(false);
        expect(mockMatch.publishSnapshot).not.toHaveBeenCalled();
    });

    it('deduplicates reliable director snapshots by revision', async () => {
        mockRallar.director.status.mockReturnValue(freshDirectorStatus());
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        mockMatch.publishSnapshot.mockClear();
        const snapshot = arenaSnapshot(10);

        await act(async () => {
            arena.current?.publishArenaSnapshot(snapshot, arena.current?.arenaSnapshot);
            arena.current?.publishArenaSnapshot(snapshot, snapshot);
        });

        expect(mockMatch.publishSnapshot).toHaveBeenCalledTimes(1);
        expect(mockMatch.publishSnapshot).toHaveBeenCalledWith(
            snapshot,
            { reliable: true }
        );
    });

    it('coalesces rapid reliable director snapshots to the latest revision', async () => {
        vi.useFakeTimers();
        mockRallar.director.status.mockReturnValue(freshDirectorStatus());
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        mockMatch.publishSnapshot.mockClear();

        await act(async () => {
            let predecessor = arena.current?.arenaSnapshot;
            for (const revision of [20, 21, 22]) {
                const next = arenaSnapshot(revision);
                arena.current?.publishArenaSnapshot(next, predecessor);
                predecessor = next;
            }
        });

        expect(mockMatch.publishSnapshot).toHaveBeenCalledTimes(1);
        expect(mockMatch.publishSnapshot.mock.calls[0]?.[0]).toMatchObject({
            revision: 20
        });

        await act(async () => {
            await vi.advanceTimersByTimeAsync(999);
        });
        expect(mockMatch.publishSnapshot).toHaveBeenCalledTimes(1);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1);
        });

        expect(mockMatch.publishSnapshot).toHaveBeenCalledTimes(2);
        expect(mockMatch.publishSnapshot.mock.calls[1]?.[0]).toMatchObject({
            revision: 22
        });
        expect(mockMatch.publishSnapshot.mock.calls[1]?.[1]).toEqual({ reliable: true });
    });

    it('cancels pending reliable director snapshots when the network generation resets', async () => {
        vi.useFakeTimers();
        mockRallar.director.status.mockReturnValue(freshDirectorStatus());
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        mockMatch.publishSnapshot.mockClear();

        await act(async () => {
            let predecessor = arena.current?.arenaSnapshot;
            for (const revision of [30, 31]) {
                const next = arenaSnapshot(revision);
                arena.current?.publishArenaSnapshot(next, predecessor);
                predecessor = next;
            }
        });
        expect(mockMatch.publishSnapshot).toHaveBeenCalledTimes(1);

        await emitAuthState({
            authenticated: false,
            reason: 'expired'
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1_000);
        });

        expect(mockMatch.publishSnapshot).toHaveBeenCalledTimes(1);
    });

    it.each([
        { name: 'application', roomRef: { ...arenaRoomRef, applicationId: 'another-app' } },
        { name: 'workspace', roomRef: { ...arenaRoomRef, workspaceId: 'another-workspace' } },
        { name: 'group', roomRef: { ...arenaRoomRef, groupId: 'another-room' } },
        { name: 'missing scope', roomRef: undefined }
    ])('ignores raw accepted shots with wrong $name', async ({ roomRef }) => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        const receive = mockRallar.realtime.onJson.mock.calls.findLast(([lane]) => lane === 'combat')?.[1];
        await act(async () => receive?.({ peerId: 'peer-1', data: peerShotMessage(roomRef) }));
        expect(arena.current?.remoteShots).toEqual([]);
    });

    it('keeps same-room accepted shots but rejects an old subscription after replacement and network end', async () => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        const oldReceive = mockRallar.realtime.onJson.mock.calls.findLast(([lane]) => lane === 'combat')?.[1];
        await act(async () => oldReceive?.({ peerId: 'peer-1', data: peerShotMessage(arenaRoomRef) }));
        expect(arena.current?.remoteShots.map((shot) => shot.id)).toEqual(['peer-1:1:3']);
        const nextRoomRef = { ...arenaRoomRef, groupId: 'arena-2' };
        const nextRoom = { rooms: [], currentRoomId: 'arena-2', currentRoomRef: nextRoomRef, currentRoom: arenaMembershipSnapshot() };
        mockRallar.rooms.state.mockReturnValue(nextRoom);
        mockRallar.rooms.createAndSwitch.mockResolvedValue({ group: nextRoomRef });
        mockRallar.rooms.refresh.mockResolvedValue(nextRoom);
        await act(async () => arena.current?.createArenaRoom());
        await act(async () => {
            oldReceive?.({ peerId: 'peer-1', data: peerShotMessage(arenaRoomRef) });
            oldReceive?.({ peerId: 'peer-1', data: peerShotMessage(nextRoomRef) });
        });
        expect(arena.current?.remoteShots).toEqual([]);
        const nextReceive = mockRallar.realtime.onJson.mock.calls.findLast(([lane]) => lane === 'combat')?.[1];
        await act(async () => nextReceive?.({ peerId: 'peer-1', data: peerShotMessage(nextRoomRef) }));
        expect(arena.current?.remoteShots.map((shot) => shot.id)).toEqual(['peer-1:1:3']);
        await emitAuthState({ authenticated: false, reason: 'expired' });
        await act(async () => nextReceive?.({ peerId: 'peer-1', data: peerShotMessage(nextRoomRef) }));
        expect(arena.current?.remoteShots).toEqual([]);
    });

    it('ignores raw accepted shots after the network ends even if a listener fires late', async () => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        const receive = mockRallar.realtime.onJson.mock.calls.findLast(([lane]) => lane === 'combat')?.[1];
        await emitAuthState({ authenticated: false, reason: 'expired' });
        await act(async () => receive?.({ peerId: 'peer-1', data: peerShotMessage(arenaRoomRef) }));
        expect(arena.current?.remoteShots).toEqual([]);
    });

    it('accepts the current full scope when room IDs match after scope replacement', async () => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        const receive = mockRallar.realtime.onJson.mock.calls.findLast(([lane]) => lane === 'combat')?.[1];
        const nextRoomRef = { ...arenaRoomRef, workspaceId: 'next-workspace' };
        mockRallar.rooms.state.mockReturnValue({ rooms: [], currentRoomId: 'arena-1', currentRoomRef: nextRoomRef, currentRoom: arenaMembershipSnapshot() });
        await act(async () => {
            receive?.({ peerId: 'peer-1', data: peerShotMessage(arenaRoomRef) });
            receive?.({ peerId: 'peer-1', data: peerShotMessage(nextRoomRef) });
        });
        expect(arena.current?.remoteShots.map((shot) => shot.id)).toEqual(['peer-1:1:3']);
    });

    it('requires every room identity field even in an empty workspace scope', async () => {
        const emptyWorkspace = { ...arenaRoomRef, workspaceId: '' };
        mockRallar.rooms.state.mockReturnValue({ rooms: [], currentRoomId: 'arena-1', currentRoomRef: emptyWorkspace });
        await arena.render();
        // The room cache holds no room to judge a director by, so the page attempts no appointment; it listens anyway.
        await waitForState(() => mockRallar.realtime.onJson.mock.calls.some(([lane]) => lane === 'combat'));
        const receive = mockRallar.realtime.onJson.mock.calls.findLast(([lane]) => lane === 'combat')?.[1];
        await act(async () =>
            receive?.({
                peerId: 'peer-1',
                data: {
                    ...peerShotMessage(emptyWorkspace),
                    roomRef: { applicationId: arenaRoomRef.applicationId, groupId: arenaRoomRef.groupId }
                }
            })
        );
        expect(arena.current?.remoteShots).toEqual([]);
    });

    it('rejects a raw accepted shot whose shooter is not its sending peer', async () => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        const receive = mockRallar.realtime.onJson.mock.calls.findLast(([lane]) => lane === 'combat')?.[1];
        await act(async () => receive?.({ peerId: 'another-peer', data: peerShotMessage(arenaRoomRef) }));
        expect(arena.current?.remoteShots).toEqual([]);
    });

    it('sends no accepted shot to its peers by an expired room', async () => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        const entered = mockRallar.rooms.state();
        const received: ArenaPeerShotMessage[] = [];
        mockRallar.realtime.room.mockReturnValue({
            send: async (payload: ArenaPeerShotMessage) => {
                received.push(payload);
                return { status: 'sent', peerIds: ['peer-1'], desiredPeerIds: ['peer-1'], results: [], transport: 'rtc', laneId: 'combat' };
            }
        });
        const message = peerShotMessage(arenaRoomRef);
        mockRallar.rooms.state.mockReturnValue(toExpiredRoomState(entered));
        await act(async () => arena.current?.sendShot(message.accepted.shot, message.accepted));
        expect(received).toEqual([]);

        mockRallar.rooms.state.mockReturnValue(entered);
        await act(async () => arena.current?.sendShot(message.accepted.shot, message.accepted));
        expect(received).toMatchObject([{ roomRef: arenaRoomRef, accepted: { shot: { sessionId: session.sessionId, seq: 1 } } }]);
    });

    it('puts current full room identity on the actual accepted-shot fallback payload', async () => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        const outgoing: ArenaPeerShotMessage[] = [];
        const targets: RallarRoomRealtimeJsonDefaults[] = [];
        mockRallar.realtime.room.mockImplementation((target: RallarRoomRealtimeJsonDefaults) => {
            targets.push(target);
            return {
                send: async (payload: ArenaPeerShotMessage) => {
                    outgoing.push(payload);
                    return { status: 'sent', peerIds: ['peer-1'], desiredPeerIds: ['peer-1'], results: [], transport: 'rtc', laneId: 'combat' };
                }
            };
        });
        const message = peerShotMessage(arenaRoomRef);
        await act(async () => arena.current?.sendShot(message.accepted.shot, message.accepted));
        expect(targets).toEqual([{ roomRef: arenaRoomRef, laneId: 'combat', openTimeoutMs: 1500 }]);
        expect(outgoing).toEqual([{
            ...message,
            accepted: {
                ...message.accepted,
                shot: { ...message.accepted.shot, sessionId: session.sessionId, username: session.username, color: expect.any(String) }
            }
        }]);
    });

    it.each(['shot', 'hit'] as const)('lets a guest\'s %s to the director live no longer than the director accepts a hit', async (kind) => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        mockMatch.status.mockReturnValue({ ...localDirectorMatchStatus(), directorPeerId: 'peer-1' });
        const { accepted } = peerShotMessage(arenaRoomRef);

        await act(async () => {
            if (kind === 'shot') {
                arena.current?.sendShot(accepted.shot, accepted);
                return;
            }
            arena.current?.sendPlayerHit({ shot: accepted.shot, targetSessionId: 'peer-1', predictedImpact: [0, 2, 4], sentAtEpochMs: 0 });
        });

        expect(mockMatch.sendIntent.mock.calls).toEqual([[
            expect.objectContaining({ kind: kind === 'shot' ? 'director-shot-accepted' : 'player-hit-intent' }),
            { ttlMs: HIT_MAX_AGE_MS }
        ]]);
    });

    it.each(['hit', 'pickup'] as const)('applies the local director %s intent through its owning receiver', async (kind) => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        mockMatch.status.mockReturnValueOnce(localDirectorMatchStatus());
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const fixture = acceptedIntentFixture(kind, Date.now(), session.sessionId);
        const published = Promise.withResolvers<ArenaSnapshot>();
        await receiveDirectorSnapshot(fixture.snapshot);
        mockMatch.sendIntent.mockImplementationOnce(async (message) => {
            await config?.onIntent?.(createRallarGameEnvelope({
                protocol: 'ar-eye-hunter.v1',
                kind: 'intent',
                roomRef: { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' },
                senderId: session.sessionId,
                senderGenerationId: 'generation-' + (session.sessionId),
                seq: 1,
                directorEpoch: 1,
                sentAtEpochMs: fixture.nowEpochMs,
                payload: message
            }));
            return { status: 'sent', transport: 'local' };
        });
        mockMatch.publishSnapshot.mockImplementationOnce(async (snapshot: ArenaSnapshot) => {
            published.resolve(snapshot);
            return { status: 'sent' };
        });
        await act(async () => {
            if (fixture.message.kind === 'player-hit-intent') {
                arena.current?.sendPlayerHit(fixture.message.intent);
            }
            else if (fixture.message.kind === 'pickup-intent') {
                arena.current?.sendPickupIntent(fixture.message.intent);
            }
            await published.promise;
        });
        const snapshot = await published.promise;
        expect(snapshot.roomId).toBe('arena-1');
        expect(snapshot.revision).toBeGreaterThan(fixture.snapshot.revision);
        expect(
            kind === 'hit'
                ? arena.current?.remotePlayerHits[0]?.intent.shot.sessionId
                : arena.current?.pickupAcceptances[0]?.player.sessionId
        ).toBe(session.sessionId);
    });

    it('sends a remote pickup intent claiming its pickup and shows a pickup another session claimed first as the activity headline', async () => {
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        mockMatch.status.mockReturnValue(remoteDirectorMatchStatus());
        const fixture = pickupSnapshotFixture(Date.now());
        await receiveDirectorSnapshot(fixture.snapshot);
        mockMatch.sendIntent.mockResolvedValueOnce({ status: 'held-by-other', transport: 'director-relay' });

        await act(async () => arena.current?.sendPickupIntent(fixture.intent));

        expect(mockMatch.sendIntent).toHaveBeenCalledWith(
            {
                protocol: 'ar-eye-hunter.v1',
                kind: 'pickup-intent',
                intent: { ...fixture.intent, sessionId: session.sessionId, sentAtEpochMs: expect.any(Number) }
            },
            { resourceId: fixture.pickup.id, ttlMs: 4_000 }
        );
        await waitForState(() => arena.current?.activeEvent?.kind === 'pickup-taken');
        expect(arena.current?.activeEvent).toMatchObject({
            id: `pickup-taken:${fixture.pickup.id}`,
            kind: 'pickup-taken',
            position: fixture.pickup.position,
            revision: fixture.snapshot.revision,
            source: 'local',
            headline: `${fixture.pickup.label} was taken first`
        });
    });

    it.each(
        [
            { arrival: 'snapshot', afterMs: 1_000, kind: 'pickup-taken' },
            { arrival: 'director event', afterMs: 1_000, kind: 'pickup-taken' },
            { arrival: 'snapshot', afterMs: 2_800, kind: 'spawn-eye' },
            { arrival: 'director event', afterMs: 2_800, kind: 'spawn-eye' }
        ] as const
    )('keeps the loss headline over a $arrival arriving $afterMs ms after the loss until it expires', async ({ arrival, afterMs, kind }) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        onTestFinished(() => {
            vi.useRealTimers();
        });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        mockMatch.status.mockReturnValue(remoteDirectorMatchStatus());
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const lostAtEpochMs = Date.now();
        const fixture = pickupSnapshotFixture(lostAtEpochMs);
        await receiveDirectorSnapshot(fixture.snapshot);
        mockMatch.sendIntent.mockResolvedValueOnce({ status: 'held-by-other', transport: 'director-relay' });
        await act(async () => arena.current?.sendPickupIntent(fixture.intent));
        await waitForState(() => arena.current?.activeEvent?.kind === 'pickup-taken');

        vi.setSystemTime(lostAtEpochMs + afterMs);
        const directorEvent = spawnEyeEvent(lostAtEpochMs + afterMs);
        await act(async () => {
            if (arrival === 'snapshot') {
                await config?.onSnapshot?.(directorEnvelope('snapshot', {
                    ...fixture.snapshot,
                    activeEvent: directorEvent,
                    events: [directorEvent]
                }));
            }
            else {
                await config?.onEvent?.(directorEnvelope('event', {
                    protocol: 'ar-eye-hunter.v1',
                    kind: 'arena-event',
                    event: directorEvent
                }));
            }
        });

        expect(arena.current?.activeEvent?.kind).toBe(kind);
    });

    it.each(
        [
            { status: 'held-by-other', kind: 'pickup-taken' },
            { status: 'sent', kind: undefined },
            { status: 'no-director', kind: undefined },
            { status: 'failed', kind: undefined }
        ] as const
    )('records a loss only for a pickup intent whose send reads held-by-other: $status shows $kind', async ({ status, kind }) => {
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        mockMatch.status.mockReturnValue(remoteDirectorMatchStatus());
        const fixture = pickupSnapshotFixture(Date.now());
        await receiveDirectorSnapshot(fixture.snapshot);
        const sent = Promise.withResolvers<void>();
        mockMatch.sendIntent.mockImplementationOnce(async () => {
            sent.resolve();
            return { status, transport: 'director-relay' };
        });

        await act(async () => {
            arena.current?.sendPickupIntent(fixture.intent);
            await sent.promise;
        });

        expect(mockMatch.sendIntent).toHaveBeenCalledWith(expect.anything(), { resourceId: fixture.pickup.id, ttlMs: 4_000 });
        expect(arena.current?.activeEvent?.kind).toBe(kind ?? fixture.snapshot.activeEvent?.kind);
    });

    it('records no loss for a pickup that left the snapshot before its held-by-other result', async () => {
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        mockMatch.status.mockReturnValue(remoteDirectorMatchStatus());
        const fixture = pickupSnapshotFixture(Date.now());
        await receiveDirectorSnapshot(fixture.snapshot);
        const result = Promise.withResolvers<{ status: 'held-by-other'; transport: 'director-relay'; }>();
        mockMatch.sendIntent.mockReturnValueOnce(result.promise);
        await act(async () => arena.current?.sendPickupIntent(fixture.intent));

        await receiveDirectorSnapshot({ ...fixture.snapshot, revision: fixture.snapshot.revision + 1, pickups: [] });
        await act(async () => {
            result.resolve({ status: 'held-by-other', transport: 'director-relay' });
            await result.promise;
        });

        expect(arena.current?.arenaSnapshot?.pickups).toEqual([]);
        expect(arena.current?.activeEvent?.kind).toBe(fixture.snapshot.activeEvent?.kind);
    });

    it('records no loss for a held-by-other result that arrives in a later network generation', async () => {
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        mockMatch.status.mockReturnValue(remoteDirectorMatchStatus());
        const fixture = pickupSnapshotFixture(Date.now());
        await receiveDirectorSnapshot(fixture.snapshot);
        const result = Promise.withResolvers<{ status: 'held-by-other'; transport: 'director-relay'; }>();
        mockMatch.sendIntent.mockReturnValueOnce(result.promise);
        await act(async () => arena.current?.sendPickupIntent(fixture.intent));

        mockRallar.auth.login.mockResolvedValueOnce(session);
        await act(async () => arena.current?.login('hunter', 'test-only'));
        await waitForState(() => arena.current?.connectionState === 'connected');
        await act(async () => {
            result.resolve({ status: 'held-by-other', transport: 'director-relay' });
            await result.promise;
        });

        expect(arena.current?.arenaSnapshot?.pickups.map((pickup) => pickup.id)).toEqual([fixture.pickup.id]);
        expect(arena.current?.activeEvent?.kind).toBe(fixture.snapshot.activeEvent?.kind);
    });

    it.each([true, false])('starts a local match through its canonical intent receiver with existing snapshot: %s', async (hasSnapshot) => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        mockMatch.status.mockReturnValue(localDirectorMatchStatus());
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        if (hasSnapshot) {
            await receiveDirectorSnapshot(arenaSnapshot(1));
        }
        await settleDirectorStateRecovery();
        const published: ArenaSnapshot[] = [];
        mockMatch.sendIntent.mockImplementationOnce(async (payload) => {
            await config?.onIntent?.(createRallarGameEnvelope({
                protocol: 'ar-eye-hunter.v1',
                kind: 'intent',
                roomRef: { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' },
                senderId: session.sessionId,
                senderGenerationId: 'generation-' + (session.sessionId),
                seq: 1,
                directorEpoch: 1,
                sentAtEpochMs: 1000,
                payload
            }));
            return { status: 'sent', transport: 'local' };
        });
        mockMatch.publishSnapshot.mockImplementationOnce(async (snapshot: ArenaSnapshot) => {
            published.push(snapshot);
            return { status: 'sent' };
        });
        await act(async () => arena.current?.startArenaMatch(60_000));
        expect(arena.current?.arenaSnapshot?.match).toMatchObject({ durationMs: 60_000, status: 'active' });
        expect(published.map((snapshot) => snapshot.match)).toEqual([arena.current?.arenaSnapshot?.match]);
    });

    it.each(['hit', 'pickup'] as const)('rejects a current-room %s intent against a retained prior-room snapshot', async (kind) => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const fixture = acceptedIntentFixture(kind, Date.now());
        const previous = { ...fixture.snapshot, roomId: 'prior-room' };
        await receiveDirectorSnapshot(previous);
        await act(async () =>
            config?.onIntent?.(createRallarGameEnvelope({
                protocol: 'ar-eye-hunter.v1',
                kind: 'intent',
                roomRef: { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' },
                senderId: 'peer-1',
                senderGenerationId: 'generation-' + ('peer-1'),
                seq: 1,
                directorEpoch: 1,
                sentAtEpochMs: fixture.nowEpochMs,
                payload: fixture.message
            }))
        );
        expect(arena.current?.arenaSnapshot).toEqual(previous);
        expect(arena.current?.remotePlayerHits).toEqual([]);
        expect(arena.current?.pickupAcceptances).toEqual([]);
    });

    it.each(['hit', 'pickup'] as const)(
        'refuses a %s intent replayed 30 s after its acceptance (C10)',
        async (kind) => {
            vi.useFakeTimers({ toFake: ['Date'] });
            onTestFinished(() => {
                vi.useRealTimers();
            });
            await arena.render();
            await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
            const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
            const fixture = acceptedIntentFixture(kind, Date.now());
            await receiveDirectorSnapshot(fixture.snapshot);
            const published: ArenaSnapshot[] = [];
            onTestFinished(() => {
                mockMatch.publishSnapshot.mockReset();
            });
            mockMatch.publishSnapshot.mockImplementation(async (snapshot: ArenaSnapshot) => {
                published.push(snapshot);
                return { status: 'sent' };
            });
            const intent = createRallarGameEnvelope({
                protocol: 'ar-eye-hunter.v1',
                kind: 'intent',
                roomRef: { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' },
                senderId: 'peer-1',
                senderGenerationId: 'generation-' + ('peer-1'),
                seq: 1,
                directorEpoch: 1,
                sentAtEpochMs: fixture.nowEpochMs,
                payload: fixture.message
            });

            await act(async () => config?.onIntent?.(intent));
            vi.setSystemTime(fixture.nowEpochMs + 30_000);
            await act(async () => config?.onIntent?.(intent));

            expect(published).toHaveLength(1);
            expect(kind === 'hit' ? arena.current?.remotePlayerHits : arena.current?.pickupAcceptances)
                .toHaveLength(1);
        }
    );

    it('republishes a replayed accepted shot as its visual event only, leaving the arena state unchanged (C10)', async () => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        await receiveDirectorSnapshot(arenaSnapshot(1));
        const before = arena.current?.arenaSnapshot;
        const accepted = peerShotMessage(undefined).accepted;
        const shot: GameRealtimeMessage = { protocol: 'ar-eye-hunter.v1', kind: 'director-shot-accepted', accepted };
        const intent = createRallarGameEnvelope({
            protocol: 'ar-eye-hunter.v1',
            kind: 'intent',
            roomRef: { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' },
            senderId: 'peer-1',
            senderGenerationId: 'generation-' + ('peer-1'),
            seq: 1,
            directorEpoch: 1,
            sentAtEpochMs: 1_000,
            payload: shot
        });
        const events: GameRealtimeMessage[] = [];
        const snapshots: ArenaSnapshot[] = [];
        onTestFinished(() => {
            mockMatch.publishEvent.mockReset();
            mockMatch.publishSnapshot.mockReset();
        });
        mockMatch.publishEvent.mockImplementation(async (event) => {
            events.push(event);
            return { status: 'sent' };
        });
        mockMatch.publishSnapshot.mockImplementation(async (snapshot: ArenaSnapshot) => {
            snapshots.push(snapshot);
            return { status: 'sent' };
        });

        await act(async () => config?.onIntent?.(intent));
        await act(async () => config?.onIntent?.(intent));

        await waitForState(() => events.length > 0);
        expect(events).toEqual([{ protocol: 'ar-eye-hunter.v1', kind: 'director-combat-tick', shots: [accepted, accepted], hits: [] }]);
        expect(arena.current?.remoteShots.map((remote) => remote.accepted.shot.sessionId), 'the director is shown the shot')
            .toContain('peer-1');
        expect(snapshots).toEqual([]);
        expect(arena.current?.arenaSnapshot).toEqual(before);
    });

    it('sends the director\'s own shot to the room and does not show it to the director a second time', async () => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const accepted = peerShotMessage(undefined).accepted;
        const ownShot = { ...accepted, shot: { ...accepted.shot, sessionId: 'session-1' } };
        const events: GameRealtimeMessage[] = [];
        onTestFinished(() => void mockMatch.publishEvent.mockReset());
        mockMatch.publishEvent.mockImplementation(async (event) => {
            events.push(event);
            return { status: 'sent' };
        });

        await act(async () =>
            config?.onIntent?.(createRallarGameEnvelope({
                protocol: 'ar-eye-hunter.v1',
                kind: 'intent',
                roomRef: { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' },
                senderId: 'session-1',
                senderGenerationId: 'generation-session-1',
                seq: 1,
                directorEpoch: 1,
                sentAtEpochMs: 1_000,
                payload: { protocol: 'ar-eye-hunter.v1', kind: 'director-shot-accepted', accepted: ownShot }
            }))
        );

        await waitForState(() => events.length > 0);
        expect(events).toEqual([{ protocol: 'ar-eye-hunter.v1', kind: 'director-combat-tick', shots: [ownShot], hits: [] }]);
        expect(arena.current?.remoteShots).toEqual([]);
    });

    it.each(
        [
            { kind: 'pickup', end: 'replacement' },
            { kind: 'pickup', end: 'network-end' }
        ] as const
    )('does not publish an accepted $kind snapshot after $end', async ({ kind, end }) => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const fixture = acceptedIntentFixture(kind, Date.now());
        await receiveDirectorSnapshot(fixture.snapshot);
        const eventStarted = Promise.withResolvers<void>();
        const eventDone = Promise.withResolvers<void>();
        const publishedSnapshots: ArenaSnapshot[] = [];
        onTestFinished(() => {
            mockMatch.publishSnapshot.mockReset();
        });
        mockMatch.publishEvent.mockImplementationOnce(async () => {
            eventStarted.resolve();
            await eventDone.promise;
            return { status: 'sent' };
        });
        mockMatch.publishSnapshot.mockImplementation(async (snapshot: ArenaSnapshot) => {
            publishedSnapshots.push(snapshot);
            return { status: 'sent' };
        });
        let completion: void | Promise<void>;
        await act(async () => {
            completion = config?.onIntent?.(createRallarGameEnvelope({
                protocol: 'ar-eye-hunter.v1',
                kind: 'intent',
                roomRef: { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' },
                senderId: 'peer-1',
                senderGenerationId: 'generation-' + ('peer-1'),
                seq: 1,
                directorEpoch: 1,
                sentAtEpochMs: fixture.nowEpochMs,
                payload: fixture.message
            }));
            await eventStarted.promise;
        });
        if (end === 'replacement') {
            mockRallar.rooms.createAndSwitch.mockResolvedValue({ group: { groupId: 'arena-2' } });
            mockRallar.rooms.refresh.mockResolvedValue({ rooms: [], currentRoomId: 'arena-2' });
            await act(async () => arena.current?.createArenaRoom());
        }
        else {
            await emitAuthState({ authenticated: false, reason: 'expired' });
        }
        await act(async () => {
            eventDone.resolve();
            await completion;
        });
        expect(publishedSnapshots.map((snapshot) => snapshot.roomId)).toEqual([]);
    });

    it.each(['current', 'expired', 'reappointed'] as const)('revalidates director authority after a deferred start permission (%s)', async (change) => {
        let status = localDirectorMatchStatus();
        mockMatch.status.mockImplementation(() => status);
        const waiting = Promise.withResolvers<void>();
        const resume = Promise.withResolvers<void>();
        const accepted: boolean[] = [];
        const input: ArenaMatchRuntimeInput = {
            acceptRematchIntent: async () => {},
            nowMs: Date.now,
            nowMonotonicMs: Date.now,
            timers: createDefaultTimers(),
            ...createSettledArenaOfferState(),
            arenaMatchRef: { current: undefined },
            ...createLiveArenaSnapshotFixture(undefined),
            roomIdRef: { current: 'arena-1' },
            isCurrentNetworkGeneration: () => true,
            acceptDirectorOutput: () => {},
            acceptPeerShot: () => {},
            acceptMatchStartIntent: async (_intent, isCurrent) => {
                waiting.resolve();
                await resume.promise;
                accepted.push(isCurrent());
            },
            acceptMotionMessage: () => {},
            acceptPickup: () => {},
            acceptPlayerHit: () => {},
            runBestEffortNetworkTask: (task) => void task(),
            countPlayerHitRefusal: () => {},
            setActiveEvent: () => {},
            setRemoteEvents: () => {}
        };
        input.arenaMatchRef.current = createArenaMatchRuntime(input, 1, 'arena-1').match;
        const completion = acceptArenaMatchIntent(
            { input, generation: 1, heldPlaces: new ArenaHeldPlaces() },
            createRallarGameEnvelope({
                protocol: 'ar-eye-hunter.v1',
                kind: 'intent',
                roomRef: { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' },
                senderId: session.sessionId,
                senderGenerationId: 'generation-local',
                seq: 1,
                directorEpoch: 1,
                sentAtEpochMs: Date.now(),
                payload: {
                    protocol: 'ar-eye-hunter.v1',
                    kind: 'match-start-intent',
                    intent: { matchId: 'scheduled', directorSessionId: session.sessionId, durationMs: 60000, sentAtEpochMs: Date.now() }
                }
            })
        );
        await waiting.promise;
        if (change === 'expired') {
            status = { ...status, directorIsFresh: false };
        }
        if (change === 'reappointed') {
            status = { ...status, directorEpoch: 2 };
        }
        resume.resolve();
        await completion;
        expect(accepted).toEqual([change === 'current']);
    });

    it('fences accepted pickup continuation when its network ends with its match still installed', async () => {
        const fixture = acceptedIntentFixture('pickup', Date.now());
        const eventDone = Promise.withResolvers<void>();
        const eventStarted = Promise.withResolvers<void>();
        const publishedSnapshots: string[] = [];
        let networkEnabled = true;
        onTestFinished(() => {
            mockMatch.publishSnapshot.mockReset();
        });
        mockMatch.publishEvent.mockImplementationOnce(async () => {
            eventStarted.resolve();
            await eventDone.promise;
            return { status: 'sent' };
        });
        mockMatch.publishSnapshot.mockImplementation(async (snapshot: ArenaSnapshot) => {
            publishedSnapshots.push(snapshot.roomId ?? '');
            return { status: 'sent' };
        });
        const input: ArenaMatchRuntimeInput = {
            acceptRematchIntent: async () => {},
            nowMs: () => fixture.nowEpochMs,
            nowMonotonicMs: () => fixture.nowEpochMs,
            timers: createDefaultTimers(),
            ...createArenaOfferState(),
            arenaMatchRef: { current: undefined },
            ...createLiveArenaSnapshotFixture(fixture.snapshot),
            roomIdRef: { current: 'arena-1' },
            isCurrentNetworkGeneration: () => networkEnabled,
            acceptDirectorOutput: () => {},
            acceptPeerShot: () => {},
            acceptMatchStartIntent: async () => {},
            acceptMotionMessage: () => {},
            acceptPickup: () => {},
            acceptPlayerHit: () => {},
            runBestEffortNetworkTask: (task) => void task(),
            countPlayerHitRefusal: () => {},
            setActiveEvent: () => {},
            setRemoteEvents: () => {}
        };
        input.arenaMatchRef.current = createArenaMatchRuntime(input, 1, 'arena-1').match;
        const completion = acceptArenaMatchIntent(
            { input, generation: 1, heldPlaces: new ArenaHeldPlaces() },
            createRallarGameEnvelope({
                protocol: 'ar-eye-hunter.v1',
                kind: 'intent',
                roomRef: { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' },
                senderId: 'peer-1',
                senderGenerationId: 'generation-' + ('peer-1'),
                seq: 1,
                directorEpoch: 1,
                sentAtEpochMs: fixture.nowEpochMs,
                payload: fixture.message
            })
        );
        await eventStarted.promise;
        networkEnabled = false;
        eventDone.resolve();
        await completion;
        expect(publishedSnapshots).toEqual([]);
    });

    it.each(['snapshot', 'hit', 'pickup'] as const)('keeps deferred and late %s publication out of a replacement runtime', async (kind) => {
        const fixture = acceptedIntentFixture(kind === 'snapshot' ? 'hit' : kind, Date.now());
        let networkEnabled = true;
        let activeEvent = fixture.snapshot.activeEvent;
        let events = fixture.snapshot.events;
        const live = createLiveArenaSnapshotFixture(fixture.snapshot);
        const pendingActiveEvents: SetStateAction<typeof activeEvent>[] = [];
        const pendingEvents: SetStateAction<typeof events>[] = [];
        const input: ArenaMatchRuntimeInput = {
            acceptRematchIntent: async () => {},
            nowMs: () => fixture.nowEpochMs,
            nowMonotonicMs: () => fixture.nowEpochMs,
            timers: createDefaultTimers(),
            ...createArenaOfferState(),
            arenaMatchRef: { current: undefined },
            ...live,
            roomIdRef: { current: 'arena-1' },
            isCurrentNetworkGeneration: () => networkEnabled,
            acceptDirectorOutput: () => {},
            acceptPeerShot: () => {},
            acceptMatchStartIntent: async () => {},
            acceptMotionMessage: () => {},
            acceptPickup: () => {},
            acceptPlayerHit: () => {},
            runBestEffortNetworkTask: (task) => void task(),
            countPlayerHitRefusal: () => {},
            setActiveEvent: (update) => pendingActiveEvents.push(update),
            setRemoteEvents: (update) => pendingEvents.push(update)
        };
        input.arenaMatchRef.current = createArenaMatchRuntime(input, 1, 'arena-1').match;
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        if (!config?.onSnapshot || !config.onIntent) {
            throw new Error('The arena runtime did not install its incoming callbacks.');
        }
        const deliver = async () => {
            if (kind === 'snapshot') {
                const event: ArenaEvent = {
                    id: 'previous-room-event',
                    kind: 'spawn-eye',
                    source: 'director',
                    startsAtEpochMs: fixture.nowEpochMs,
                    expiresAtEpochMs: fixture.nowEpochMs + 4000,
                    revision: fixture.snapshot.revision
                };
                await config.onSnapshot?.(
                    createRallarGameEnvelope({
                        protocol: 'ar-eye-hunter.v1',
                        kind: 'snapshot',
                        roomRef: { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' },
                        senderId: 'peer-1',
                        senderGenerationId: 'generation-' + ('peer-1'),
                        seq: 1,
                        directorEpoch: 1,
                        sentAtEpochMs: fixture.nowEpochMs,
                        payload: { ...fixture.snapshot, activeEvent: event, events: [event] }
                    })
                );
            }
            else {
                await config.onIntent?.(
                    createRallarGameEnvelope({
                        protocol: 'ar-eye-hunter.v1',
                        kind: 'intent',
                        roomRef: { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' },
                        senderId: 'peer-1',
                        senderGenerationId: 'generation-' + ('peer-1'),
                        seq: 1,
                        directorEpoch: 1,
                        sentAtEpochMs: fixture.nowEpochMs,
                        payload: fixture.message
                    })
                );
            }
        };
        await deliver();
        networkEnabled = false;
        const replacement = toArenaSnapshot(createInitialArenaState(12, fixture.nowEpochMs), 'replacement', fixture.nowEpochMs);
        activeEvent = undefined;
        events = [];
        live.setArenaSnapshot(replacement);
        input.roomIdRef.current = 'replacement';
        await deliver();
        for (const update of pendingActiveEvents) {
            activeEvent = typeof update === 'function' ? update(activeEvent) : update;
        }
        for (const update of pendingEvents) {
            events = typeof update === 'function' ? update(events) : update;
        }
        expect(input.arenaSnapshotRef.current).toBe(replacement);
        expect(activeEvent).toBeUndefined();
        expect(events).toEqual([]);
    });
});

function localDirectorMatchStatus(): RallarGameMatchStatus {
    return {
        phase: 'active',
        protocol: 'ar-eye-hunter.v1',
        topicId: 'room.ar-eye-hunter.director',
        roomId: 'arena-1',
        localPeerId: session.sessionId,
        directorPeerId: session.sessionId,
        directorEpoch: 1,
        directorIsFresh: true,
        directorAuthority: 'active',
        egress: { reliable: 'ready', realtime: 'empty' },
        recovery: { status: 'idle' },
        started: true,
        stopped: false,
        updatedAtEpochMs: 2
    };
}

function acceptedIntentFixture(kind: 'hit' | 'pickup', nowEpochMs: number, peerId = 'peer-1'): AcceptedIntentFixture {
    const initial = spawnWeaponPickup(createInitialArenaState(44, nowEpochMs), nowEpochMs, 'audit-pea-shooter');
    const pickup = initial.pickups[0];
    const player: PlayerPose = {
        sessionId: peerId,
        username: 'peer',
        color: '#00ffaa',
        position: kind === 'pickup' ? pickup.position : [0, 1.72, 0],
        rotation: [0, 0, 0],
        vitals: createInitialVitalsState(),
        score: 0,
        seq: 1,
        sentAtEpochMs: nowEpochMs
    };
    const state = upsertPlayerPose(upsertPlayerPose(initial, player, nowEpochMs), {
        ...player,
        sessionId: 'target',
        position: [0, 1.72, 9]
    }, nowEpochMs);
    const message: GameRealtimeMessage = kind === 'pickup'
        ? {
            protocol: 'ar-eye-hunter.v1',
            kind: 'pickup-intent',
            intent: { pickupId: pickup.id, sessionId: peerId, position: pickup.position, seq: 1, sentAtEpochMs: nowEpochMs }
        }
        : {
            protocol: 'ar-eye-hunter.v1',
            kind: 'player-hit-intent',
            intent: {
                shot: {
                    sessionId: peerId,
                    username: 'peer',
                    color: '#00ffaa',
                    origin: [0, 1.72, 0],
                    direction: [0, 0, 1],
                    seq: 1,
                    sentAtEpochMs: nowEpochMs,
                    weaponKind: 'pulse-rifle' as const
                },
                targetSessionId: 'target',
                predictedImpact: [0, 1.72, 9],
                sentAtEpochMs: nowEpochMs
            }
        };
    return { nowEpochMs, snapshot: toArenaSnapshot(state, 'arena-1', nowEpochMs), message };
}

function peerShotMessage(roomRef: GroupRef | undefined) {
    return {
        protocol: 'ar-eye-hunter.v1' as const,
        kind: 'director-shot-accepted' as const,
        roomRef,
        accepted: {
            shot: {
                sessionId: 'peer-1',
                username: 'peer',
                color: '#00ffaa',
                origin: [0, 2, 0] as const,
                direction: [0, 0, 1] as const,
                seq: 1,
                sentAtEpochMs: 1000,
                weaponKind: 'pulse-rifle' as const
            },
            hit: true,
            targetId: 'eye-1',
            impact: [0, 2, 4] as const,
            scoreDelta: 120,
            combo: 2,
            multiplier: 1,
            overdrive: 20,
            revision: 3,
            acceptedAtEpochMs: 1000
        }
    };
}

/** A director event that would replace whatever headline the arena shows. */
function spawnEyeEvent(nowEpochMs: number): ArenaEvent {
    return {
        id: `spawn-eye:${nowEpochMs}`,
        kind: 'spawn-eye',
        source: 'director',
        startsAtEpochMs: nowEpochMs,
        expiresAtEpochMs: nowEpochMs + 2_800,
        revision: 2
    };
}

function directorEnvelope<T>(kind: 'snapshot' | 'event', payload: T) {
    return createRallarGameEnvelope({
        protocol: 'ar-eye-hunter.v1',
        kind,
        roomRef: arenaRoomRef,
        senderId: 'director-session',
        senderGenerationId: 'generation-' + ('director-session'),
        seq: 1,
        directorEpoch: 1,
        sentAtEpochMs: Date.now(),
        payload
    });
}

/** An intent the given session's page sent this page as the room's director. */
function intentEnvelope(senderId: string, payload: GameRealtimeMessage) {
    return createRallarGameEnvelope({
        protocol: 'ar-eye-hunter.v1',
        kind: 'intent',
        roomRef: arenaRoomRef,
        senderId,
        senderGenerationId: `generation-${senderId}`,
        seq: 1,
        directorEpoch: 1,
        sentAtEpochMs: Date.now(),
        payload
    });
}

function remoteDirectorMatchStatus(): RallarGameMatchStatus {
    return { ...localDirectorMatchStatus(), directorPeerId: 'director-session' };
}

function pickupSnapshotFixture(nowEpochMs: number): PickupSnapshotFixture {
    const snapshot = toArenaSnapshot(
        spawnWeaponPickup(createInitialArenaState(44, nowEpochMs), nowEpochMs, 'audit-pea-shooter'),
        'arena-1',
        nowEpochMs
    );
    const pickup = snapshot.pickups[0];
    return {
        snapshot,
        pickup,
        intent: { pickupId: pickup.id, sessionId: 'unset', position: pickup.position, seq: 1, sentAtEpochMs: 0 }
    };
}

async function receiveDirectorSnapshot(snapshot: ArenaSnapshot): Promise<void> {
    const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
    if (!config?.onSnapshot) {
        throw new Error('Connected arena must register the director snapshot receiver.');
    }
    await act(async () => config.onSnapshot?.(directorEnvelope('snapshot', snapshot)));
}

/** A page's offer answers and the state recovery its new director runs over them. */
function createArenaOfferState(): Pick<ArenaMatchRuntimeInput, 'offerAnswers' | 'stateRecovery'> {
    const offerAnswers = new ArenaDirectorOfferAnswers();
    return { offerAnswers, stateRecovery: new ArenaDirectorStateRecovery({ timers: createDefaultTimers(), answers: offerAnswers }) };
}

/** The offer state of a director page that already took its players' arena, so it holds nothing back. */
function createSettledArenaOfferState(): Pick<ArenaMatchRuntimeInput, 'offerAnswers' | 'stateRecovery'> {
    return {
        offerAnswers: new ArenaDirectorOfferAnswers(),
        stateRecovery: { attach: () => {}, observe: () => {}, holds: () => false, waitForRelease: async () => true }
    };
}
