// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    freshDirectorStatus,
    mockAi,
    mockMatch,
    mockRallar,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

import type { ArenaSnapshot, Vec3Tuple } from '@ar-eye-hunter/arena-contracts.ts';
import { EMPTY_INPUT } from '@ar-eye-hunter/arena-player-state.ts';
import { createInitialArenaState, PICKUP_TTL_MS, spawnWeaponPickup, toArenaSnapshot, upsertPlayerPose } from '@ar-eye-hunter/simulation.ts';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { createRallarGameEnvelope } from '@shared-web/game/mod.ts';
import { createAiDirectorMockProvider } from '../../../apps/ar-eye-hunter-v1/src/game/ai-director.ts';
import { createDefaultArenaAudioSettings } from '../../../apps/ar-eye-hunter-v1/src/game/arena-audio.ts';
import type { GameRealtimeMessage, PlayerPose } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { createDefaultArenaPageClock } from '../../../apps/ar-eye-hunter-v1/src/game/arena-page-clock.ts';
import { ARENA_ROOM_SCOPE } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/arena-room-entry.ts';
import { createDefaultMobileControlSettings } from '../../../apps/ar-eye-hunter-v1/src/game/mobile-input.ts';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import type { ArenaSceneClock, BabylonArenaProps } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-contracts.ts';
import { ArenaSceneRuntime } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-runtime.ts';
import { runFrame } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-step.ts';
import { toArenaSceneClock } from '../../../apps/ar-eye-hunter-v1/src/game/scene/to-arena-scene-clock.ts';
import { ArenaTournamentClient } from '../../../apps/ar-eye-hunter-v1/src/game/tournament/arena-tournament-client.ts';
import { compareTestDeadline } from '../shared-web/compare-test-deadline.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';
import { createPlayingTournament } from './playing-tournament-fixture.ts';

type ArenaMatchConfig = Parameters<typeof createArenaRallarGameMatch>[0];

const ATTACKER = 'peer-b';
const TARGET = 'peer-1';
const SERVER_START_EPOCH_MS = 1_800_000_000_000;
const DEVICE_AHEAD_MS = [10_000, -10_000];
const FRAME_MS = 16;
const POSE_INTERVAL_MS = 50;
/** The stand a closer reading can cause, and one after the server's own clock was set back. */
const STAND_MS = [450, 20_000];

const arena = new ArenaRuntimeTestHarness();
const page = { serverEpochMs: 0, monotonicMs: 0, deviceAheadMs: 0, readsServer: true };
const engines: NullEngine[] = [];

beforeEach(() => {
    Object.assign(page, { serverEpochMs: SERVER_START_EPOCH_MS, monotonicMs: 5_000, deviceAheadMs: 0, readsServer: true });
    vi.spyOn(Date, 'now').mockImplementation(() => page.serverEpochMs + page.deviceAheadMs);
    vi.spyOn(performance, 'now').mockImplementation(() => page.monotonicMs);
    // The room's players hold leases by the server's time.
    arena.reset();
    mockRallar.deadlineAfter.mockImplementation((durationMs) => page.readsServer ? page.serverEpochMs + durationMs : undefined);
    mockRallar.compareDeadline.mockImplementation((deadlineEpochMs) =>
        page.readsServer ? compareTestDeadline(() => page.serverEpochMs)(deadlineEpochMs) : 'unavailable'
    );
    arena.clock = createDefaultArenaPageClock(mockRallar);
});

afterEach(async () => {
    engines.splice(0).forEach((engine) => engine.dispose());
    mockMatch.sendInput.mockReset();
    mockMatch.sendIntent.mockReset();
    await arena.dispose();
});

