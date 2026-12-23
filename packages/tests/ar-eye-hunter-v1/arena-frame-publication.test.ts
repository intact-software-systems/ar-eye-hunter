// @vitest-environment happy-dom
import { act } from 'react';
import {
    afterEach,
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';
import { compareTestDeadline } from '../shared-web/compare-test-deadline.ts';
import {
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    freshDirectorStatus,
    mockMatch,
    mockRallar,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

import type {
    ArenaRecentTotals,
    ArenaSimulationState,
    PlayerArenaState,
    PlayerHitAccepted,
    PlayerHitIntent
} from '@ar-eye-hunter/arena-contracts.ts';
import { FALLBACK_ARENA_LAYOUT } from '@ar-eye-hunter/arena-layout.ts';
import {
    createInitialArenaState,
    toArenaSnapshot,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { createRallarGameEnvelope, type RallarGameEnvelope } from '@shared-web/game/mod.ts';
import { createDefaultArenaAudioSettings } from '../../../apps/ar-eye-hunter-v1/src/game/arena-audio.ts';
import type { GameRealtimeMessage, PlayerPose } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { createDefaultMobileControlSettings } from '../../../apps/ar-eye-hunter-v1/src/game/mobile-input.ts';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import type { BabylonArenaProps } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-contracts.ts';
import { ArenaSceneRuntime } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-runtime.ts';
import { runFrame } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-step.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

type PlayerPoseIntentMessage = Extract<GameRealtimeMessage, { kind: 'player-pose-intent'; }>;
type ArenaMatchConfig = Parameters<typeof createArenaRallarGameMatch>[0];

interface ArenaSceneFixture {
    readonly config: ArenaMatchConfig;
    readonly runtime: ArenaSceneRuntime;
}

const GUEST = 'peer-1';
const ATTACKER = 'peer-b';

const arena = new ArenaRuntimeTestHarness();
let now = 1_000;
let mounted: Readonly<{ runtime: ArenaSceneRuntime; engine: NullEngine; }> | undefined;
beforeEach(() => {
    arena.reset();
    now = 1_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(async () => {
    mounted?.runtime.stop();
    mounted?.engine.dispose();
    mounted = undefined;
    await arena.dispose();
    mockMatch.sendInput.mockReset();
    mockMatch.sendIntent.mockReset();
});

it('completes an accepted minute after renderer pause while a guest pose precedes and a local pose follows every frame', async () => {
    const { config, runtime } = await mountDirectorScene(createInitialArenaState(44, now));
    now += 12_000;
    await act(async () =>
        config.onIntent?.(toArenaEnvelope('intent', session.sessionId, {
            protocol: 'ar-eye-hunter.v1',
            kind: 'match-start-intent',
            intent: {
                matchId: 'paused-minute',
                directorSessionId: session.sessionId,
                durationMs: 60_000,
                sentAtEpochMs: now
            }
        }))
    );
    expect(arena.current!.arenaSnapshot!.match?.status).toBe('active');
    const endsAt = arena.current!.arenaSnapshot!.match!.endsAtEpochMs;
    let guestSeq = 0;
    for (const frameTime of [now + 100, endsAt, endsAt + 100]) {
        now = frameTime;
        const props = frameProps();
        // The frame runs on props captured before this pose, as when poses arrive faster than React renders.
        await act(async () => receiveGuestPose(config, ++guestSeq));
        await act(async () => runFrame({ ...props, runtime }));
    }
    expect(runtime.arenaState.match?.status).toBe('complete');
    expect(arena.current!.arenaSnapshot!.players.find((player) => player.sessionId === session.sessionId)?.seq).toBe(3);
    expect(arena.current!.arenaSnapshot!.players.find((player) => player.sessionId === GUEST)?.seq).toBe(3);
    expect(arena.current!.arenaSnapshot!.match).toMatchObject({ matchId: 'paused-minute', status: 'complete' });
    expect(arena.current!.arenaSnapshot!.match!.results).toEqual(expect.arrayContaining([expect.objectContaining({ sessionId: GUEST, scoreDelta: 7 })]));
    expect(mockMatch.publishEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: 'director-match-ended' }), { ack: 'all-logical-recipients' });
});

it.each([
    { player: 'a guest', targetSessionId: GUEST },
    { player: 'the director\'s own player', targetSessionId: session.sessionId }
])('keeps the damage of a second hit on $player that React has not rendered when the frame runs', async ({ targetSessionId }) => {
    const { config, runtime } = await mountDirectorScene(createArenaWithPlayers([ATTACKER, GUEST]));
    await act(async () => runFrame({ ...frameProps(), runtime }));
    now += 8;
    await act(async () => receiveHitIntent(config, targetSessionId, 1));
    expect(getLiveHealth(targetSessionId)).toBe(96.4);

    now += 8;
    const firstHitProps = frameProps();
    await act(async () => {
        receiveHitIntent(config, targetSessionId, 2);
        runFrame({ ...firstHitProps, runtime });
    });
    expect(getLiveHealth(targetSessionId)).toBe(92.8);

    now += 16;
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(getLiveHealth(targetSessionId)).toBe(92.8);
    expect(runtime.arenaState.players.find((player) => player.sessionId === targetSessionId)?.vitals.health).toBe(92.8);
    expect(runtime.localPlayer.vitals.health).toBe(targetSessionId === session.sessionId ? 92.8 : 100);
    expect(runtime.acceptedHitCount).toBe(2);
});

it('restores the damage a guest\'s in-flight pose took back before the frame that shows the hit', async () => {
    const { config, runtime } = await mountDirectorScene(createArenaWithPlayers([ATTACKER, GUEST]));
    await act(async () => runFrame({ ...frameProps(), runtime }));

    now += 8;
    await act(async () => receiveHitIntent(config, GUEST, 1));
    expect(getLiveHealth(GUEST)).toBe(96.4);
    await act(async () => receiveGuestPose(config, 1));
    expect(getLiveHealth(GUEST)).toBe(100);

    now += 8;
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(getLiveHealth(GUEST)).toBe(96.4);
    expect(runtime.arenaState.players.find((player) => player.sessionId === GUEST)?.vitals.health).toBe(96.4);
});

it('keeps the director\'s kill when its pose from the frame that fired the shot still has the old count', async () => {
    const [x, y, z] = FALLBACK_ARENA_LAYOUT.spawnPoints[0];
    const guestPose = createPlayerPoseFixture(GUEST, 1, now);
    const weakGuestPose: PlayerPose = { ...guestPose, position: [x, y, z + 2], vitals: { ...guestPose.vitals!, health: 1 } };
    const { config, runtime } = await mountDirectorScene(upsertPlayerPose(createArenaWithPlayers([session.sessionId]), weakGuestPose, now));
    mockMatch.sendIntent.mockImplementation(async (payload) => {
        await config.onIntent?.(toArenaEnvelope('intent', session.sessionId, payload));
        return { status: 'sent', transport: 'local' };
    });
    await act(async () => runFrame({ ...frameProps(), runtime }));

    now += 50;
    runtime.input.fire = true;
    const remotePlayers = new Map([[GUEST, { pose: weakGuestPose, lastSeenEpochMs: now }]]);
    await act(async () => runFrame({ ...frameProps(), remotePlayers, runtime }));
    runtime.input.fire = false;
    expect(getLivePlayer(GUEST)?.vitals).toMatchObject({ health: 0, deaths: 1 });
    expect(getLivePlayer(session.sessionId)?.vitals.kills).toBe(0);

    for (const elapsedMs of [16, 50]) {
        now += elapsedMs;
        await act(async () => runFrame({ ...frameProps(), runtime }));
        expect.soft(runtime.localPlayer.vitals.kills).toBe(1);
        expect.soft(getLivePlayer(session.sessionId)?.vitals.kills).toBe(1);
        expect.soft(getLivePlayer(GUEST)?.vitals).toMatchObject({ health: 0, deaths: 1 });
    }
});

it('shows a hit guest the vitals, weapon and position its director accepted', async () => {
    const initial = createArenaWithPlayers([ATTACKER, session.sessionId]);
    const { config, runtime } = await mountGuestScene(initial);
    await act(async () => runFrame({ ...frameProps(), runtime }));

    now += 16;
    await act(async () =>
        config.onEvent?.(toArenaEnvelope('event', 'director-session', {
            protocol: 'ar-eye-hunter.v1',
            kind: 'director-player-hit-accepted',
            accepted: createAcceptedHit(initial)
        }))
    );
    await act(async () => runFrame({ ...frameProps(), runtime }));

    expect(runtime.localPlayer.vitals).toMatchObject({ health: 60, lastDamagedAtEpochMs: now });
    expect(runtime.localPlayer.loadout.weaponKind).toBe('rail-lance');
    expect(runtime.localPlayer.position).toEqual([3, 1.72, 0]);
    expect(runtime.acceptedHitCount).toBe(1);
});

it('keeps and sends a hit guest\'s damage when the director\'s next snapshot still has the vitals from before the hit', async () => {
    const initial = createArenaWithPlayers([ATTACKER, session.sessionId]);
    const { config, runtime } = await mountGuestScene(initial);
    await act(async () => runFrame({ ...frameProps(), runtime }));

    now += 16;
    const accepted = createAcceptedHit(initial);
    await act(async () =>
        config.onEvent?.(toArenaEnvelope('event', 'director-session', {
            protocol: 'ar-eye-hunter.v1',
            kind: 'director-player-hit-accepted',
            accepted
        }))
    );
    const preHitSnapshot = toArenaSnapshot({ ...initial, revision: accepted.revision }, 'arena-1', now);
    await act(async () => config.onSnapshot?.(toArenaEnvelope('snapshot', 'director-session', preHitSnapshot)));
    await act(async () => runFrame({ ...frameProps(), runtime }));

    const damaged = { health: 60, lastDamagedAtEpochMs: accepted.acceptedAtEpochMs };
    expect.soft(runtime.localPlayer.vitals).toMatchObject(damaged);
    expect.soft(runtime.arenaState.players.find((player) => player.sessionId === session.sessionId)?.vitals.health).toBe(60);

    mockMatch.sendInput.mockClear();
    now += 50;
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect.soft(mockMatch.sendInput.mock.calls.map(([message]) => message)).toMatchObject([
        { kind: 'player-pose-intent', pose: { sessionId: session.sessionId, vitals: damaged } }
    ]);
});

it('states no totals for a match that ended while it still awaited them', async () => {
    const { config, runtime } = await mountGuestScene(createInitialArenaState(44, now));
    const ended = { ...createAwaitingArena({ awaited: true, startedAtEpochMs: 1 }), revision: 12 };
    const snapshot = toArenaSnapshot({ ...ended, match: { ...ended.match!, status: 'complete', completedAtEpochMs: now, results: [] } }, 'arena-1', now);
    await act(async () => config.onSnapshot?.(toArenaEnvelope('snapshot', 'director-session', snapshot)));
    await showTotals(runtime, 140);
    expect(arena.current!.getArenaSnapshot()?.match?.status).toBe('complete');
    expect(getLastSentTotals()).toBeUndefined();
});

it('states its recent totals by age while the match awaits them, and only then', async () => {
    const { config, runtime } = await mountGuestScene(createInitialArenaState(44, now));
    await showTotals(runtime, 100);
    now += 5_000;
    await showTotals(runtime, 140);
    expect(getLastSentTotals()).toBeUndefined();

    now += 1_000;
    await receiveMatch(config, { awaited: true });
    await showTotals(runtime, 140);
    expect(getLastSentPose().score).toBe(140);
    expect(getLastSentTotals()).toEqual([
        { agoMs: 6_000, score: 100, kills: 0, deaths: 0 },
        { agoMs: 1_000, score: 140, kills: 0, deaths: 0 }
    ]);

    now += 1_000;
    await receiveMatch(config, { awaited: false });
    await showTotals(runtime, 140);
    expect(getLastSentTotals()).toBeUndefined();
});

it('forgets totals that had already changed again thirty seconds ago', async () => {
    const { config, runtime } = await mountGuestScene(createInitialArenaState(44, now));
    for (const score of [10, 20, 30]) {
        await showTotals(runtime, score);
        now += 20_000;
    }
    await receiveMatch(config, { awaited: true });
    await showTotals(runtime, 40);
    expect(getLastSentTotals()?.map((totals) => totals.score)).toEqual([20, 30, 40]);
});

it('credits a guest who learns of the match late with all points since its start, on clocks an hour apart', async () => {
    const guest = await mountGuestScene(createInitialArenaState(44, now));
    await showTotals(guest.runtime, 100);
    now += 5_000;
    const startedAt = now;
    now += 1_000;
    await showTotals(guest.runtime, 140);
    now += 3_000;
    await receiveMatch(guest.config, { awaited: true });
    await showTotals(guest.runtime, 160);

    const hostAheadMs = 3_600_000;
    const host = createAwaitingArena({ awaited: true, startedAtEpochMs: startedAt + hostAheadMs });
    const accepted = upsertPlayerPose(host, { ...getLastSentPose(), recentTotals: getLastSentTotals() }, now + hostAheadMs);
    expect(accepted.match?.baseline[session.sessionId]).toMatchObject({ score: 100 });
    expect(accepted.match?.baseline[session.sessionId]).not.toHaveProperty('startValues');
});

it('dates points from the last frame before a pause at that frame, not at the return', async () => {
    const { config, runtime } = await mountGuestScene(createInitialArenaState(44, now));
    await showTotals(runtime, 1_400);
    const earned = await hitAnyTarget(runtime);
    now += 20_000;
    await receiveMatch(config, { awaited: true });
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(getLastSentTotals()?.at(-1)).toEqual({ agoMs: 20_000, score: earned, kills: 0, deaths: 0 });
});

it('takes the start values on the host alone, and passes the totals on to no other page', async () => {
    const awaiting = createAwaitingArena({ awaited: true, startedAtEpochMs: now });
    const baseline = { ...awaiting.match!.baseline[session.sessionId], sessionId: GUEST, username: GUEST };
    const { config } = await mountDirectorScene({ ...awaiting, match: { ...awaiting.match!, baseline: { [GUEST]: baseline } } });
    now += 2_000;
    await act(async () =>
        config.onInput?.(toArenaEnvelope('input', GUEST, {
            protocol: 'ar-eye-hunter.v1',
            kind: 'player-pose-intent',
            pose: { ...createPlayerPoseFixture(GUEST, 1, now), score: 140 },
            recentTotals: [{ agoMs: 5_000, score: 100, kills: 0, deaths: 0 }, { agoMs: 1_000, score: 140, kills: 0, deaths: 0 }]
        }))
    );
    expect(arena.current!.getArenaSnapshot()?.match?.baseline[GUEST]).toMatchObject({ score: 100 });
    const frame = mockMatch.publishLive.mock.calls.at(-1)![0];
    expect(frame).toMatchObject({ kind: 'director-pose-frame', poses: [{ sessionId: GUEST, score: 140 }] });
    expect(JSON.stringify(frame)).not.toContain('agoMs');
});

/** Fires real shots, each in a frame of its own, until one scores; that frame is the last one. */
async function hitAnyTarget(runtime: ArenaSceneRuntime): Promise<number> {
    const before = runtime.localPlayer.combat.score;
    for (const target of runtime.arenaState.targets) {
        now += 1_000;
        const [dx, dy, dz] = target.position.map((value, axis) => value - runtime.localPlayer.position[axis]);
        runtime.localPlayer = { ...runtime.localPlayer, yaw: Math.atan2(dx, dz), pitch: -Math.atan2(dy, Math.hypot(dx, dz)) };
        runtime.input.fire = true;
        await act(async () => runFrame({ ...frameProps(), runtime }));
        runtime.input.fire = false;
        if (runtime.localPlayer.combat.score > before) {
            break;
        }
    }
    expect(runtime.localPlayer.combat.score).toBeGreaterThan(before);
    return runtime.localPlayer.combat.score;
}

async function showTotals(runtime: ArenaSceneRuntime, score: number): Promise<void> {
    runtime.localPlayer = { ...runtime.localPlayer, combat: { ...runtime.localPlayer.combat, score } };
    await act(async () => runFrame({ ...frameProps(), runtime }));
}

function getLastSentPose(): PlayerPose {
    return getLastSentInput().pose;
}

function getLastSentTotals(): readonly ArenaRecentTotals[] | undefined {
    return getLastSentInput().recentTotals;
}

function getLastSentInput(): PlayerPoseIntentMessage {
    return mockMatch.sendInput.mock.calls.at(-1)![0];
}

/** The host's `director-match-started`, which carries no send time a page could use. */
async function receiveMatch(config: ArenaMatchConfig, { awaited }: Readonly<{ awaited: boolean; }>): Promise<void> {
    const state = createAwaitingArena({ awaited, startedAtEpochMs: 1 });
    await act(async () =>
        config.onEvent?.(toArenaEnvelope('event', 'director-session', {
            protocol: 'ar-eye-hunter.v1',
            kind: 'director-match-started',
            accepted: {
                intent: { matchId: 'late', directorSessionId: 'director-session', durationMs: 60_000, sentAtEpochMs: 1 },
                match: state.match!,
                revision: state.revision,
                acceptedAtEpochMs: 1
            }
        }))
    );
}

function createAwaitingArena(match: Readonly<{ awaited: boolean; startedAtEpochMs: number; }>): ArenaSimulationState {
    const baseline = { sessionId: session.sessionId, username: session.username, score: 0, kills: 0, deaths: 0, joinedOrder: 0 };
    return {
        ...createInitialArenaState(44, match.startedAtEpochMs),
        revision: match.awaited ? 10 : 11,
        match: {
            matchId: 'late',
            status: 'active',
            enrollment: 'confirmed',
            durationMs: 60_000,
            directorSessionId: 'director-session',
            startedAtEpochMs: match.startedAtEpochMs,
            endsAtEpochMs: match.startedAtEpochMs + 60_000,
            baseline: { [session.sessionId]: match.awaited ? { ...baseline, startValues: 'awaiting-page' } : baseline }
        }
    };
}

async function mountDirectorScene(initial: ArenaSimulationState): Promise<ArenaSceneFixture> {
    mockRallar.director.status.mockReturnValue(freshDirectorStatus());
    mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorPeerId: session.sessionId, directorIsFresh: true });
    const config = await connectArena();
    await act(async () => {
        arena.current!.publishArenaSnapshot(toArenaSnapshot(initial, 'arena-1', now), undefined);
    });
    // The local-director transport invokes the registered input handler before its first await.
    mockMatch.sendInput.mockImplementation(async (payload) => {
        await config.onInput?.(toArenaEnvelope('input', session.sessionId, payload));
        return { status: 'sent', transport: 'local' };
    });
    return { config, runtime: createScene() };
}

async function mountGuestScene(initial: ArenaSimulationState): Promise<ArenaSceneFixture> {
    mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorPeerId: 'director-session', directorIsFresh: true });
    mockMatch.sendInput.mockResolvedValue({ status: 'sent' });
    const config = await connectArena();
    await act(async () => config.onSnapshot?.(toArenaEnvelope('snapshot', 'director-session', toArenaSnapshot(initial, 'arena-1', now))));
    return { config, runtime: createScene() };
}

