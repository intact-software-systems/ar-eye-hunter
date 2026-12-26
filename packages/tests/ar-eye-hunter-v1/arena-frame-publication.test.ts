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
    EyeAttackCue,
    PlayerArenaState,
    PlayerHitAccepted,
    PlayerHitIntent,
    Vec3Tuple
} from '@ar-eye-hunter/arena-contracts.ts';
import { FALLBACK_ARENA_LAYOUT } from '@ar-eye-hunter/arena-layout.ts';
import { finishArenaMatchIfDue } from '@ar-eye-hunter/arena-match.ts';
import { createInitialVitalsState } from '@ar-eye-hunter/arena-player-state.ts';
import {
    applyPlayerHitAccepted,
    createInitialArenaState,
    hydrateArenaSnapshot,
    resolveEyeAttackCue,
    resolvePlayerHitIntent,
    toArenaSnapshot,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { createDefaultTabSessionStorage } from '@shared-web/browser/page-reload/create-default-tab-session-storage.ts';
import { createRallarGameEnvelope, type RallarGameEnvelope } from '@shared-web/game/mod.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { createDefaultArenaAudioSettings, type ArenaAudioEvent } from '../../../apps/ar-eye-hunter-v1/src/game/arena-audio.ts';
import type { ArenaCombatTickMessage, GameRealtimeMessage, PlayerPose } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { createDefaultMobileControlSettings } from '../../../apps/ar-eye-hunter-v1/src/game/mobile-input.ts';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import type { BabylonArenaProps } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-contracts.ts';
import { ArenaSceneRuntime } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-runtime.ts';
import { fireLocalShot, runFrame } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-step.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';
import { createPlayingTournament } from './playing-tournament-fixture.ts';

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
    now = 1_000;
    openPage();
});
afterEach(async () => {
    await closePage();
    sessionStorage.clear();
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

it('keeps the damage when a guest\'s in-flight pose arrives before the frame that shows the hit', async () => {
    const { config, runtime } = await mountDirectorScene(createArenaWithPlayers([ATTACKER, GUEST]));
    await act(async () => runFrame({ ...frameProps(), runtime }));

    now += 8;
    await act(async () => receiveHitIntent(config, GUEST, 1));
    expect(getLiveHealth(GUEST)).toBe(96.4);
    await act(async () => receiveGuestPose(config, 1));
    expect(getLiveHealth(GUEST)).toBe(96.4);

    now += 8;
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(getLiveHealth(GUEST)).toBe(96.4);
    expect(runtime.arenaState.players.find((player) => player.sessionId === GUEST)?.vitals.health).toBe(96.4);
});

it('keeps the director\'s kill when its pose from the frame that fired the shot still has the old count', async () => {
    const { runtime } = await eliminateGuestFromDirectorScene();
    expect(getLivePlayer(GUEST)?.vitals).toMatchObject({ health: 0, deaths: 1 });
    expect(getLivePlayer(session.sessionId)?.vitals.kills).toBe(1);

    for (const elapsedMs of [16, 50]) {
        now += elapsedMs;
        await act(async () => runFrame({ ...frameProps(), runtime }));
        expect.soft(runtime.localPlayer.vitals.kills).toBe(1);
        expect.soft(getLivePlayer(session.sessionId)?.vitals.kills).toBe(1);
        expect.soft(getLivePlayer(GUEST)?.vitals).toMatchObject({ health: 0, deaths: 1 });
    }
});

it('counts the director\'s second kill when it is judged before the frame that shows the first', async () => {
    const { config, runtime } = await eliminateGuestFromDirectorScene();
    now += 8;
    const secondGuest = { ...createPlayerPoseFixture(ATTACKER, 1, now), vitals: { ...createInitialVitalsState(), health: 1 } };
    await act(async () => {
        void config.onInput?.(toArenaEnvelope('input', ATTACKER, {
            protocol: 'ar-eye-hunter.v1',
            kind: 'player-pose-intent',
            pose: secondGuest
        }));
        void config.onIntent?.(toArenaEnvelope('intent', session.sessionId, {
            protocol: 'ar-eye-hunter.v1',
            kind: 'player-hit-intent',
            intent: createHitIntent({ attackerSessionId: session.sessionId, target: getLivePlayer(ATTACKER)!, seq: 2 })
        }));
    });
    for (const elapsedMs of [8, 50]) {
        now += elapsedMs;
        await act(async () => runFrame({ ...frameProps(), runtime }));
    }
    expect(getLivePlayer(ATTACKER)?.vitals).toMatchObject({ health: 0, deaths: 1 });
    expect(runtime.localPlayer.vitals.kills).toBe(2);
    expect(getLivePlayer(session.sessionId)?.vitals.kills).toBe(2);
});

it('counts a new match from the kills at its start when a pose from before the last kill arrives in it', async () => {
    const { config, runtime } = await eliminateGuestFromDirectorScene();
    const poseBeforeKill = mockMatch.sendInput.mock.calls.at(-1)![0] as PlayerPoseIntentMessage;
    now += 12_000;
    await act(async () => runFrame({ ...frameProps(), runtime }));
    await act(async () =>
        config.onIntent?.(toArenaEnvelope('intent', session.sessionId, {
            protocol: 'ar-eye-hunter.v1',
            kind: 'match-start-intent',
            intent: { matchId: 'next', directorSessionId: session.sessionId, durationMs: 60_000, sentAtEpochMs: now }
        }))
    );
    const pose = { ...poseBeforeKill.pose, seq: runtime.poseSeqRef.current + 1 };
    await act(async () => config.onInput?.(toArenaEnvelope('input', session.sessionId, { ...poseBeforeKill, pose })));
    const { match } = arena.current!.getArenaSnapshot()!;
    expect(match).toMatchObject({ matchId: 'next', status: 'active', baseline: { [session.sessionId]: { kills: 1 } } });
    const finished = finishArenaMatchIfDue(hydrateArenaSnapshot(arena.current!.getArenaSnapshot()!), match!.endsAtEpochMs + 1);
    expect(finished.match?.results?.find((entry) => entry.sessionId === session.sessionId)?.killsDelta).toBe(0);
});

it('starts a player who comes back from the count its page kept, and holds that against an older pose', async () => {
    const { config } = await mountDirectorScene(createArenaWithPlayers([ATTACKER]));
    for (const [seq, kills] of [[1, 3], [2, 1]]) {
        now += 50;
        const pose = createPlayerPoseFixture(GUEST, seq, now);
        await act(async () =>
            config.onInput?.(toArenaEnvelope('input', GUEST, {
                protocol: 'ar-eye-hunter.v1',
                kind: 'player-pose-intent',
                pose: { ...pose, vitals: { ...pose.vitals!, kills } }
            }))
        );
        expect(getLivePlayer(GUEST)?.vitals.kills).toBe(3);
    }
});

it('tells the pages of an enemy\'s hit with the tick of the frame that decides it, once and only when it hits', async () => {
    const initial = createArenaWithPlayers([ATTACKER, GUEST]);
    const { runtime } = await mountDirectorScene({ ...initial, attacks: [createEyeAttack(initial, GUEST), createEyeAttack(initial, 'gone')] });
    mockMatch.publishEvent.mockClear();
    for (const elapsedMs of [0, 16, 16]) {
        now += elapsedMs;
        await act(async () => runFrame({ ...frameProps(), runtime }));
    }
    await waitForState(() => mockMatch.publishEvent.mock.calls.length > 0);
    expect(mockMatch.publishEvent.mock.calls).toMatchObject([[{
        kind: 'director-combat-tick',
        eyeHits: [{ hit: true, damage: 4, target: { sessionId: GUEST, vitals: { health: 96 } } }]
    }]]);
    expect(getLiveHealth(GUEST)).toBe(96);
});

it('shows a guest an enemy\'s hit without a snapshot, and takes the hit once when the snapshot follows', async () => {
    const { config, runtime, decided } = await mountGuestUnderEyeAttack();
    const news = toCombatTick({ eyeHits: [decided.acceptedAttack] });
    const snapshot = toArenaSnapshot(decided.state, 'arena-1', now);
    const [x, y, z] = runtime.localPlayer.position;
    const walkedTo: Vec3Tuple = [x + 1, y, z];
    runtime.localPlayer = { ...runtime.localPlayer, position: walkedTo };
    for (
        const arrive of [
            () => config.onEvent?.(toArenaEnvelope('event', 'director-session', news)),
            () => config.onSnapshot?.(toArenaEnvelope('snapshot', 'director-session', snapshot)),
            () => config.onEvent?.(toArenaEnvelope('event', 'director-session', news))
        ]
    ) {
        now += 16;
        await act(async () => arrive());
        await act(async () => runFrame({ ...frameProps(), runtime }));
        expect(runtime.localPlayer.vitals.health).toBe(96);
        expect(runtime.localPlayer.position[0]).toBeCloseTo(walkedTo[0], 1);
    }
});

it.each([
    { first: 'enemy', apartMs: 0 },
    { first: 'enemy', apartMs: 16 },
    { first: 'player', apartMs: 0 },
    { first: 'player', apartMs: 16 }
])('shows a guest both hits of one tick when the $first\'s came first, $apartMs ms apart', async ({ first, apartMs }) => {
    const { config, runtime, initial, cue } = await mountGuestUnderEyeAttack();
    const start = { ...initial, attacks: [cue] };
    const intent = createHitIntent({ attackerSessionId: ATTACKER, target: initial.players.find(({ sessionId }) => sessionId === session.sessionId)!, seq: 1 });
    const [enemyAt, playerAt] = first === 'enemy' ? [now, now + apartMs] : [now + apartMs, now];
    const judgeEnemy = (state: ArenaSimulationState) => resolveEyeAttackCue(state, cue, enemyAt);
    const judgePlayer = (state: ArenaSimulationState) => resolvePlayerHitIntent({ state, intent, nowEpochMs: playerAt });
    const eye = judgeEnemy(first === 'enemy' ? start : judgePlayer(start).state);
    const hit = judgePlayer(first === 'enemy' ? eye.state : start);
    if (!eye.accepted || !hit.accepted) {
        throw new Error('The fixture did not resolve.');
    }
    const news = toCombatTick({ hits: [hit.acceptedHit], eyeHits: [eye.acceptedAttack] });
    now += 125;
    await act(async () => config.onEvent?.(toArenaEnvelope('event', 'director-session', news)));
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(runtime.localPlayer.vitals.health).toBe(92.4);
    expect(runtime.arenaState.attacks).toEqual([]);
});

it('shows a hit guest the vitals and weapon its director accepted, and leaves the guest where it is', async () => {
    const initial = createArenaWithPlayers([ATTACKER, session.sessionId]);
    const { config, runtime } = await mountGuestScene(initial);
    await act(async () => runFrame({ ...frameProps(), runtime }));
    const { position } = runtime.localPlayer;
    const damageSounds = recordDamageSounds(runtime);

    now += 16;
    await receiveHits(config, [createAcceptedHit(initial)]);
    await act(async () => runFrame({ ...frameProps(), runtime }));

    expect(runtime.localPlayer.vitals).toMatchObject({ health: 60, lastDamagedAtEpochMs: now });
    expect(runtime.localPlayer.loadout.weaponKind).toBe('rail-lance');
    expect(damageSounds).toHaveLength(1);
    expect(position).not.toEqual([3, 1.72, 0]);
    expect(runtime.localPlayer.position).toEqual(position);
    expect(runtime.acceptedHitCount).toBe(1);
});

it('still shows a guest its hit when the director\'s snapshot came before the hit\'s own message', async () => {
    const initial = createArenaWithPlayers([ATTACKER, session.sessionId]);
    const { config, runtime } = await mountGuestScene(initial);
    await act(async () => runFrame({ ...frameProps(), runtime }));
    const damageSounds = recordDamageSounds(runtime);

    now += 16;
    const accepted = createAcceptedHit(initial);
    const damagedSnapshot = toArenaSnapshot(applyPlayerHitAccepted(initial, accepted), 'arena-1', now);
    await act(async () => config.onSnapshot?.(toArenaEnvelope('snapshot', 'director-session', damagedSnapshot)));
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(getLiveHealth(session.sessionId)).toBe(60);
    expect(runtime.acceptedHitCount).toBe(0);

    now += 125;
    await receiveHits(config, [accepted]);
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(runtime.acceptedHitCount).toBe(1);
    expect(damageSounds).toHaveLength(1);
    expect(arena.current!.remoteEvents.map((event) => event.kind)).toContain('player-hit');
    expect(getLiveHealth(session.sessionId)).toBe(60);
});

it('shows a guest a hit once when the director\'s snapshot before it still had the vitals from before the hit', async () => {
    const initial = createArenaWithPlayers([ATTACKER, session.sessionId]);
    const { config, runtime } = await mountGuestScene(initial);
    await act(async () => runFrame({ ...frameProps(), runtime }));
    const damageSounds = recordDamageSounds(runtime);

    now += 16;
    const accepted = createAcceptedHit(initial);
    const olderVitals = toArenaSnapshot({ ...initial, revision: accepted.revision }, 'arena-1', now);
    await act(async () => config.onSnapshot?.(toArenaEnvelope('snapshot', 'director-session', olderVitals)));
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(runtime.localPlayer.vitals.health).toBe(100);

    now += 125;
    await receiveHits(config, [accepted]);
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(runtime.localPlayer.vitals.health).toBe(60);
    expect(damageSounds).toHaveLength(1);
});

it('shows a guest every hit of the largest tick when both its messages come before one frame', async () => {
    const initial = createArenaWithPlayers([ATTACKER, session.sessionId]);
    const { config, runtime } = await mountGuestScene(initial);
    await act(async () => runFrame({ ...frameProps(), runtime }));
    const first = createAcceptedHit(initial);
    const hits = Array.from({ length: 32 }, (_, index) => ({ ...first, revision: first.revision + index }));

    now += 16;
    await receiveHits(config, hits.slice(0, 27));
    await receiveHits(config, hits.slice(27));
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(runtime.acceptedHitCount).toBe(32);
});

it('leaves a guest that has returned as the return set it when a hit judged before arrives', async () => {
    const initial = createArenaWithPlayers([ATTACKER, session.sessionId]);
    const { config, runtime } = await mountGuestScene(initial);
    now += 16;
    const late = createAcceptedHit(initial);
    const returnedVitals = { ...late.target.vitals, health: 100, deaths: 1, lastDamagedAtEpochMs: now + 1, respawnedAtEpochMs: now + 2 };
    const returned = {
        ...initial,
        revision: late.revision + 1,
        players: initial.players.map((player) => player.sessionId === session.sessionId ? { ...player, vitals: returnedVitals } : player)
    };
    await act(async () => config.onSnapshot?.(toArenaEnvelope('snapshot', 'director-session', toArenaSnapshot(returned, 'arena-1', now))));
    now += 16;
    await act(async () => runFrame({ ...frameProps(), runtime }));
    const { position, loadout } = runtime.localPlayer;
    const damageSounds = recordDamageSounds(runtime);

    await receiveHits(config, [late]);
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(runtime.acceptedHitCount).toBe(1);
    expect(runtime.localPlayer).toMatchObject({ position, loadout, vitals: { health: 100, deaths: 1 } });
    expect(damageSounds).toEqual([]);
});

it('keeps and sends a hit guest\'s damage when the director\'s next snapshot still has the vitals from before the hit', async () => {
    const initial = createArenaWithPlayers([ATTACKER, session.sessionId]);
    const { config, runtime } = await mountGuestScene(initial);
    await act(async () => runFrame({ ...frameProps(), runtime }));

    now += 16;
    const accepted = createAcceptedHit(initial);
    await receiveHits(config, [accepted]);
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

it('keeps the score of a guest whose page is away when the match ends, on the page of the host', async () => {
    const start = createUnmeasuredMatch('one');
    const { config, runtime } = await mountDirectorScene({ ...start, match: { ...start.match!, enrollment: 'open' } });
    now += 50_000;
    receiveGuestPose(config, 1);
    await act(async () => runFrame({ ...frameProps(), runtime }));
    const state = mockRallar.rooms.state();
    const room = state.currentRoom as GroupSnapshot;
    const left = { ...state, currentRoom: { ...room, activeSessions: room.activeSessions.filter(({ sessionId }) => sessionId !== GUEST) } };
    mockRallar.rooms.state.mockReturnValue(left);
    await act(async () => mockRallar.rooms.onChange.mock.calls.forEach(([listener]) => listener(left)));
    expect(getLivePlayer(GUEST)).toBeUndefined();
    now += 11_000;
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(arena.current!.getArenaSnapshot()?.match?.results).toContainEqual(expect.objectContaining({ sessionId: GUEST, scoreDelta: 7 }));
    expect(getLivePlayer(GUEST)).toBeUndefined();
});

it.each(['guest', 'director'] as const)('counts on from its totals when the %s reloads in a match, twice', async (role) => {
    let page = await mountInMatch(role, 'one');
    await showTotals(page.runtime, 191);
    for (const [earned, total] of [[40, 231], [9, 240]]) {
        page = await reloadInMatch(role, 'one');
        await showTotals(page.runtime, page.runtime.localPlayer.combat.score + earned);
        expect(getLastSentPose().score).toBe(total);
    }
});

it('shows its totals from the first frame, and adds them once whichever arenas it is shown', async () => {
    await showTotals((await mountInMatch('guest', 'one')).runtime, 191);
    await closePage();
    openPage();
    const { config, runtime } = await mountGuestScene(createInitialArenaState(44, now));
    let shownScore = 0;
    const onLocalCombatChange = (combat: { score: number; }) => shownScore = combat.score;
    await act(async () => runFrame({ ...frameProps(), onLocalCombatChange, runtime }));
    expect(shownScore).toBe(191);
    await showTotals(runtime, 216);
    for (const matchId of ['one', 'older', 'one']) {
        await receiveArena(config, createArenaInMatch(matchId));
        await act(async () => runFrame({ ...frameProps(), onLocalCombatChange, runtime }));
    }
    expect(runtime.localPlayer.combat.score).toBe(216);
});

it('keeps its kills and deaths while the director still sends the ones from before it stated them', async () => {
    const first = await mountInMatch('guest', 'one');
    first.runtime.localPlayer = { ...first.runtime.localPlayer, vitals: { ...first.runtime.localPlayer.vitals, kills: 3, deaths: 2 } };
    await showTotals(first.runtime, 191);
    const { config, runtime } = await reloadInMatch('guest', 'one');
    now += 100;
    await receiveArena(config, upsertPlayerPose(createArenaInMatch('one'), createPlayerPoseFixture(session.sessionId, 0, now), now));
    await showTotals(runtime, runtime.localPlayer.combat.score);
    expect(getLastSentPose()).toMatchObject({ score: 191, vitals: { kills: 3, deaths: 2 } });
});

it('shows the whole total when a tap scores before the first frame in the match', async () => {
    await showTotals((await mountInMatch('guest', 'one')).runtime, 191);
    await closePage();
    openPage();
    const { runtime } = await mountGuestScene(createArenaInMatch('one'));
    runtime.localPlayer = { ...runtime.localPlayer, combat: { ...runtime.localPlayer.combat, score: 25 } };
    let shownScore = 0;
    const onLocalCombatChange = (combat: { score: number; }) => shownScore = combat.score;
    await act(async () => fireLocalShot({ ...frameProps(), onLocalCombatChange, runtime }));
    expect(runtime.localPlayer.combat.score).toBeGreaterThanOrEqual(216);
    expect(shownScore).toBe(runtime.localPlayer.combat.score);
});

it.each(['a spectator', 'a tournament player'])('neither adds nor stores totals for %s', async (player) => {
    await showTotals((await mountInMatch('guest', 'one')).runtime, 191);
    const stored = sessionStorage.getItem(sessionStorage.key(0)!);
    await closePage();
    openPage();
    const { runtime } = await mountGuestScene(createArenaInMatch('one'));
    const props = player === 'a spectator' ? { spectating: true } : { tournament: { snapshot: createPlayingTournament(now), sendControls: () => {} } };
    await act(async () => runFrame({ ...frameProps(), ...props, runtime }));
    expect(runtime.localPlayer.combat.score).toBe(0);
    expect(sessionStorage.getItem(sessionStorage.key(0)!)).toBe(stored);
});

it('does not count its kills and deaths twice when the arena still holds the player from before the reload', async () => {
    const first = await mountInMatch('guest', 'one');
    first.runtime.localPlayer = { ...first.runtime.localPlayer, vitals: { ...first.runtime.localPlayer.vitals, kills: 3, deaths: 2 } };
    await showTotals(first.runtime, 191);
    await closePage();
    openPage();
    now += 2_000;
    const before = createPlayerPoseFixture(session.sessionId, 1, now);
    const arenaWithPlayer = upsertPlayerPose(createArenaInMatch('one'), { ...before, score: 191, vitals: { ...before.vitals!, kills: 3, deaths: 2 } }, now);
    const { runtime } = await mountGuestScene(arenaWithPlayer);
    for (let frame = 0; frame < 5; frame += 1) {
        now += 100;
        await act(async () => runFrame({ ...frameProps(), runtime }));
    }
    expect(getLastSentPose()).toMatchObject({ score: 191, vitals: { kills: 3, deaths: 2 } });
});

it.each([
    { reload: 'before it learns of the match', knowsMatch: false },
    { reload: 'with the match on its first frame', knowsMatch: true }
])('credits only the points since the start when it reloads while its start values are awaited, $reload', async ({ knowsMatch }) => {
    const first = await mountGuestScene(createInitialArenaState(44, now));
    await showTotals(first.runtime, 1_400);
    now += 40_000;
    const awaiting = createAwaitingArena({ awaited: true, startedAtEpochMs: now });
    now += 500;
    await receiveArena(first.config, awaiting);
    await showTotals(first.runtime, 1_440);
    await closePage();
    openPage();
    now += 3_000;
    const second = await mountGuestScene(knowsMatch ? awaiting : createInitialArenaState(44, now));
    await act(async () => runFrame({ ...frameProps(), runtime: second.runtime }));
    now += 300;
    await receiveArena(second.config, awaiting);
    await act(async () => runFrame({ ...frameProps(), runtime: second.runtime }));
    const accepted = upsertPlayerPose(awaiting, { ...getLastSentPose(), recentTotals: getLastSentTotals() }, now);
    expect(getLastSentPose().score).toBe(1_440);
    expect(accepted.match!.baseline[session.sessionId]).toMatchObject({ score: 1_400 });
});

it('still counts on when it is first shown an earlier match after the reload', async () => {
    await showTotals((await mountInMatch('guest', 'one')).runtime, 191);
    await closePage();
    openPage();
    const { config, runtime } = await mountGuestScene(createUnmeasuredMatch('earlier'));
    await act(async () => runFrame({ ...frameProps(), runtime }));
    await receiveArena(config, createArenaInMatch('one'));
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(runtime.localPlayer.combat.score).toBe(191);
});

it('keeps the points of earlier matches when it reloads in the next one before scoring, also when that did not measure it', async () => {
    const { config, runtime } = await mountInMatch('guest', 'one');
    await showTotals(runtime, 191);
    await receiveArena(config, createUnmeasuredMatch('two'));
    await act(async () => runFrame({ ...frameProps(), runtime }));
    await closePage();
    openPage();
    const reloaded = await mountGuestScene(createUnmeasuredMatch('two'));
    await act(async () => runFrame({ ...frameProps(), runtime: reloaded.runtime }));
    expect(reloaded.runtime.localPlayer.combat.score).toBe(191);
});

it('states its totals from its first pose after the reload, so a match that ends before it learns of it keeps them', async () => {
    const first = await mountInMatch('guest', 'one');
    first.runtime.localPlayer = { ...first.runtime.localPlayer, vitals: { ...first.runtime.localPlayer.vitals, kills: 3, deaths: 2 } };
    await showTotals(first.runtime, 191);
    await closePage();
    openPage();
    now += 8_000;
    const { runtime } = await mountGuestScene(createInitialArenaState(44, now));
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(getLastSentPose()).toMatchObject({ score: 191, vitals: { kills: 3, deaths: 2 } });
});

it('is not counted below zero when it reloads before its page drew a frame of the next match', async () => {
    await showTotals((await mountInMatch('guest', 'one')).runtime, 191);
    const next = createArenaInMatch('two');
    const measured = { sessionId: session.sessionId, username: 'player', score: 191, kills: 0, deaths: 0, joinedOrder: 0 };
    await closePage();
    openPage();
    const { runtime } = await mountGuestScene({ ...next, match: { ...next.match!, baseline: { [session.sessionId]: measured } } });
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(getLastSentPose().score).toBe(191);
});

it('takes no totals into the match of another room, nor into the arena before a room', async () => {
    const first = await mountInMatch('guest', 'one');
    first.runtime.localPlayer = { ...first.runtime.localPlayer, vitals: { ...first.runtime.localPlayer.vitals, kills: 3, deaths: 2 } };
    await showTotals(first.runtime, 191);
    for (const roomId of ['arena-2', undefined]) {
        await closePage();
        openPage();
        const { runtime } = await mountGuestScene(createInitialArenaState(44, now));
        await act(async () => runFrame({ ...frameProps(), roomId, runtime }));
        expect(runtime.localPlayer).toMatchObject({ combat: { score: 0 }, vitals: { kills: 0, deaths: 0 } });
    }
});

it('keeps its totals when its scene is built again in the match without a reload', async () => {
    await showTotals((await mountInMatch('guest', 'one')).runtime, 191);
    const runtime = createScene();
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(getLastSentPose().score).toBe(191);
});

it('keeps a hit from the last frame before the reload', async () => {
    const { runtime } = await mountInMatch('guest', 'one');
    const earned = await hitAnyTarget(runtime);
    const reloaded = await reloadInMatch('guest', 'one');
    expect(reloaded.runtime.localPlayer.combat.score).toBe(earned);
});

it('is not credited with its earlier totals in the next match of the room when it did not enter that', async () => {
    await showTotals((await mountInMatch('guest', 'one')).runtime, 191);
    await closePage();
    openPage();
    const next = createUnmeasuredMatch('two');
    const { runtime } = await mountGuestScene(next);
    await act(async () => runFrame({ ...frameProps(), runtime }));
    const over = finishArenaMatchIfDue(upsertPlayerPose(next, getLastSentPose(), now), now + 60_000);
    expect(over.match?.results).toEqual([]);
});

it('counts on after its match ended, as a page that never reloaded, and keeps nothing for the next reload', async () => {
    await showTotals((await mountInMatch('guest', 'one')).runtime, 191);
    await closePage();
    openPage();
    const arenaInMatch = createArenaInMatch('one');
    const over = { ...arenaInMatch, match: { ...arenaInMatch.match!, status: 'complete' as const, completedAtEpochMs: now, results: [] } };
    const { runtime } = await mountGuestScene(over);
    await act(async () => runFrame({ ...frameProps(), runtime }));
    expect(getLastSentPose().score).toBe(191);
    expect(sessionStorage.length).toBe(0);
});

it('forgets the totals when their match ends, and not when it is still shown an earlier match', async () => {
    const { config, runtime } = await mountInMatch('guest', 'one');
    await showTotals(runtime, 191);
    await receiveArena(config, createArenaInMatch('two'));
    await act(async () => runFrame({ ...frameProps(), runtime }));
    for (const [matchId, kept] of [['one', 1], ['two', 0]] as const) {
        const state = createArenaInMatch(matchId);
        await receiveArena(config, { ...state, match: { ...state.match!, status: 'complete', completedAtEpochMs: now, results: [] } });
        await act(async () => runFrame({ ...frameProps(), runtime }));
        expect(sessionStorage.length).toBe(kept);
    }
    expect(runtime.localPlayer.combat.score).toBe(191);
});

it('states the same total from a duplicated tab that takes the player over, not twice as much', async () => {
    await showTotals((await mountInMatch('guest', 'one')).runtime, 191);
    const played = getLastSentPose();
    await reloadInMatch('guest', 'one');
    const duplicate = getLastSentPose();
    const poses = [played, { ...duplicate, seq: played.seq + 1 }];
    const arenaOfHost = poses.reduce((state, pose) => upsertPlayerPose(state, pose, now), createArenaInMatch('one'));
    expect(arenaOfHost.players.map((player) => [player.sessionId, player.score])).toEqual([[session.sessionId, 191]]);
});

it('takes no totals of another tab or of another player', async () => {
    await showTotals((await mountInMatch('guest', 'one')).runtime, 191);
    await closePage();
    openPage();
    const { runtime } = await mountGuestScene(createArenaInMatch('one'));
    await act(async () => runFrame({ ...frameProps(), localSessionId: 'another-player', runtime }));
    expect(runtime.localPlayer.combat.score).toBe(0);

    sessionStorage.clear();
    const otherTab = await reloadInMatch('guest', 'one');
    expect(otherTab.runtime.localPlayer.combat.score).toBe(0);
});

it.each([
    ['text that is not JSON', () => 'not json'],
    ['nothing of the player', () => 'null'],
    ['a score that is text', (stored: string) => stored.replaceAll('"score":191', '"score":"191"')],
    ['no kills', (stored: string) => stored.replaceAll('"kills"', '"lost"')],
    ['no totals', (stored: string) => stored.replace(/\[.*\]/u, '[]')]
])('starts from zero when the tab holds %s', async (_held, corrupt) => {
    await showTotals((await mountInMatch('guest', 'one')).runtime, 191);
    const key = sessionStorage.key(0)!;
    const stored = sessionStorage.getItem(key)!;
    expect(corrupt(stored)).not.toBe(stored);
    sessionStorage.setItem(key, corrupt(stored));
    const { runtime } = await reloadInMatch('guest', 'one');
    expect(runtime.localPlayer.combat.score).toBe(0);
});

it('plays on when the tab refuses its storage', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('denied');
    });
    const { runtime } = await mountInMatch('guest', 'one');
    await showTotals(runtime, 40);
    expect(getLastSentPose().score).toBe(40);
});

/** A reload keeps the tab's storage and nothing else of the page. */
/** The director's own shot eliminates a weak guest in a frame whose pose was made before the kill. */
async function eliminateGuestFromDirectorScene(): Promise<ArenaSceneFixture> {
    const [x, y, z] = FALLBACK_ARENA_LAYOUT.spawnPoints[0];
    const guestPose = createPlayerPoseFixture(GUEST, 1, now);
    const weakGuestPose: PlayerPose = { ...guestPose, position: [x, y, z + 2], vitals: { ...guestPose.vitals!, health: 1 } };
    const initial = upsertPlayerPose(createArenaWithPlayers([session.sessionId]), weakGuestPose, now);
    const { config, runtime } = await mountDirectorScene(initial);
    mockMatch.sendIntent.mockImplementation(async (payload) => {
        await config.onIntent?.(toArenaEnvelope('intent', session.sessionId, payload));
        return { status: 'sent', transport: 'local' };
    });
    await act(async () => runFrame({ ...frameProps(), runtime }));

    now += 50;
    runtime.input.fire = true;
    const remotePlayers = new Map([[GUEST, { pose: weakGuestPose, lastSeenMonotonicMs: now }]]);
    await act(async () => runFrame({ ...frameProps(), remotePlayers, runtime }));
    runtime.input.fire = false;
    return { config, runtime };
}

async function reloadInMatch(role: 'guest' | 'director', matchId: string): Promise<ArenaSceneFixture> {
    await closePage();
    openPage();
    now += 5_000;
    return await mountInMatch(role, matchId);
}

async function mountInMatch(role: 'guest' | 'director', matchId: string): Promise<ArenaSceneFixture> {
    const mount = role === 'guest' ? mountGuestScene : mountDirectorScene;
    const fixture = await mount(createArenaInMatch(matchId));
    await act(async () => runFrame({ ...frameProps(), runtime: fixture.runtime }));
    now += 100;
    return fixture;
}

async function receiveArena(config: ArenaMatchConfig, state: ArenaSimulationState): Promise<void> {
    await act(async () => config.onSnapshot?.(toArenaEnvelope('snapshot', 'director-session', toArenaSnapshot(state, 'arena-1', now))));
}

function createArenaInMatch(matchId: string): ArenaSimulationState {
    const state = createAwaitingArena({ awaited: false, startedAtEpochMs: now });
    return { ...state, match: { ...state.match!, matchId } };
}

function createUnmeasuredMatch(matchId: string): ArenaSimulationState {
    const state = createArenaInMatch(matchId);
    return { ...state, match: { ...state.match!, baseline: {} } };
}

function openPage(): void {
    arena.reset();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
}

async function closePage(): Promise<void> {
    mounted?.runtime.stop();
    mounted?.engine.dispose();
    mounted = undefined;
    await arena.dispose();
}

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
        clock: { nowEpochMs: () => now, nowMonotonicMs: () => now, compareDeadline: compareTestDeadline(() => now) },
        tabStorage: createDefaultTabSessionStorage()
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

/** The damage sounds the page plays from here on. */
function recordDamageSounds(runtime: ArenaSceneRuntime): readonly ArenaAudioEvent[] {
    const sounds: ArenaAudioEvent[] = [];
    vi.spyOn(runtime.audio, 'play').mockImplementation((cue) => {
        if (cue.kind === 'damage') {
            sounds.push(cue);
        }
    });
    return sounds;
}

async function receiveHits(config: ArenaMatchConfig, hits: readonly PlayerHitAccepted[]): Promise<void> {
    await act(async () =>
        config.onEvent?.(toArenaEnvelope('event', 'director-session', {
            protocol: 'ar-eye-hunter.v1',
            kind: 'director-combat-tick',
            shots: [],
            hits
        }))
    );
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
        intent: createHitIntent({ attackerSessionId: ATTACKER, target: getLivePlayer(targetSessionId)!, seq })
    }));
}