describe('a page whose device clock is wrong', () => {
    it.each(DEVICE_AHEAD_MS)('counts a hit another player dated by the server while it directs %d ms ahead', async (deviceAheadMs) => {
        page.deviceAheadMs = deviceAheadMs;
        const config = await mountDirector();
        const target = readPlayer(TARGET)!;
        const [x, y, z] = target.position;
        const shot = {
            sessionId: ATTACKER,
            username: ATTACKER,
            color: '#00ffaa',
            origin: [x, y, z - 2],
            direction: [0, 0, 1],
            weaponKind: 'pulse-rifle',
            seq: 1,
            sentAtEpochMs: page.serverEpochMs
        } as const;
        await act(async () =>
            config.onIntent?.(toEnvelope('intent', {
                protocol: 'ar-eye-hunter.v1',
                kind: 'player-hit-intent',
                intent: { shot, targetSessionId: TARGET, predictedImpact: target.position, sentAtEpochMs: page.serverEpochMs }
            }))
        );
        expect(readPlayer(TARGET)?.vitals.health).toBeLessThan(target.vitals.health);
    });

    it.each(DEVICE_AHEAD_MS)('starts a match of its minute by the server while its device is %d ms ahead', async (deviceAheadMs) => {
        page.deviceAheadMs = deviceAheadMs;
        const config = await mountDirector();
        mockMatch.sendIntent.mockImplementation(async (payload) => {
            await config.onIntent?.(toEnvelope('intent', payload, session.sessionId));
            return { status: 'sent', transport: 'local' };
        });
        await act(async () => arena.current?.startArenaMatch(60_000));
        expect(arena.current?.arenaSnapshot?.match).toMatchObject({
            status: 'active',
            startedAtEpochMs: page.serverEpochMs,
            endsAtEpochMs: page.serverEpochMs + 60_000
        });
    });

    it.each(DEVICE_AHEAD_MS)('dates by the server everything it sends of its player, %d ms ahead', async (deviceAheadMs) => {
        page.deviceAheadMs = deviceAheadMs;
        mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorPeerId: 'director-session', directorIsFresh: true });
        const config = await mountGuest();
        const initial = createInitialArenaState(44, page.serverEpochMs);
        const spawn: Vec3Tuple = initial.layout.spawnPoints[0];
        const [pickup] = spawnWeaponPickup(initial, page.serverEpochMs).pickups;
        const snapshot = toArenaSnapshot({ ...initial, pickups: [{ ...pickup, position: spawn }] }, 'arena-1', page.serverEpochMs);
        await act(async () => config.onSnapshot?.(toEnvelope('snapshot', snapshot, 'director-session')));
        const { sendPose, sendShot, sendPlayerHit, sendPickupIntent, getArenaSnapshot } = arena.current!;
        const inFront = { ...createPlayerPoseFixture(ATTACKER, 1, page.serverEpochMs), position: [spawn[0], spawn[1], spawn[2] + 2] } as const;
        playFrame(createScene('arena-1'), { fire: true }, {
            networkEnabled: true,
            remotePlayers: new Map([[ATTACKER, { pose: inFront, lastSeenMonotonicMs: page.monotonicMs }]]),
            getArenaSnapshot,
            onLocalPose: sendPose,
            onLocalShot: sendShot,
            onPlayerHitIntent: sendPlayerHit,
            onPickupIntent: sendPickupIntent
        });
        await waitForState(() => mockMatch.sendInput.mock.calls.length === 1 && mockMatch.sendIntent.mock.calls.length === 3);
        const sentAtEpochMs = page.serverEpochMs;
        expect(mockMatch.sendInput.mock.calls[0][0]).toMatchObject({ kind: 'player-pose-intent', pose: { sentAtEpochMs } });
        expect(mockMatch.sendIntent.mock.calls.map(([message]) => message)).toMatchObject([
            { kind: 'player-hit-intent', intent: { sentAtEpochMs, shot: { sentAtEpochMs } } },
            { kind: 'director-shot-accepted', accepted: { shot: { sentAtEpochMs } } },
            { kind: 'pickup-intent', intent: { sentAtEpochMs } }
        ]);
    });

    it.each(DEVICE_AHEAD_MS)('dates by the server what it hears of a player, %d ms ahead', async (deviceAheadMs) => {
        page.deviceAheadMs = deviceAheadMs;
        const config = await mountGuest();
        const snapshot = toArenaSnapshot(createInitialArenaState(44, page.serverEpochMs), 'arena-1', page.serverEpochMs);
        await act(async () => config.onSnapshot?.(toEnvelope('snapshot', snapshot, 'director-session')));
        await receivePoseFrame(config, createPlayerPoseFixture(ATTACKER, 2, page.serverEpochMs));
        expect(readPlayer(ATTACKER)?.updatedAtEpochMs).toBe(page.serverEpochMs);
    });

    it.each(DEVICE_AHEAD_MS)('starts an event of its director by the server, %d ms ahead', async (deviceAheadMs) => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        page.deviceAheadMs = deviceAheadMs;
        await mountDirector();
        const director = createAiDirectorMockProvider();
        mockAi.generateJson.mockImplementation((request) => director.generateJson(request));
        await act(async () => void vi.advanceTimersByTime(10_500));
        await waitForState(() => arena.current?.activeEvent?.source === 'ai');
        expect(arena.current?.activeEvent?.startsAtEpochMs).toBe(page.serverEpochMs);
    });

    it.each(DEVICE_AHEAD_MS)('shows a pickup for as long as it lies there by the server, %d ms ahead', async (deviceAheadMs) => {
        page.deviceAheadMs = deviceAheadMs;
        await mountGuest();
        const { state, ...tournament } = createPlayingTournament(page.serverEpochMs);
        const arenaState = spawnWeaponPickup(state.arena, page.serverEpochMs);
        const watched = {
            tournament: { tournament: { snapshot: { ...tournament, state: { ...state, arena: arenaState } }, sendControls: () => {} } },
            casual: { spectating: true, getArenaSnapshot: () => toArenaSnapshot(arenaState, 'arena-1', page.serverEpochMs) }
        };
        const scenes = Object.entries(watched).map(([mode, changed]) => ({ mode, changed, runtime: createScene('arena-1') }));
        for (const [elapsedMs, shown] of [[0, 1], [PICKUP_TTL_MS - 100, 1], [100, 0]]) {
            advance(elapsedMs);
            for (const { mode, changed, runtime } of scenes) {
                runFrame({ ...getSceneProps(runtime), ...changed, runtime });
                expect([mode, runtime.pickups.size]).toEqual([mode, shown]);
            }
        }
    });

    it('spaces its tournament controls by elapsed time when its device clock is set back', async () => {
        mockRallar.session.mockReturnValue({ ...session, clientId: session.sessionId });
        const roomRef = { ...ARENA_ROOM_SCOPE, groupId: arenaRoomRef.groupId };
        const snapshot = createPlayingTournament(page.serverEpochMs, roomRef);
        const applied = { status: 'applied', roomRef, reason: null, simulatedAtEpochMs: page.serverEpochMs, complete: false };
        const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) =>
            Response.json(options?.method === 'POST' ? applied : snapshot)
        );
        const client = ArenaTournamentClient.createBrowser(roomRef.groupId);
        await client.start();
        for (const deviceAheadMs of [0, -10_000]) {
            page.deviceAheadMs = deviceAheadMs;
            client.sendControls({ controls: EMPTY_INPUT, yaw: 0, pitch: 0 });
            await vi.waitFor(() => expect(client.getState().busy).toBe(false));
            advance(POSE_INTERVAL_MS);
        }
        client.stop();
        expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(2);
    });

    // The page reads the server for the first time as it connects; until then its match clock shows the device's time.
    it.each(DEVICE_AHEAD_MS)('fires and dashes at once after it did both in the preview %d ms ahead and joined', async (deviceAheadMs) => {
        page.deviceAheadMs = deviceAheadMs;
        page.readsServer = false;
        const connected = Promise.withResolvers<void>();
        const start = mockRallar.start.getMockImplementation()!;
        mockRallar.start.mockImplementation(async (...input) => {
            await connected.promise;
            page.readsServer = true;
            return await start(...input);
        });
        await arena.render();
        expect(arena.current).toMatchObject({ session, roomId: undefined });
        expect(arena.clock.nowMatchEpochMs()).toBe(page.serverEpochMs + deviceAheadMs);
        const preview = createScene(arena.current?.roomId);
        expect(playFrame(preview, { fire: true, dash: true })).toEqual({ fired: true, dashed: true });

        await act(async () => connected.resolve());
        await waitForState(() => arena.current?.connectionState === 'connected');
        expect(arena.current?.roomId).toBe('arena-1');
        const joined = createScene(arena.current?.roomId);
        expect(joined.clock.nowEpochMs()).toBe(page.serverEpochMs);
        expect(playFrame(joined, { fire: true, dash: true })).toEqual({ fired: true, dashed: true });
    });

    it.each(DEVICE_AHEAD_MS)('plays its preview on through the first server reading, %d ms ahead', (deviceAheadMs) => {
        page.deviceAheadMs = deviceAheadMs;
        page.readsServer = false;
        const preview = createScene(undefined);
        expect(playFrame(preview, { fire: true, dash: true })).toEqual({ fired: true, dashed: true });
        page.readsServer = true;
        expect(playFrame(preview, { fire: true, dash: true })).toEqual({ fired: false, dashed: false });
        advance(2_000);
        expect(playFrame(preview, { fire: true, dash: true })).toEqual({ fired: true, dashed: true });
    });
});