async function connectArena(): Promise<ArenaMatchConfig> {
    await arena.render();
    await waitForState(() => arena.current?.connectionState === 'connected');
    return vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)![0];
}

function createScene(): ArenaSceneRuntime {
    installRasterCanvas();
    const engine = new NullEngine();
    const runtime = new ArenaSceneRuntime({
        canvas: document.createElement('canvas'),
        engine,
        props: { current: frameProps() },
        mobileSettings: createDefaultMobileControlSettings(),
        audioSettings: createDefaultArenaAudioSettings(),
        clock: { nowEpochMs: () => now, nowMonotonicMs: () => now, compareDeadline: compareTestDeadline(() => now) }
    });
    mounted = { runtime, engine };
    return runtime;
}

function createArenaWithPlayers(sessionIds: readonly string[]): ArenaSimulationState {
    return sessionIds.reduce(
        (state, sessionId) => upsertPlayerPose(state, createPlayerPoseFixture(sessionId, 0, now), now),
        createInitialArenaState(44, now)
    );
}

function toArenaEnvelope<TPayload>(kind: RallarGameEnvelope<TPayload>['kind'], senderId: string, payload: TPayload): RallarGameEnvelope<TPayload> {
    return createRallarGameEnvelope({
        protocol: 'ar-eye-hunter.v1',
        kind,
        roomRef: arenaRoomRef,
        senderId,
        senderGenerationId: `generation-${senderId}`,
        seq: 1,
        directorEpoch: 1,
        sentAtEpochMs: now,
        payload
    });
}

