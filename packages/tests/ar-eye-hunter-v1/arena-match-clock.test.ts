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

import type { ArenaMatchState, ArenaRecentTotals, ArenaSimulationState, ArenaSnapshot, Vec3Tuple } from '@ar-eye-hunter/arena-contracts.ts';
import { startArenaMatch } from '@ar-eye-hunter/arena-match.ts';
import { EMPTY_INPUT } from '@ar-eye-hunter/arena-player-state.ts';
import {
    createInitialArenaState,
    hydrateArenaSnapshot,
    PICKUP_TTL_MS,
    PLAYER_RESPAWN_MS,
    spawnWeaponPickup,
    toArenaSnapshot,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';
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
const MATCH_MS = 60_000;
const DIRECTOR_DEVICES = [{ first: 0, second: 10_000 }, { first: 0, second: -10_000 }, { first: 10_000, second: -10_000 }];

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
    sessionStorage.clear();
    engines.splice(0).forEach((engine) => engine.dispose());
    mockMatch.sendInput.mockReset();
    mockMatch.sendIntent.mockReset();
    await arena.dispose();
});

describe('a page whose device clock is wrong', () => {
    it.each(DEVICE_AHEAD_MS)('counts a hit another player dated by the server while it directs %d ms ahead', async (deviceAheadMs) => {
        page.deviceAheadMs = deviceAheadMs;
        const config = await mountDirector();
        const health = readPlayer(TARGET)!.vitals.health;
        await receiveHit(config, { seq: 1, ageMs: 0 });
        expect(readPlayer(TARGET)?.vitals.health).toBeLessThan(health);
        expect(arena.current?.playerHitRefusals).toEqual({});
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

    it.each(DEVICE_AHEAD_MS)('has the director\'s election read the server\'s time while its device is %d ms ahead', async (deviceAheadMs) => {
        page.deviceAheadMs = deviceAheadMs;
        const config = await mountDirector();
        expect(config.nowEpochMs()).toBe(page.serverEpochMs);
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

    it.each(DEVICE_AHEAD_MS)('keeps a player another director\'s page put out for the rest of the rule\'s time, %d ms ahead', async (deviceAheadMs) => {
        page.deviceAheadMs = deviceAheadMs;
        const present = upsertPlayerPose(
            createInitialArenaState(44, page.serverEpochMs),
            createPlayerPoseFixture(TARGET, 0, page.serverEpochMs),
            page.serverEpochMs
        );
        const deadUntilEpochMs = page.serverEpochMs + PLAYER_RESPAWN_MS;
        const players = present.players.map((player) => ({ ...player, vitals: { ...player.vitals, health: 0, deadUntilEpochMs } }));
        await mountDirector({ ...present, players });
        const runtime = createConnectedScene();
        for (const [elapsedMs, back] of [[0, false], [PLAYER_RESPAWN_MS - 100, false], [100, true]] as const) {
            advance(elapsedMs);
            await drawFrame(runtime);
            expect(runtime.arenaState.players.find(({ sessionId }) => sessionId === TARGET)!.vitals.health > 0).toBe(back);
        }
    });

    it('spaces its tournament controls by elapsed time when its device clock is set back', async () => {
        mockRallar.session.mockReturnValue({ ...session, clientId: session.sessionId });
        const roomRef = { ...ARENA_ROOM_SCOPE, groupId: arenaRoomRef.groupId };
        const snapshot = createPlayingTournament(page.serverEpochMs, roomRef);
        const applied = { status: 'applied', roomRef, reason: null, simulatedAtEpochMs: page.serverEpochMs, complete: false };
        const receivedPitches: number[] = [];
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => {
            if (options?.method !== 'POST') {
                return Response.json(snapshot);
            }
            receivedPitches.push(JSON.parse(String(options.body)).pitch);
            return Response.json(applied);
        });
        const client = ArenaTournamentClient.createBrowser(roomRef.groupId);
        await client.start();
        for (const [deviceAheadMs, pitch] of [[0, 0.25], [-10_000, 0.5]]) {
            page.deviceAheadMs = deviceAheadMs;
            client.sendControls({ controls: EMPTY_INPUT, yaw: 0, pitch });
            await vi.waitFor(() => expect(client.getState().busy).toBe(false));
            advance(POSE_INTERVAL_MS);
        }
        client.stop();
        expect(receivedPitches).toEqual([0.25, 0.5]);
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

describe('a match two pages direct in turn, their devices 10 s off the server to either side', () => {
    it.each(DIRECTOR_DEVICES)('counts a returning player from their totals at its start: $first, then $second ms', async (devices) => {
        await startMatchAwaitingTarget(devices.first);
        advance(3_000);
        const next = await takeOver(devices.second);
        // The player had 100 points as the match started, and has scored twice since.
        await receiveTargetPose(next.config, {
            score: 160,
            recentTotals: [[20_000, 80], [5_000, 100], [2_000, 130], [500, 160]].map(([agoMs, score]) => ({ agoMs, score, kills: 0, deaths: 0 }))
        });
        expect(readMatch().baseline[TARGET]).toMatchObject({ score: 100 });

        advance(MATCH_MS);
        await drawFrame(next.scene);
        expect(readMatch().status).toBe('complete');
        expect(readMatch().results).toContainEqual(expect.objectContaining({ sessionId: TARGET, scoreDelta: 60 }));
    });

    it.each(DIRECTOR_DEVICES.flatMap((devices) => [
        { ...devices, leftBeforeEndMs: 15_000, scoreDelta: 60 },
        { ...devices, leftBeforeEndMs: 25_000, scoreDelta: 0 }
    ]))('keeps the score of a player who left $leftBeforeEndMs ms before its end as $scoreDelta: $first, then $second ms', async (run) => {
        await startMatchAwaitingTarget(run.first);
        const next = await takeOver(run.second);
        advance(MATCH_MS - run.leftBeforeEndMs);
        await receiveTargetPose(next.config, { score: 160, recentTotals: [{ agoMs: MATCH_MS, score: 100, kills: 0, deaths: 0 }] });
        await drawFrame(next.scene);
        const room = mockRallar.rooms.state();
        const { currentRoom } = room;
        const left = {
            ...room,
            currentRoom: { ...currentRoom, activeSessions: currentRoom.activeSessions.filter((seat: { sessionId: string; }) => seat.sessionId !== TARGET) }
        };
        mockRallar.rooms.state.mockReturnValue(left);
        await act(async () => mockRallar.rooms.onChange.mock.calls.forEach(([listener]) => listener(left)));
        expect(readPlayer(TARGET)).toBeUndefined();

        advance(run.leftBeforeEndMs);
        await drawFrame(next.scene);
        expect(readMatch().status).toBe('complete');
        expect(readMatch().results).toContainEqual(expect.objectContaining({ sessionId: TARGET, scoreDelta: run.scoreDelta }));
    });
});

describe('a tab that reloads in a match and whose device clock was corrected meanwhile', () => {
    it.each([20_000, -20_000])('is counted from its totals at the start, though its device was %d ms ahead before', async (deviceAheadMs) => {
        page.deviceAheadMs = deviceAheadMs;
        const before = await mountPlayer(undefined);
        await showScore(before, 80);
        advance(5_000);
        await showScore(before, 100);
        advance(5_000);
        const match = createMatchAwaiting(session.sessionId);
        advance(1_000);
        await receiveArena(match);
        await showScore(before, 130);

        page.deviceAheadMs = 0;
        advance(3_000);
        await openNextPage();
        const after = await mountPlayer(match);
        await drawFrame(after);

        const sent = mockMatch.sendInput.mock.calls.at(-1)![0];
        const counted = upsertPlayerPose(match, { ...sent.pose, recentTotals: sent.recentTotals }, page.serverEpochMs);
        expect(sent.pose.score).toBe(130);
        expect(counted.match?.baseline[session.sessionId]).toMatchObject({ score: 100 });
    });
});

describe('the hits a director refuses', () => {
    it('counts them by reason, and changes nobody\'s health', async () => {
        const config = await mountDirector();
        const health = readPlayer(TARGET)!.vitals.health;
        await receiveHit(config, { seq: 1, ageMs: 1_501 });
        await receiveHit(config, { seq: 2, ageMs: 4_000 });
        await receiveHit(config, { seq: 3, ageMs: 0, direction: [0, 0, -1] });
        expect(readPlayer(TARGET)?.vitals.health).toBe(health);
        expect(arena.current?.playerHitRefusals).toEqual({ 'stale-hit': 2, 'missed-player': 1 });

        await receiveHit(config, { seq: 4, ageMs: 1_500 });
        expect(readPlayer(TARGET)?.vitals.health).toBeLessThan(health);
        expect(arena.current?.playerHitRefusals).toEqual({ 'stale-hit': 2, 'missed-player': 1 });
    });

    it('starts from none in the next room', async () => {
        const config = await mountDirector();
        await receiveHit(config, { seq: 1, ageMs: 4_000 });
        expect(arena.current?.playerHitRefusals).toEqual({ 'stale-hit': 1 });
        mockRallar.rooms.createAndSwitch.mockResolvedValue({ group: { ...arenaRoomRef, groupId: 'arena-2' } });
        mockRallar.rooms.refresh.mockResolvedValue({ rooms: [], currentRoomId: 'arena-2' });
        await act(async () => arena.current?.createArenaRoom());
        expect(arena.current?.roomId).toBe('arena-2');
        expect(arena.current?.playerHitRefusals).toEqual({});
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

/** The page that directs starts a match, which awaits the start values of a player whose page is reloading. */
async function startMatchAwaitingTarget(deviceAheadMs: number): Promise<void> {
    page.deviceAheadMs = deviceAheadMs;
    const config = await mountDirector();
    mockMatch.sendIntent.mockImplementation(async (payload) => {
        await config.onIntent?.(toEnvelope('intent', payload, session.sessionId));
        return { status: 'sent', transport: 'local' };
    });
    await act(async () => arena.current?.startArenaMatch(MATCH_MS));
}

/** Another player's page, on another device, holds the room's arena and becomes its director. */
async function takeOver(deviceAheadMs: number): Promise<Readonly<{ config: ArenaMatchConfig; scene: ArenaSceneRuntime; }>> {
    const held = hydrateArenaSnapshot(arena.current!.getArenaSnapshot()!);
    const match = { ...held.match!, baseline: { [TARGET]: toAwaitedBaseline(TARGET) } };
    page.deviceAheadMs = deviceAheadMs;
    await openNextPage();
    const config = await mountDirector({ ...held, players: held.players.filter(({ sessionId }) => sessionId === TARGET), match });
    return { config, scene: createConnectedScene() };
}

async function openNextPage(): Promise<void> {
    await arena.unmount();
    arena.clock = createDefaultArenaPageClock(mockRallar);
}

/** A player's page in the room another one directs. */
async function mountPlayer(held: ArenaSimulationState | undefined): Promise<ArenaSceneRuntime> {
    mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorPeerId: ATTACKER, directorIsFresh: true });
    mockMatch.sendInput.mockResolvedValue({ status: 'sent' });
    await arena.render();
    await waitForState(() => arena.current?.connectionState === 'connected');
    await receiveArena(held ?? createInitialArenaState(44, page.serverEpochMs));
    return createConnectedScene();
}

async function receiveArena(state: ArenaSimulationState): Promise<void> {
    const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)![0];
    const snapshot = toArenaSnapshot(state, 'arena-1', page.serverEpochMs);
    await act(async () => config.onSnapshot?.(toEnvelope('snapshot', snapshot)));
}

async function receiveTargetPose(config: ArenaMatchConfig, pose: Readonly<{ score: number; recentTotals: readonly ArenaRecentTotals[]; }>): Promise<void> {
    await act(async () =>
        config.onInput?.(toEnvelope('input', {
            protocol: 'ar-eye-hunter.v1',
            kind: 'player-pose-intent',
            pose: { ...createPlayerPoseFixture(TARGET, 1, page.serverEpochMs), score: pose.score },
            recentTotals: pose.recentTotals
        }, TARGET))
    );
}

function createMatchAwaiting(sessionId: string): ArenaSimulationState {
    const arenaState = { ...createInitialArenaState(44, page.serverEpochMs), revision: 10 };
    const started = startArenaMatch(arenaState, {
        matchId: 'awaiting',
        directorSessionId: ATTACKER,
        durationMs: MATCH_MS,
        sentAtEpochMs: page.serverEpochMs
    }, page.serverEpochMs).state;
    return { ...started, match: { ...started.match!, baseline: { [sessionId]: toAwaitedBaseline(sessionId) } } };
}

/** The start values of a player who was present and ready as the match started, but had sent no position. */
function toAwaitedBaseline(sessionId: string) {
    return { sessionId, username: sessionId, score: 0, kills: 0, deaths: 0, joinedOrder: 0, startValues: 'awaiting-page' as const };
}

function readMatch(): ArenaMatchState {
    return arena.current!.getArenaSnapshot()!.match!;
}

/** The scene of the connected page, which sends the player's poses and publishes the arena while it directs. */
function createConnectedScene(): ArenaSceneRuntime {
    return createScene('arena-1', {}, connectedSceneProps());
}

async function drawFrame(runtime: ArenaSceneRuntime): Promise<void> {
    const props = { ...getSceneProps(runtime), ...connectedSceneProps() };
    await act(async () => runFrame({ ...props, runtime }));
}

async function showScore(runtime: ArenaSceneRuntime, score: number): Promise<void> {
    runtime.localPlayer = { ...runtime.localPlayer, combat: { ...runtime.localPlayer.combat, score } };
    await drawFrame(runtime);
}

function connectedSceneProps(): Partial<BabylonArenaProps> {
    const current = arena.current!;
    return {
        networkEnabled: true,
        authority: {
            roomId: 'arena-1',
            sessionId: session.sessionId,
            epoch: 1,
            local: current.directorStatus.isDirector,
            fresh: true,
            freshUntilEpochMs: Number.MAX_SAFE_INTEGER
        },
        getArenaSnapshot: current.getArenaSnapshot,
        onLocalPose: current.sendPose,
        onArenaSnapshot: current.publishArenaSnapshot
    };
}

async function mountDirector(held?: ArenaSimulationState): Promise<ArenaMatchConfig> {
    mockRallar.director.status.mockReturnValue(freshDirectorStatus());
    mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorPeerId: session.sessionId, directorIsFresh: true });
    await arena.render();
    await waitForState(() => arena.current?.connectionState === 'connected');
    const initial = held ?? [ATTACKER, TARGET].reduce(
        (state, sessionId) => upsertPlayerPose(state, createPlayerPoseFixture(sessionId, 0, page.serverEpochMs), page.serverEpochMs),
        createInitialArenaState(44, page.serverEpochMs)
    );
    await act(async () => void arena.current!.publishArenaSnapshot(toArenaSnapshot(initial, 'arena-1', page.serverEpochMs), undefined));
    return vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)![0];
}

function readPlayer(sessionId: string) {
    return arena.current?.getArenaSnapshot()?.players.find((player) => player.sessionId === sessionId);
}

/** Another player's hit on the target, straight ahead of the shooter, as it reaches the director `ageMs` later. */
async function receiveHit(
    config: ArenaMatchConfig,
    hit: Readonly<{ seq: number; ageMs: number; direction?: Vec3Tuple; }>
): Promise<void> {
    const { position } = readPlayer(TARGET)!;
    const [x, y, z] = position;
    const sentAtEpochMs = page.serverEpochMs - hit.ageMs;
    const shot = {
        sessionId: ATTACKER,
        username: ATTACKER,
        color: '#00ffaa',
        origin: [x, y, z - 2],
        direction: hit.direction ?? [0, 0, 1],
        weaponKind: 'pulse-rifle',
        seq: hit.seq,
        sentAtEpochMs
    } as const;
    await act(async () =>
        config.onIntent?.(toEnvelope('intent', {
            protocol: 'ar-eye-hunter.v1',
            kind: 'player-hit-intent',
            intent: { shot, targetSessionId: TARGET, predictedImpact: position, sentAtEpochMs }
        }))
    );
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