describe('a match clock that stands still', () => {
    it.each(STAND_MS)('sends a pose every 50 ms all the same, for %d ms', async (standMs) => {
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        const { sessionId: _, username: _name, color: _color, ...pose } = createPlayerPoseFixture(session.sessionId, 1, page.serverEpochMs);
        arena.current!.sendPose(pose);
        const heldEpochMs = setServerBehind(standMs);
        for (let elapsedMs = 0; elapsedMs < standMs; elapsedMs += POSE_INTERVAL_MS / 2) {
            advance(POSE_INTERVAL_MS / 2);
            arena.current!.sendPose(pose);
        }
        expect(arena.clock.nowMatchEpochMs()).toBe(heldEpochMs);
        await waitForState(() => mockMatch.sendPresence.mock.calls.length > 0);
        expect(mockMatch.sendPresence).toHaveBeenCalledTimes(1 + standMs / POSE_INTERVAL_MS);
    });

    it('publishes a player whose scene began again a second after their last pose, and nobody who fell silent', async () => {
        const config = await mountDirector();
        await receivePose(config, createPlayerPoseFixture(TARGET, 7, page.serverEpochMs));
        await receivePose(config, createPlayerPoseFixture(ATTACKER, 500, page.serverEpochMs));
        expect(getPublishedPoses()).toEqual([[TARGET, 7], [ATTACKER, 500]]);
        const heldEpochMs = setServerBehind(20_000);
        advance(1_001);
        await receivePose(config, createPlayerPoseFixture(ATTACKER, 1, heldEpochMs));
        expect(arena.clock.nowMatchEpochMs()).toBe(heldEpochMs);
        expect(getPublishedPoses()).toEqual([[ATTACKER, 1]]);
    });

    it.each(['director', 'player'] as const)('drops a player it has heard nothing of for ten seconds, last by a pose from the %s', async (from) => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        const config = await mountGuest();
        const heldEpochMs = setServerBehind(20_000);
        const pose = createPlayerPoseFixture(ATTACKER, 1, heldEpochMs);
        await act(async () =>
            from === 'director'
                ? config.onLive?.(toEnvelope('live', { protocol: 'ar-eye-hunter.v1', kind: 'director-pose-frame', poses: [pose] }))
                : config.onPresence?.(toEnvelope('presence', { protocol: 'ar-eye-hunter.v1', kind: 'player-pose', pose }))
        );
        for (const [elapsedMs, isListed] of [[10_000, true], [2_000, false]] as const) {
            advance(elapsedMs);
            await act(async () => void vi.advanceTimersByTime(2_000));
            expect(arena.current?.remotePlayers.has(ATTACKER)).toBe(isListed);
        }
        expect(arena.clock.nowMatchEpochMs()).toBe(heldEpochMs);
    });

    it('draws another player where they go', async () => {
        const config = await mountGuest();
        const runtime = createScene('arena-1');
        const heldEpochMs = setServerBehind(450);
        const drawn: number[] = [];
        for (let seq = 1; seq <= 5; seq += 1) {
            await receivePoseFrame(config, createPlayerPoseFixture(ATTACKER, seq, heldEpochMs));
            playFrame(runtime, {}, { remotePlayers: arena.current!.remotePlayers });
            drawn.push(runtime.avatars.get(ATTACKER)!.root.position.x);
            advance(POSE_INTERVAL_MS);
        }
        expect(arena.clock.nowMatchEpochMs()).toBe(heldEpochMs);
        // Drawn 75 ms late, so between the poses heard before.
        expect(drawn.at(-1)).toBeGreaterThan(2);
        expect(drawn.at(-1)).toBeLessThan(5);
    });

    it('does not hold the player or the speed the page states of them', () => {
        const matchEpochMs = page.serverEpochMs;
        const poses: Pick<PlayerPose, 'velocity'>[] = [];
        const runtime = createScene('arena-1', { nowEpochMs: () => matchEpochMs }, { networkEnabled: true, onLocalPose: (pose) => poses.push(pose) });
        const from = runtime.localPlayer.position;
        for (let frame = 0; frame < 20; frame += 1) {
            playFrame(runtime, { moveZ: 1 });
        }
        const [x, , z] = runtime.localPlayer.position;
        expect(Math.hypot(x - from[0], z - from[2])).toBeGreaterThan(0.5);
        const speed = Math.hypot(...runtime.localPlayer.velocity);
        expect(speed).toBeGreaterThan(5);
        expect(Math.hypot(...poses.at(-1)!.velocity!)).toBeGreaterThan(speed / 2);
    });
});