function receiveGuestPose(config: ArenaMatchConfig, seq: number): void {
    void config.onInput?.(toArenaEnvelope('input', GUEST, {
        protocol: 'ar-eye-hunter.v1',
        kind: 'player-pose-intent',
        pose: { ...createPlayerPoseFixture(GUEST, seq, now), score: 7 }
    }));
}

function receiveHitIntent(config: ArenaMatchConfig, targetSessionId: string, seq: number): void {
    void config.onIntent?.(toArenaEnvelope('intent', ATTACKER, {
        protocol: 'ar-eye-hunter.v1',
        kind: 'player-hit-intent',
        intent: createHitIntent(getLivePlayer(targetSessionId)!, seq)
    }));
}

/** The attacker fires a default pulse rifle from two metres away, straight at where the arena holds the target. */
function createHitIntent(target: PlayerArenaState, seq: number): PlayerHitIntent {
    const [x, y, z] = target.position;
    return {
        shot: {
            sessionId: ATTACKER,
            username: ATTACKER,
            color: '#00ffaa',
            origin: [x, y, z - 2],
            direction: [0, 0, 1],
            weaponKind: 'pulse-rifle',
            seq,
            sentAtEpochMs: now
        },
        targetSessionId: target.sessionId,
        predictedImpact: target.position,
        sentAtEpochMs: now
    };
}

