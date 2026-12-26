import { validateRallarJsonPayload } from '@shared/api/rallar-validation.ts';
import { describe, expect, it } from 'vitest';

import type { ArenaEvent, ArenaLayoutProp, ShotIntent, Vec3Tuple } from '@ar-eye-hunter/arena-contracts.ts';
import { blocksShot, FALLBACK_ARENA_LAYOUT, validateArenaLayoutSpec } from '@ar-eye-hunter/arena-layout.ts';
import { finishArenaMatchIfDue, startArenaMatch } from '@ar-eye-hunter/arena-match.ts';
import {
    createInitialCombatState,
    createInitialPlayerState,
    createInitialVitalsState,
    stepLocalPlayer
} from '@ar-eye-hunter/arena-player-state.ts';
import { createTarget, resolveShot } from '@ar-eye-hunter/arena-targets.ts';
import { createInitialLoadoutState } from '@ar-eye-hunter/arena-weapons.ts';
import {
    applyArenaEvent,
    applyPlayerHitAccepted,
    createInitialArenaState,
    resolveEyeAttackCue,
    resolvePickupIntent,
    resolvePlayerHitIntent,
    spawnWeaponPickup,
    stepArenaDirectorState,
    toArenaSnapshot,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';

describe('AR Eye Hunter simulation', () => {
    it('places one target per seed and index', () => {
        expect(createTarget({ id: 't', index: 0, seed: 7, nowEpochMs: 1_000_000 })).toEqual({
            id: 't',
            position: [14.279, 4.717, 0.047],
            velocity: [0.003, 0.514, -0.773],
            radius: 0.86,
            health: 3,
            maxHealth: 3,
            rarity: 'rift',
            phase: 1.5074944029756816,
            color: '#ff3df2',
            threat: {
                kind: 'beam-sentry',
                damage: 3.6,
                range: 68,
                coneRadians: 0.085,
                windupMs: 1015,
                cooldownMs: 4070,
                nextAttackAtEpochMs: 1_000_900
            },
            bountyUntilEpochMs: undefined
        });
        expect(createTarget({ id: 't', index: 5, seed: 20_260_101, nowEpochMs: 1_000_000 })).toEqual({
            id: 't',
            position: [-21.585, 5.229, 16.036],
            velocity: [0.698, 0.892, 0.841],
            radius: 0.62,
            health: 1,
            maxHealth: 1,
            rarity: 'common',
            phase: 0.8061496870731326,
            color: '#00c2a8',
            threat: undefined,
            bountyUntilEpochMs: undefined
        });
    });

    it('accelerates fast FPS movement and applies dash cooldowns', () => {
        const now = 1_000;
        const player = createInitialPlayerState(now);

        const next = stepLocalPlayer({
            player,
            input: {
                moveX: 0,
                moveZ: 1,
                sprint: true,
                dash: true,
                slide: false,
                jump: false,
                fire: false,
                altFire: false,
                overdrive: false,
                pause: false
            },
            dtMs: 100,
            nowEpochMs: now
        });

        expect(next.position[2]).toBeGreaterThan(player.position[2]);
        expect(next.velocity[2]).toBeGreaterThan(10);
        expect(next.combat.dashReadyAtEpochMs).toBeGreaterThan(now);
        expect(next.combat.energy).toBeLessThan(player.combat.energy);
    });

    it('resolves target hits with score, combo, overdrive, and revision', () => {
        const now = 5_000;
        const state = createInitialArenaState(123, now);
        const target = state.targets[0];
        const origin: Vec3Tuple = [
            target.position[0],
            target.position[1],
            target.position[2] - 8
        ];
        const shot: ShotIntent = {
            sessionId: 'alice',
            username: 'alice',
            color: '#00c2a8',
            origin,
            direction: [0, 0, 1],
            seq: 1,
            sentAtEpochMs: now,
            weaponKind: 'pulse-rifle' as const
        };

        const result = resolveShot({ state, combat: createInitialCombatState(), shot, nowEpochMs: now });

        expect(result.accepted.hit).toBe(true);
        expect(result.accepted.targetId).toBe(target.id);
        expect(result.combat.score).toBeGreaterThan(0);
        expect(result.combat.combo).toBe(1);
        expect(result.combat.overdrive).toBeGreaterThan(0);
        expect(result.state.revision).toBe(state.revision + 1);
    });

    it('keeps misses responsive without awarding score', () => {
        const now = 8_000;
        const state = createInitialArenaState(456, now);
        const shot: ShotIntent = {
            sessionId: 'alice',
            username: 'alice',
            color: '#00c2a8',
            origin: [0, 2, 0],
            direction: [0, 1, 0],
            seq: 1,
            sentAtEpochMs: now,
            weaponKind: 'pulse-rifle' as const
        };

        const result = resolveShot({ state, combat: createInitialCombatState(), shot, nowEpochMs: now });

        expect(result.accepted.hit).toBe(false);
        expect(result.combat.score).toBe(0);
        expect(result.state).toBe(state);
    });

    it('applies arena events to spawn and mutate targets', () => {
        const now = 10_000;
        const state = createInitialArenaState(789, now);
        const spawn: ArenaEvent = {
            id: 'event-1',
            kind: 'spawn-eye',
            position: [3, 4, 5],
            rarity: 'volatile',
            startsAtEpochMs: now,
            expiresAtEpochMs: now + 8_000,
            revision: state.revision + 1,
            source: 'ai'
        };

        const spawned = applyArenaEvent(state, spawn);
        const mutate: ArenaEvent = {
            id: 'event-2',
            kind: 'combo-bounty',
            targetId: spawned.targets[0].id,
            startsAtEpochMs: now + 100,
            expiresAtEpochMs: now + 9_000,
            revision: spawned.revision + 1,
            source: 'ai'
        };
        const mutated = applyArenaEvent(spawned, mutate);

        expect(spawned.targets.length).toBe(state.targets.length + 1);
        expect(spawned.activeEvent?.kind).toBe('spawn-eye');
        expect(mutated.targets[0].rarity).toBe('bounty');
        expect(mutated.events.map((event) => event.id)).toContain('event-2');
    });

    it('uses the 120m arena bounds for FPS movement', () => {
        const now = 20_000;
        const player = {
            ...createInitialPlayerState(now),
            position: [59.5, 1.72, 59.5] as Vec3Tuple,
            yaw: Math.PI / 4
        };

        const next = stepLocalPlayer({
            player,
            input: {
                moveX: 1,
                moveZ: 1,
                sprint: true,
                dash: true,
                slide: false,
                jump: false,
                fire: false,
                altFire: false,
                overdrive: false,
                pause: false
            },
            dtMs: 500,
            nowEpochMs: now,
            arenaHalfSize: 60
        });

        expect(Math.abs(next.position[0])).toBeLessThanOrEqual(60);
        expect(Math.abs(next.position[2])).toBeLessThanOrEqual(60);
    });

    it('validates PvP hits, eliminations, kill/death scoring, and respawn', () => {
        const now = 30_000;
        const base = createInitialArenaState(999, now);
        const attackerVitals = createInitialVitalsState();
        const targetVitals = createInitialVitalsState();
        const stateWithPlayers = upsertPlayerPose(
            upsertPlayerPose(base, {
                sessionId: 'attacker',
                username: 'attacker',
                color: '#00e5ff',
                position: [0, 1.72, 0],
                rotation: [0, 0, 0],
                vitals: attackerVitals,
                loadout: { ...createInitialLoadoutState(), weaponKind: 'rail-lance', tier: 3 },
                seq: 1,
                sentAtEpochMs: now
            }, now),
            {
                sessionId: 'target',
                username: 'target',
                color: '#ff3df2',
                position: [0, 1.72, 9],
                rotation: [0, Math.PI, 0],
                vitals: targetVitals,
                loadout: createInitialLoadoutState(),
                seq: 1,
                sentAtEpochMs: now
            },
            now
        );

        const first = resolvePlayerHitIntent({
            state: stateWithPlayers,
            nowEpochMs: now,
            intent: {
                shot: {
                    sessionId: 'attacker',
                    username: 'attacker',
                    color: '#00e5ff',
                    origin: [0, 1.72, 0],
                    direction: [0, 0, 1],
                    weaponKind: 'rail-lance',
                    seq: 1,
                    sentAtEpochMs: now
                },
                targetSessionId: 'target',
                predictedImpact: [0, 1.72, 9],
                sentAtEpochMs: now
            }
        });
        expect(first.accepted).toBe(true);
        if (!first.accepted) {
            return;
        }
        expect(first.acceptedHit.damage).toBe(6.9);
        expect(first.acceptedHit.target.vitals.health).toBe(93.1);
        expect(first.acceptedHit.eliminated).toBe(false);

        const second = resolvePlayerHitIntent({
            state: first.state,
            nowEpochMs: now + 200,
            intent: {
                shot: {
                    sessionId: 'attacker',
                    username: 'attacker',
                    color: '#00e5ff',
                    origin: [0, 1.72, 0],
                    direction: [0, 0, 1],
                    weaponKind: 'rail-lance',
                    overdrive: true,
                    seq: 2,
                    sentAtEpochMs: now + 200
                },
                targetSessionId: 'target',
                predictedImpact: [0, 1.72, 9],
                sentAtEpochMs: now + 200
            }
        });

        expect(second.accepted).toBe(true);
        if (!second.accepted) {
            return;
        }
        expect(second.acceptedHit.damage).toBe(9.32);
        expect(second.acceptedHit.target.vitals.health).toBe(83.78);
        expect(second.acceptedHit.eliminated).toBe(false);
        expect(second.acceptedHit.target.vitals.deaths).toBe(0);
        expect(second.acceptedHit.attacker.vitals.kills).toBe(0);
        expect(applyPlayerHitAccepted(second.state, first.acceptedHit)).toEqual(second.state);

        const returned = resolvePlayerHitIntent({
            state: first.state,
            nowEpochMs: now + 100,
            intent: {
                shot: {
                    sessionId: 'target',
                    username: 'target',
                    color: '#ff3df2',
                    origin: [0, 1.72, 9],
                    direction: [0, 0, -1],
                    weaponKind: 'pulse-rifle',
                    seq: 1,
                    sentAtEpochMs: now + 100
                },
                targetSessionId: 'attacker',
                predictedImpact: [0, 1.72, 0],
                sentAtEpochMs: now + 100
            }
        });
        expect(returned.accepted).toBe(true);
        const heldTarget = returned.state.players.find((player) => player.sessionId === 'target')!;
        const erased = upsertPlayerPose(returned.state, { ...heldTarget, vitals: targetVitals, seq: 2, sentAtEpochMs: now + 150 }, now + 150);
        const repaired = applyPlayerHitAccepted(erased, first.acceptedHit);
        expect(repaired.players.find((player) => player.sessionId === 'target')?.vitals.health).toBe(93.1);
        expect(repaired.players.find((player) => player.sessionId === 'attacker')?.vitals).toMatchObject({
            health: 96.4,
            lastDamagedAtEpochMs: now + 100
        });

        let current = second.state;
        let finalHit = second.acceptedHit;
        for (let seq = 3; seq <= 15; seq += 1) {
            const next = resolvePlayerHitIntent({
                state: current,
                nowEpochMs: now + seq * 200,
                intent: {
                    shot: {
                        sessionId: 'attacker',
                        username: 'attacker',
                        color: '#00e5ff',
                        origin: [0, 1.72, 0],
                        direction: [0, 0, 1],
                        weaponKind: 'rail-lance',
                        seq,
                        sentAtEpochMs: now + seq * 200
                    },
                    targetSessionId: 'target',
                    predictedImpact: [0, 1.72, 9],
                    sentAtEpochMs: now + seq * 200
                }
            });
            expect(next.accepted).toBe(true);
            if (!next.accepted) {
                return;
            }
            current = next.state;
            finalHit = next.acceptedHit;
        }
        expect(finalHit.eliminated).toBe(true);
        expect(finalHit.target.vitals.deaths).toBe(1);
        expect(finalHit.attacker.vitals.kills).toBe(1);

        const blockedWhileDead = resolvePlayerHitIntent({
            state: current,
            nowEpochMs: now + 300,
            intent: {
                shot: {
                    sessionId: 'attacker',
                    username: 'attacker',
                    color: '#00e5ff',
                    origin: [0, 1.72, 0],
                    direction: [0, 0, 1],
                    weaponKind: 'rail-lance',
                    seq: 3,
                    sentAtEpochMs: now + 300
                },
                targetSessionId: 'target',
                predictedImpact: [0, 1.72, 9],
                sentAtEpochMs: now + 300
            }
        });
        expect(blockedWhileDead.accepted).toBe(false);

        const respawned = stepArenaDirectorState(current, now + 5_000);
        const target = respawned.players.find((player) => player.sessionId === 'target');
        expect(target?.vitals.health).toBe(target?.vitals.maxHealth);
        expect(target?.vitals.respawnedAtEpochMs).toBeGreaterThan(now);
    });

    it('spawns, expires, and accepts automatic weapon pickups with replacement loadouts', () => {
        const now = 40_000;
        const withPickup = spawnWeaponPickup(createInitialArenaState(44, now), now, 'audit-pea-shooter');
        const pickup = withPickup.pickups[0];
        const withPlayer = upsertPlayerPose(withPickup, {
            sessionId: 'picker',
            username: 'picker',
            color: '#49ff86',
            position: pickup.position,
            rotation: [0, 0, 0],
            vitals: createInitialVitalsState(),
            loadout: { ...createInitialLoadoutState(), weaponKind: 'rail-lance', tier: 3 },
            seq: 1,
            sentAtEpochMs: now
        }, now);

        const accepted = resolvePickupIntent(withPlayer, {
            pickupId: pickup.id,
            sessionId: 'picker',
            position: pickup.position,
            seq: 1,
            sentAtEpochMs: now + 50
        }, now + 50);

        expect(accepted.accepted).toBe(true);
        if (!accepted.accepted) {
            return;
        }
        expect(accepted.acceptedPickup.player.loadout.weaponKind).toBe('audit-pea-shooter');
        expect(accepted.acceptedPickup.pickup.pickedBySessionId).toBe('picker');

        const duplicate = resolvePickupIntent(accepted.state, {
            pickupId: pickup.id,
            sessionId: 'picker',
            position: pickup.position,
            seq: 2,
            sentAtEpochMs: now + 60
        }, now + 60);
        expect(duplicate.accepted).toBe(false);
    });

    it('validates AI-style arena layouts and blocks shots against cover props', () => {
        const validation = validateArenaLayoutSpec({
            id: 'oversized-ai-box',
            revision: 2,
            name: 'AI tried to rent a continent',
            halfSize: 500,
            theme: {
                base: '#000000',
                grid: '#49ff86',
                accent: '#00e5ff',
                warning: '#ff3df2',
                reward: '#ffe66d'
            },
            spawnPoints: [
                [-45, 1.72, -45],
                [45, 1.72, 45]
            ],
            pickupAnchors: [
                { id: 'a', position: [0, 1, 0] },
                { id: 'b', position: [10, 1, 0] },
                { id: 'c', position: [-10, 1, 0] }
            ],
            props: [{
                id: 'cover',
                kind: 'cover',
                position: [0, 1, 4],
                size: [4, 3, 2],
                blocksShots: true
            }],
            signs: []
        });

        expect(validation.ok).toBe(true);
        expect(validation.layout.halfSize).toBe(72);
        expect(validation.layout.spawnPoints[0][0]).toBeGreaterThanOrEqual(-72);
        expect(blocksShot(validation.layout, [0, 1.72, 0], [0, 1.72, 8])).toBe(true);

        const fallback = validateArenaLayoutSpec({
            halfSize: 40,
            spawnPoints: [[0, 1.72, 0]],
            pickupAnchors: []
        });
        expect(fallback.ok).toBe(false);
        expect(fallback.layout.id).toBe(FALLBACK_ARENA_LAYOUT.id);
    });

    it('materializes accepted AI weapon-drop events as bounded pickups', () => {
        const now = 50_000;
        const state = createInitialArenaState(77, now);
        const dropped = applyArenaEvent(state, {
            id: 'ai-drop-1',
            kind: 'weapon-drop',
            position: [6, 1.05, 6],
            startsAtEpochMs: now,
            expiresAtEpochMs: now + 8_000,
            revision: state.revision + 1,
            source: 'ai',
            headline: 'Mandatory fun crate inbound'
        });

        expect(dropped.pickups).toHaveLength(1);
        expect(dropped.pickups[0].id).toContain('ai-drop-1');
        expect(dropped.pickups[0].position).toEqual([6, 1.05, 6]);
    });

    it('starts with a 120m fallback arena and wave escalation state', () => {
        const now = 60_000;
        const state = createInitialArenaState(101, now);

        expect(FALLBACK_ARENA_LAYOUT.halfSize).toBe(60);
        expect(state.layout.halfSize).toBe(60);
        expect(state.wave.number).toBe(1);
        expect(state.wave.phase).toBe('warmup');
        expect(state.targets.some((target) => target.threat?.kind === 'beam-sentry')).toBe(true);
    });

    it('emits Rallar JSON-compatible arena snapshots', () => {
        const now = 65_000;
        const snapshot = toArenaSnapshot(createInitialArenaState(101, now), 'arena-1', now);

        const validation = validateRallarJsonPayload(snapshot, { path: '$' });

        expect(validation.ok).toBe(true);
    });

    it('schedules hostile beam-eye windups and damages visible players after telegraph', () => {
        const now = 70_000;
        const base = createInitialArenaState(202, now);
        const hostile = base.targets.find((target) => target.threat?.kind === 'beam-sentry');
        expect(hostile).toBeTruthy();
        if (!hostile) {
            return;
        }
        const withPlayer = upsertPlayerPose(base, {
            sessionId: 'victim',
            username: 'victim',
            color: '#ff3df2',
            position: [
                hostile.position[0],
                1.72,
                hostile.position[2] + 18
            ],
            rotation: [0, Math.PI, 0],
            vitals: createInitialVitalsState(),
            loadout: createInitialLoadoutState(),
            seq: 1,
            sentAtEpochMs: now
        }, now);

        const active = stepArenaDirectorState({
            ...withPlayer,
            wave: {
                ...withPlayer.wave,
                phase: 'active',
                nextPhaseAtEpochMs: now + 20_000
            },
            targets: withPlayer.targets.map((target) =>
                target.id === hostile.id && target.threat
                    ? {
                        ...target,
                        threat: {
                            ...target.threat,
                            nextAttackAtEpochMs: now
                        }
                    }
                    : target
            )
        }, now);

        expect(active.attacks).toHaveLength(1);
        expect(active.attacks[0].targetId).toBe(hostile.id);
        expect(active.activeEvent?.kind).toBe('eye-attack-windup');

        const fired = resolveEyeAttackCue(active, active.attacks[0], active.attacks[0].firesAtEpochMs);
        expect(fired.accepted).toBe(true);
        if (!fired.accepted) {
            return;
        }
        expect(fired.acceptedAttack.hit).toBe(true);
        expect(fired.acceptedAttack.damage).toBe(3.6);
        expect(fired.acceptedAttack.target?.vitals.health).toBe(96.4);
        expect(fired.state.activeEvent?.kind).toBe('eye-attack-hit');
    });

    it('runs a timed director match with score deltas and deterministic tie-breaks', () => {
        const now = 90_000;
        let state = createInitialArenaState(404, now);
        state = upsertPlayerPose(state, {
            sessionId: 'alpha',
            username: 'alpha',
            color: '#49ff86',
            position: [0, 1.72, 0],
            rotation: [0, 0, 0],
            vitals: { ...createInitialVitalsState(), kills: 1, deaths: 1 },
            loadout: createInitialLoadoutState(),
            score: 40,
            seq: 1,
            sentAtEpochMs: now
        }, now);
        state = upsertPlayerPose(state, {
            sessionId: 'beta',
            username: 'beta',
            color: '#00e5ff',
            position: [3, 1.72, 0],
            rotation: [0, 0, 0],
            vitals: { ...createInitialVitalsState(), kills: 0, deaths: 0 },
            loadout: createInitialLoadoutState(),
            score: 20,
            seq: 1,
            sentAtEpochMs: now
        }, now);

        const started = startArenaMatch(state, {
            matchId: 'match:test',
            directorSessionId: 'alpha',
            durationMs: 60_000,
            sentAtEpochMs: now
        }, now);

        expect(started.accepted).toBe(true);
        if (!started.accepted) {
            return;
        }
        expect(started.state.match?.status).toBe('active');
        expect(started.state.match?.baseline['alpha']?.score).toBe(40);

        const progressed = upsertPlayerPose(
            upsertPlayerPose(started.state, {
                sessionId: 'alpha',
                username: 'alpha',
                color: '#49ff86',
                position: [0, 1.72, 0],
                rotation: [0, 0, 0],
                vitals: { ...createInitialVitalsState(), kills: 3, deaths: 1 },
                loadout: createInitialLoadoutState(),
                score: 100,
                seq: 2,
                sentAtEpochMs: now + 60_050
            }, now + 60_050),
            {
                sessionId: 'beta',
                username: 'beta',
                color: '#00e5ff',
                position: [3, 1.72, 0],
                rotation: [0, 0, 0],
                vitals: { ...createInitialVitalsState(), kills: 4, deaths: 0 },
                loadout: createInitialLoadoutState(),
                score: 80,
                seq: 2,
                sentAtEpochMs: now + 60_050
            },
            now + 60_050
        );
        const finished = finishArenaMatchIfDue(progressed, now + 60_050);

        expect(finished.match?.status).toBe('complete');
        expect(finished.match?.results?.[0]).toMatchObject({
            sessionId: 'beta',
            scoreDelta: 60,
            killsDelta: 4,
            deathsDelta: 0,
            rank: 1
        });
        expect(finished.activeEvent?.kind).toBe('match-ended');
    });

    it('lets cover block hostile beam-eye damage as a dodge', () => {
        const now = 80_000;
        const base = createInitialArenaState(303, now);
        const hostile = base.targets.find((target) => target.threat?.kind === 'beam-sentry');
        expect(hostile).toBeTruthy();
        if (!hostile) {
            return;
        }
        const withCover = {
            ...base,
            layout: {
                ...base.layout,
                props: [{
                    id: 'beam-cover',
                    kind: 'cover',
                    position: [hostile.position[0], 1.5, hostile.position[2] + 8],
                    size: [8, 4, 1.5],
                    blocksShots: true
                }] satisfies readonly ArenaLayoutProp[]
            }
        };
        const withPlayer = upsertPlayerPose(withCover, {
            sessionId: 'dodger',
            username: 'dodger',
            color: '#49ff86',
            position: [hostile.position[0], 1.72, hostile.position[2] + 18],
            rotation: [0, Math.PI, 0],
            vitals: createInitialVitalsState(),
            loadout: createInitialLoadoutState(),
            seq: 1,
            sentAtEpochMs: now
        }, now);
        const cue = {
            id: 'cue-cover-test',
            targetId: hostile.id,
            targetSessionId: 'dodger',
            origin: hostile.position,
            aimPoint: [hostile.position[0], 1.72, hostile.position[2] + 18] as Vec3Tuple,
            damage: 24,
            range: 60,
            coneRadians: 0.08,
            startsAtEpochMs: now,
            firesAtEpochMs: now + 900,
            expiresAtEpochMs: now + 1_200,
            revision: withPlayer.revision + 1
        };

        const fired = resolveEyeAttackCue(
            {
                ...withPlayer,
                attacks: [cue]
            },
            cue,
            cue.firesAtEpochMs
        );

        expect(fired.accepted).toBe(true);
        if (!fired.accepted) {
            return;
        }
        expect(fired.acceptedAttack.hit).toBe(false);
        expect(fired.state.players.find((player) => player.sessionId === 'dodger')?.vitals.health).toBe(100);
        expect(fired.state.activeEvent?.kind).toBe('eye-attack-dodged');
    });
});