function advance(elapsedMs: number): void {
    page.serverEpochMs += elapsedMs;
    page.monotonicMs += elapsedMs;
}

/**
 * The server's clock is set back and the device's with it, so the match clock stands still for as long; returns the
 * time it holds.
 */
function setServerBehind(byMs: number): number {
    const heldEpochMs = arena.clock.nowMatchEpochMs();
    page.serverEpochMs -= byMs;
    expect(arena.clock.nowMatchEpochMs()).toBe(heldEpochMs);
    return heldEpochMs;
}

async function mountGuest(): Promise<ArenaMatchConfig> {
    await arena.render();
    await waitForState(() => arena.current?.connectionState === 'connected');
    return vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)![0];
}

async function receivePoseFrame(config: ArenaMatchConfig, pose: PlayerPose): Promise<void> {
    await act(async () => config.onLive?.(toEnvelope('live', { protocol: 'ar-eye-hunter.v1', kind: 'director-pose-frame', poses: [pose] })));
}

async function receivePose(config: ArenaMatchConfig, pose: PlayerPose): Promise<void> {
    const payload = { protocol: 'ar-eye-hunter.v1', kind: 'player-pose-intent', pose } as const;
    await act(async () => config.onInput?.(toEnvelope('input', payload, pose.sessionId)));
}