/** A hit on the local player, whose position in the director's arena is not where the player's own page shows it. */
function createAcceptedHit(state: ArenaSimulationState): PlayerHitAccepted {
    const attacker = state.players.find((player) => player.sessionId === ATTACKER)!;
    const target: PlayerArenaState = {
        ...state.players.find((player) => player.sessionId === session.sessionId)!,
        position: [3, 1.72, 0]
    };
    return {
        intent: createHitIntent(target, 1),
        hit: true,
        impact: target.position,
        damage: 40,
        weaponKind: 'pulse-rifle',
        target: {
            ...target,
            vitals: { ...target.vitals, health: 60, lastDamagedAtEpochMs: now },
            loadout: { weaponKind: 'rail-lance', tier: 3, pickedAtEpochMs: now }
        },
        attacker,
        eliminated: false,
        revision: state.revision + 1,
        acceptedAtEpochMs: now
    };
}

function getLivePlayer(sessionId: string): PlayerArenaState | undefined {
    return arena.current!.getArenaSnapshot()?.players.find((player) => player.sessionId === sessionId);
}

function getLiveHealth(sessionId: string): number | undefined {
    return getLivePlayer(sessionId)?.vitals.health;
}

/** The scene's props as the last React render left them. */
function frameProps(): BabylonArenaProps {
    const current = arena.current!;
    return {
        localSessionId: session.sessionId,
        localUsername: session.username,
        localColor: '#00ff88',
        roomId: 'arena-1',
        roomReady: true,
        rejoining: false,
        networkEnabled: true,
        spectating: false,
        authority: {
            roomId: 'arena-1',
            sessionId: session.sessionId,
            epoch: 1,
            local: current.directorStatus.isDirector,
            fresh: true,
            freshUntilEpochMs: 4_000_000_000_000
        },
        linkState: current.linkState,
        presenceNotices: [],
        remotePlayers: new Map(),
        remoteShots: [],
        remotePlayerHits: current.remotePlayerHits,
        remoteEvents: [],
        getArenaSnapshot: current.getArenaSnapshot,
        onLocalPose: current.sendPose,
        onLocalShot: current.sendShot,
        onPlayerHitIntent: current.sendPlayerHit,
        onPickupIntent: current.sendPickupIntent,
        onLocalCombatChange: () => {},
        onLocalPlayerChange: () => {},
        onArenaSnapshot: current.publishArenaSnapshot
    };
}

/** Only canvas raster drawing is replaced; the real frame, scene, simulation and runtime owners execute. */
function installRasterCanvas(): void {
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
}