/** The attacker fires a default pulse rifle from two metres away, straight at where the arena holds the target. */
function createHitIntent(
    { attackerSessionId, target, seq }: Readonly<{ attackerSessionId: string; target: PlayerArenaState; seq: number; }>
): PlayerHitIntent {
    const [x, y, z] = target.position;
    return {
        shot: {
            sessionId: attackerSessionId,
            username: attackerSessionId,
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

/** A guest's page that still holds the enemy's attack, and what the director decides of it. */
async function mountGuestUnderEyeAttack() {
    const initial = createArenaWithPlayers([ATTACKER, session.sessionId]);
    const cue = createEyeAttack(initial, session.sessionId);
    const fixture = await mountGuestScene({ ...initial, attacks: [cue] });
    await act(async () => runFrame({ ...frameProps(), runtime: fixture.runtime }));
    const decided = resolveEyeAttackCue({ ...initial, attacks: [cue] }, cue, now);
    if (!decided.accepted) {
        throw new Error('The attack fixture did not resolve.');
    }
    return { ...fixture, initial, cue, decided };
}

function toCombatTick({ hits = [], eyeHits = [] }: Partial<Pick<ArenaCombatTickMessage, 'hits' | 'eyeHits'>>): ArenaCombatTickMessage {
    return { protocol: 'ar-eye-hunter.v1', kind: 'director-combat-tick', shots: [], hits, eyeHits };
}

/** An enemy's attack that is due now, from two metres in front of where the arena holds the player. */
function createEyeAttack(state: ArenaSimulationState, targetSessionId: string): EyeAttackCue {
    const [x, y, z] = state.players.find((player) => player.sessionId === targetSessionId)?.position ?? [0, 1.72, 0];
    return {
        id: `cue-${targetSessionId}`,
        targetId: 'eye',
        targetSessionId,
        origin: [x, y, z - 2],
        aimPoint: [x, y, z],
        damage: 4,
        range: 50,
        coneRadians: 0.1,
        startsAtEpochMs: now - 500,
        firesAtEpochMs: now,
        expiresAtEpochMs: now + 420,
        revision: state.revision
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
        intent: createHitIntent({ attackerSessionId: ATTACKER, target, seq: 1 }),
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