/** The players and their seq in the pose frame the director published last. */
function getPublishedPoses() {
    const [frame] = mockMatch.publishLive.mock.calls.at(-1)!;
    return frame.kind === 'director-pose-frame' ? frame.poses.map((pose) => [pose.sessionId, pose.seq]) : [];
}

async function mountDirector(): Promise<ArenaMatchConfig> {
    mockRallar.director.status.mockReturnValue(freshDirectorStatus());
    mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorPeerId: session.sessionId, directorIsFresh: true });
    await arena.render();
    await waitForState(() => arena.current?.connectionState === 'connected');
    const initial = [ATTACKER, TARGET].reduce(
        (state, sessionId) => upsertPlayerPose(state, createPlayerPoseFixture(sessionId, 0, page.serverEpochMs), page.serverEpochMs),
        createInitialArenaState(44, page.serverEpochMs)
    );
    await act(async () => void arena.current!.publishArenaSnapshot(toArenaSnapshot(initial, 'arena-1', page.serverEpochMs), undefined));
    return vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)![0];
}

function readPlayer(sessionId: string) {
    return arena.current?.getArenaSnapshot()?.players.find((player) => player.sessionId === sessionId);
}

function toEnvelope<TPayload extends GameRealtimeMessage | ArenaSnapshot>(
    kind: 'input' | 'intent' | 'live' | 'presence' | 'snapshot',
    payload: TPayload,
    senderId = ATTACKER
) {
    return createRallarGameEnvelope({
        protocol: 'ar-eye-hunter.v1',
        kind,
        roomRef: arenaRoomRef,
        senderId,
        senderGenerationId: `generation-${senderId}`,
        seq: 1,
        directorEpoch: 1,
        sentAtEpochMs: page.serverEpochMs,
        payload
    });
}

