// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { arenaRoomRef, ArenaRuntimeTestHarness, freshDirectorStatus, mockMatch, mockRallar, session, waitForState } from './arena-runtime-test-harness.ts';

import { createInitialArenaState, toArenaSnapshot, upsertPlayerPose } from '@ar-eye-hunter/simulation.ts';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { createRallarGameEnvelope } from '@shared-web/game/mod.ts';
import { createDefaultArenaAudioSettings } from '../../../apps/ar-eye-hunter-v1/src/game/arena-audio.ts';
import type { GameRealtimeMessage, PlayerPose } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { createDefaultArenaPageClock } from '../../../apps/ar-eye-hunter-v1/src/game/arena-page-clock.ts';
import { createDefaultMobileControlSettings } from '../../../apps/ar-eye-hunter-v1/src/game/mobile-input.ts';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import type { ArenaSceneClock, BabylonArenaProps } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-contracts.ts';
import { ArenaSceneRuntime } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-runtime.ts';
import { runFrame } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-step.ts';
import { toArenaSceneClock } from '../../../apps/ar-eye-hunter-v1/src/game/scene/to-arena-scene-clock.ts';
import { compareTestDeadline } from '../shared-web/compare-test-deadline.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

type ArenaMatchConfig = Parameters<typeof createArenaRallarGameMatch>[0];

const ATTACKER = 'peer-b';
const TARGET = 'peer-1';
const SERVER_START_EPOCH_MS = 1_800_000_000_000;
const DEVICE_AHEAD_MS = [10_000, -10_000];
const FRAME_MS = 16;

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

    it.each(DEVICE_AHEAD_MS)('dates what it hears of a player for its scene by the server while its device is %d ms ahead', async (deviceAheadMs) => {
        page.deviceAheadMs = deviceAheadMs;
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)![0];
        await act(async () =>
            config.onLive?.(toEnvelope('live', {
                protocol: 'ar-eye-hunter.v1',
                kind: 'director-pose-frame',
                poses: [createPlayerPoseFixture(ATTACKER, 2, page.serverEpochMs)]
            }))
        );
        expect(arena.current?.remotePlayers.get(ATTACKER)?.lastSeenEpochMs).toBe(page.serverEpochMs);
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

function toEnvelope<TPayload extends GameRealtimeMessage>(kind: 'intent' | 'live', payload: TPayload, senderId = ATTACKER) {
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
    controls: Partial<ArenaSceneRuntime['input']>
): Readonly<{ fired: boolean; dashed: boolean; }> {
    advance(FRAME_MS);
    const before = { shots: runtime.shotSeqRef.current, dashUntil: runtime.localPlayer.dashUntilEpochMs };
    Object.assign(runtime.input, { fire: false, dash: false, moveZ: 0 }, controls);
    runFrame({ ...getSceneProps(runtime), runtime });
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
