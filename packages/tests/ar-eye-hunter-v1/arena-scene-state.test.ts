import {
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

import type { ArenaSnapshot, EyeAttackCue, PlayerArenaState } from '@ar-eye-hunter/arena-contracts.ts';
import {
    createInitialArenaState,
    spawnWeaponPickup,
    toArenaSnapshot
} from '@ar-eye-hunter/simulation.ts';
import { ArenaSceneState } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-state.ts';
import { compareTestDeadline } from '../shared-web/compare-test-deadline.ts';

const initial = createInitialArenaState(44, 1_000);
const peer: ArenaSceneState.Authority = { roomId: 'arena', sessionId: 'host', epoch: 1, local: false, fresh: true, freshUntilEpochMs: 120_000 };
const director: ArenaSceneState.Authority = { ...peer, local: true };

function observation(snapshot: ArenaSnapshot | undefined, authority = peer): ArenaSceneState.Observation {
    return { snapshot, authority };
}

function activeSnapshot(): ArenaSnapshot {
    return {
        ...toArenaSnapshot(initial, 'arena', 2_000),
        match: {
            matchId: 'match',
            status: 'active',
            enrollment: 'open',
            durationMs: 60_000,
            directorSessionId: 'host',
            startedAtEpochMs: 2_000,
            endsAtEpochMs: 62_000,
            baseline: {}
        }
    };
}

/** The server's time; each test's frame times are the device's own. */
let serverEpochMs = 1_000;
const serverClock = { compareDeadline: compareTestDeadline(() => serverEpochMs) };

describe('scene authority and prediction', () => {
    beforeEach(() => {
        serverEpochMs = 1_000;
    });

    it('reconciles an accepted match despite a higher predicted revision and never completes it as a peer', () => {
        const scene = new ArenaSceneState(initial, serverClock);
        scene.reconcile(observation(undefined));
        scene.setPrediction({ ...initial, revision: 100 });
        scene.reconcile(observation(activeSnapshot()));
        scene.advance(100_000);
        expect(scene.getSimulation().match?.status).toBe('active');
        expect(scene.getSimulation().revision).toBe(1);
        expect(scene.canPublish()).toBe(false);
    });

    it('applies same-revision accepted players without resetting director pickup scheduling', () => {
        const scene = new ArenaSceneState(initial, serverClock);
        const snapshot = toArenaSnapshot(initial, 'arena', 1_000);
        scene.reconcile(observation(snapshot, director));
        const scheduled = scene.getSimulation().nextPickupAtEpochMs;
        const player = {
            sessionId: 'guest',
            username: 'bob',
            color: '#fff',
            score: 0,
            position: [1, 2, 3] as const,
            rotation: [0, 0, 0] as const,
            vitals: { health: 100, maxHealth: 100, kills: 0, deaths: 0 },
            loadout: { weaponKind: 'pulse-rifle' as const, tier: 1 },
            seq: 1,
            updatedAtEpochMs: 2_000
        };
        scene.reconcile(observation({ ...snapshot, sentAtEpochMs: 2_000, players: [player] }, director));
        expect(scene.getSimulation().players.map((value) => value.username)).toEqual(['bob']);
        expect(scene.getSimulation().nextPickupAtEpochMs).toBe(scheduled);
    });

    it('does not apply snapshot-represented events or local publication echoes twice', () => {
        const dropped = spawnWeaponPickup(initial, 2_000);
        const snapshot = toArenaSnapshot(dropped, 'arena', 2_000);
        const scene = new ArenaSceneState(initial, serverClock);
        scene.reconcile(observation(snapshot, director));
        for (const event of snapshot.events) {
            scene.applyEvent(event);
        }
        expect(scene.getSimulation().revision).toBe(snapshot.revision);
        expect(scene.getSimulation().pickups).toHaveLength(1);
        const published = toArenaSnapshot(scene.getSimulation(), 'arena', 4_000);
        scene.publishSnapshot(published, () => true);
        const scheduled = scene.getSimulation().nextPickupAtEpochMs;
        scene.reconcile(observation(published, director));
        expect(scene.getSimulation().nextPickupAtEpochMs).toBe(scheduled);
    });

    it('rebases a newly appointed director on canonical state instead of speculative history', () => {
        const scene = new ArenaSceneState(initial, serverClock);
        const snapshot = activeSnapshot();
        scene.reconcile(observation(snapshot));
        scene.setPrediction({ ...scene.getSimulation(), revision: 100, match: undefined });
        scene.reconcile(observation(snapshot, { ...director, sessionId: 'guest', epoch: 2 }));
        scene.advance(62_001);
        expect(scene.getSimulation().match?.status).toBe('complete');
        expect(scene.getSimulation().revision).toBeLessThan(100);
    });

    it('keeps a selected room frozen without fresh authority even when local prediction changes', () => {
        const scene = new ArenaSceneState(initial, serverClock);
        scene.reconcile(observation(activeSnapshot(), { ...director, fresh: false }));
        scene.advance(62_001);
        expect(scene.getSimulation().match?.status).toBe('active');
        expect(scene.canPublish()).toBe(false);
    });

    it('stops shared decisions when the observed director heartbeat expires between renders', () => {
        const scene = new ArenaSceneState(initial, serverClock);
        scene.reconcile(observation(activeSnapshot(), { ...director, freshUntilEpochMs: 3_000 }));
        serverEpochMs = 3_000;
        scene.advance(62_001);
        expect(scene.getSimulation().match?.status).toBe('active');
        expect(scene.canPublish()).toBe(false);
    });

    it.each([11_000, -11_000])('directs by server time on a device %i ms from the server', (skewMs) => {
        const scene = new ArenaSceneState(initial, serverClock);
        scene.reconcile(observation(toArenaSnapshot(initial, 'arena', 1_000), { ...director, freshUntilEpochMs: 10_000 }));
        const revision = scene.getSimulation().revision;
        serverEpochMs = 9_999;
        expect(scene.canPublish()).toBe(true);
        scene.advance(60_000 + skewMs);
        expect(scene.getSimulation().revision).toBeGreaterThan(revision);
        serverEpochMs = 10_000;
        expect(scene.canPublish()).toBe(false);
    });

    it('keeps the arena it shows, unmoved, while the page holds no server time', () => {
        const scene = new ArenaSceneState(initial, { compareDeadline: () => 'unavailable' });
        scene.reconcile(observation(activeSnapshot(), director));
        const shown = scene.getSimulation();
        scene.advance(62_001);
        expect(scene.canPublish()).toBe(false);
        expect(scene.getSimulation()).toBe(shown);
    });

    it('runs an isolated preview only when there is no selected room', () => {
        const scene = new ArenaSceneState(initial, serverClock);
        scene.reconcile(
            observation(undefined, { roomId: undefined, sessionId: undefined, epoch: undefined, local: false, fresh: false, freshUntilEpochMs: 0 })
        );
        scene.advance(60_000);
        expect(scene.getSimulation().wave.phase).toBe('active');
        expect(scene.canPublish()).toBe(false);
    });
});

describe('the enemies\' hits a director\'s page tells with its next publication', () => {
    beforeEach(() => {
        serverEpochMs = 1_000;
    });

    it('tells of a hit with one publication only', () => {
        const scene = createSceneWithUntoldHit();
        expect(publishAndReadHits(scene, true)).toEqual(['cue']);
        expect(publishAndReadHits(scene, true)).toEqual([]);
    });

    it('keeps a hit whose publication was refused for the next one', () => {
        const scene = createSceneWithUntoldHit();
        expect(publishAndReadHits(scene, false)).toEqual(['cue']);
        expect(publishAndReadHits(scene, true)).toEqual(['cue']);
    });

    it('does not tell of a hit in the arena it held before it took another', () => {
        const scene = createSceneWithUntoldHit();
        scene.reconcile(observation(toArenaSnapshot(initial, 'arena', 3_000), director));
        scene.advance(3_016);
        expect(publishAndReadHits(scene, true)).toEqual([]);
    });

    it('does not tell the next room of a hit in the last one when it has no arena yet', () => {
        const scene = createSceneWithUntoldHit();
        scene.reconcile(observation(undefined, { ...director, roomId: 'next', epoch: 2 }));
        scene.advance(3_016);
        expect(publishAndReadHits(scene, true)).toEqual([]);
    });
});

/** A director's page whose last step decided an enemy's hit on a guest. */
function createSceneWithUntoldHit(): ArenaSceneState {
    const guest: PlayerArenaState = {
        sessionId: 'guest',
        username: 'bob',
        color: '#fff',
        score: 0,
        position: [0, 1.72, 0],
        rotation: [0, 0, 0],
        vitals: { health: 100, maxHealth: 100, kills: 0, deaths: 0 },
        loadout: { weaponKind: 'pulse-rifle', tier: 1 },
        seq: 1,
        updatedAtEpochMs: 2_000
    };
    const cue: EyeAttackCue = {
        id: 'cue',
        targetId: 'eye',
        targetSessionId: guest.sessionId,
        origin: [0, 1.72, -2],
        aimPoint: guest.position,
        damage: 4,
        range: 50,
        coneRadians: 0.1,
        startsAtEpochMs: 1_500,
        firesAtEpochMs: 2_000,
        expiresAtEpochMs: 2_420,
        revision: initial.revision
    };
    const scene = new ArenaSceneState(initial, serverClock);
    scene.reconcile(observation(toArenaSnapshot({ ...initial, players: [guest], attacks: [cue] }, 'arena', 2_000), director));
    scene.advance(2_016);
    return scene;
}

function publishAndReadHits(scene: ArenaSceneState, taken: boolean): readonly string[] {
    let told: readonly string[] = [];
    scene.publishSnapshot(toArenaSnapshot(scene.getSimulation(), 'arena', 3_016), (_snapshot, _expected, eyeHits = []) => {
        told = eyeHits.map((accepted) => accepted.cue.id);
        return taken;
    });
    return told;
}