/** One drawn frame with the given controls held, and whether the player fired and dashed in it. */
function playFrame(
    runtime: ArenaSceneRuntime,
    controls: Partial<ArenaSceneRuntime['input']>,
    changed: Partial<BabylonArenaProps> = {}
): Readonly<{ fired: boolean; dashed: boolean; }> {
    advance(FRAME_MS);
    const before = { shots: runtime.shotSeqRef.current, dashUntil: runtime.localPlayer.dashUntilEpochMs };
    Object.assign(runtime.input, { fire: false, dash: false, moveZ: 0 }, controls);
    runFrame({ ...getSceneProps(runtime), ...changed, runtime });
    const { dashUntilEpochMs } = runtime.localPlayer;
    return {
        fired: runtime.shotSeqRef.current > before.shots,
        dashed: dashUntilEpochMs !== undefined && dashUntilEpochMs !== before.dashUntil
    };
}

const sceneProps = new WeakMap<ArenaSceneRuntime, BabylonArenaProps>();

function getSceneProps(runtime: ArenaSceneRuntime): BabylonArenaProps {
    return sceneProps.get(runtime)!;
}

/** The scene as `BabylonArena` starts it for the page's room. */
function createScene(
    roomId: string | undefined,
    clock: Partial<ArenaSceneClock> = {},
    changed: Partial<BabylonArenaProps> = {}
): ArenaSceneRuntime {
    vi.mocked(vi.spyOn(HTMLCanvasElement.prototype, 'getContext'), { partial: true }).mockReturnValue({
        clearRect: () => {},
        fillRect: () => {},
        strokeRect: () => {},
        fillText: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        stroke: () => {}
    });
    const engine = new NullEngine();
    engines.push(engine);
    const props = { ...createSceneProps(roomId), ...changed };
    const runtime = new ArenaSceneRuntime({
        canvas: document.createElement('canvas'),
        engine,
        props: { current: props },
        mobileSettings: createDefaultMobileControlSettings(),
        audioSettings: createDefaultArenaAudioSettings(),
        clock: { ...toArenaSceneClock({ page: arena.clock, roomId, compareDeadline: mockRallar.compareDeadline }), ...clock },
        tabStorage: sessionStorage
    });
    sceneProps.set(runtime, props);
    return runtime;
}

function createSceneProps(roomId: string | undefined): BabylonArenaProps {
    return {
        localSessionId: session.sessionId,
        localUsername: session.username,
        localColor: '#00ff88',
        roomId,
        roomReady: roomId !== undefined,
        rejoining: false,
        networkEnabled: false,
        spectating: false,
        authority: { roomId, sessionId: undefined, epoch: undefined, local: false, fresh: false, freshUntilEpochMs: 0 },
        linkState: { tone: 'live', label: 'Live', detail: '', playerCount: 1, actionNeeded: false },
        presenceNotices: [],
        remotePlayers: new Map(),
        remoteShots: [],
        remotePlayerHits: [],
        remoteEvents: [],
        getArenaSnapshot: () => undefined,
        onLocalPose: () => {},
        onLocalShot: () => {},
        onPlayerHitIntent: () => {},
        onPickupIntent: () => {},
        onLocalCombatChange: () => {},
        onLocalPlayerChange: () => {},
        onArenaSnapshot: () => false
    };
}
