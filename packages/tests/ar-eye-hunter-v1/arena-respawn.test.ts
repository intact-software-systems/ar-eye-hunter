// @vitest-environment happy-dom
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ArenaSimulationState, ArenaSnapshot, PlayerHitAccepted, Vec3Tuple } from '@ar-eye-hunter/arena-contracts.ts';
import { pickSpawnPoint } from '@ar-eye-hunter/arena-layout.ts';
import {
    createInitialArenaState,
    hydrateArenaSnapshot,
    PLAYER_RESPAWN_MS,
    toArenaSnapshot,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';
import { createDefaultArenaAudioSettings } from '../../../apps/ar-eye-hunter-v1/src/game/arena-audio.ts';
import type { PlayerPose, RemotePlayer } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { createDefaultMobileControlSettings } from '../../../apps/ar-eye-hunter-v1/src/game/mobile-input.ts';
import type { BabylonArenaProps } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-contracts.ts';
import { ArenaSceneRuntime } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-runtime.ts';
import { runFrame } from '../../../apps/ar-eye-hunter-v1/src/game/scene/arena-scene-step.ts';
import { compareTestDeadline } from '../shared-web/compare-test-deadline.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

const HOST = 'host-session';
const GUEST = 'guest-session';
const START_EPOCH_MS = 1_800_000_000_000;
const FRAME_MS = 16;
const FELL_AT: Vec3Tuple = [7, 1.72, 3];
const RESPAWN_AT_EPOCH_MS = START_EPOCH_MS + PLAYER_RESPAWN_MS;

const clock = { nowEpochMs: START_EPOCH_MS };
const engines: NullEngine[] = [];

beforeEach(() => {
    clock.nowEpochMs = START_EPOCH_MS;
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
});

afterEach(() => engines.splice(0).forEach((engine) => engine.dispose()));

describe('an eliminated player', () => {
    it('comes back at a spawn point in a preview without a room', () => {
        const page = new ArenaPage(HOST, { roomId: undefined, directs: false });
        page.show(eliminate(createQuietArena([HOST]), HOST));
        expectRespawnOnce(playUntilRespawned([page], page, 0), HOST);
    });

    it.each([10, 50, 200])('comes back at a spawn point on the page that directs, %d ms from the guest', (delayMs) => {
        const { host, guest } = createRoom(HOST);
        expectRespawnOnce(playUntilRespawned([host, guest], host, delayMs), HOST);
    });

    it.each([10, 50, 200])('comes back at a spawn point as a guest %d ms from the director', (delayMs) => {
        const { host, guest } = createRoom(GUEST);
        expectRespawnOnce(playUntilRespawned([host, guest], guest, delayMs), GUEST);
        expect(hostHeld(host, GUEST)).toMatchObject({
            position: spawnPointOf(GUEST),
            vitals: { health: 100, respawnedAtEpochMs: RESPAWN_AT_EPOCH_MS }
        });
    });

    it('comes back as a guest at the same time when the director leaves meanwhile', () => {
        const { host, guest } = createRoom(GUEST);
        playFrames([host, guest], 20, 50);
        guest.loseDirector();
        expectRespawnOnce(playUntilRespawned([guest], guest, 50), GUEST);
    });

    it.each([10, 50, 200, 900])('stays out, and returns once, when an older pose arrives late, %d ms from the director', (delayMs) => {
        const { host, guest } = createRoom(undefined);
        playFrames([host, guest], 20, delayMs);
        host.publish(toArenaSnapshot(eliminate(hydrateArenaSnapshot(host.arena), GUEST), 'arena', clock.nowEpochMs));
        const seen = { onHost: new Set<number | undefined>(), returns: 0 };
        while (clock.nowEpochMs + FRAME_MS < RESPAWN_AT_EPOCH_MS + 2_500) {
            const { health } = guest.runtime.localPlayer.vitals;
            playFrames([host, guest], 1, delayMs);
            seen.returns += health === 0 && guest.runtime.localPlayer.vitals.health > 0 ? 1 : 0;
            if (clock.nowEpochMs < RESPAWN_AT_EPOCH_MS) {
                seen.onHost.add(hostHeld(host, GUEST)?.vitals.health);
            }
        }
        expect(seen).toEqual({ onHost: new Set([0]), returns: 1 });
        expect(hostHeld(host, GUEST)?.vitals).toMatchObject({ health: 100, deaths: 1 });
        expect(host.arena.events.filter((event) => event.kind === 'player-respawned')).toHaveLength(1);
        expect(guest.runtime.localPlayer).toMatchObject({
            position: spawnPointOf(GUEST),
            vitals: { health: 100, deaths: 1, respawnedAtEpochMs: RESPAWN_AT_EPOCH_MS }
        });
    });

    it('is taken in again from the next snapshot when their page missed the elimination and the return', () => {
        const { host, guest } = createRoom(undefined);
        playFrames([host, guest], 20, 50);
        guest.losesSnapshots = true;
        host.publish(toArenaSnapshot(eliminate(hydrateArenaSnapshot(host.arena), GUEST), 'arena', clock.nowEpochMs));
        while (clock.nowEpochMs < RESPAWN_AT_EPOCH_MS + 500) {
            playFrames([host, guest], 1, 50);
        }
        expect(hostHeld(host, GUEST)).toMatchObject({ position: spawnPointOf(GUEST), vitals: { deaths: 1 } });
        guest.losesSnapshots = false;
        host.publish(host.arena);
        playFrames([host, guest], 20, 50);
        guest.runtime.input.moveZ = 1;
        playFrames([host, guest], 30, 50);
        guest.runtime.input.moveZ = 0;
        playFrames([host, guest], 60, 50);
        expect(distance(guest.runtime.localPlayer.position, spawnPointOf(GUEST))).toBeGreaterThan(0.5);
        expect(distance(hostHeld(host, GUEST)!.position, guest.runtime.localPlayer.position)).toBeLessThan(0.1);
        expect(hostHeld(host, GUEST)?.vitals).toMatchObject({ health: 100, deaths: 1 });
    });

    it('is seen by the other pages at the spawn point at once, not on the way there', () => {
        const { host, guest } = createRoom(GUEST);
        const seenAt: number[] = [];
        while (clock.nowEpochMs < RESPAWN_AT_EPOCH_MS + 500) {
            playFrames([host, guest], 1, 50);
            const avatar = host.runtime.avatars.get(GUEST)?.root;
            if (avatar?.isEnabled()) {
                seenAt.push(distance([avatar.position.x, 0, avatar.position.z], spawnPointOf(GUEST)));
            }
        }
        expect(seenAt.length).toBeGreaterThan(10);
        expect(Math.max(...seenAt)).toBeLessThan(0.5);
        expect(Math.max(...guest.sentSpeeds)).toBeLessThan(1);
    });

    it('is not taken back by a hit that it landed before and that is accepted late', () => {
        const { host, guest } = createRoom(GUEST);
        while (guest.runtime.localPlayer.vitals.health === 0) {
            guest.acceptedHits = clock.nowEpochMs + FRAME_MS >= RESPAWN_AT_EPOCH_MS ? [createAcceptedHit(GUEST, HOST)] : [];
            playFrames([host, guest], 1, 50);
        }
        playFrames([host, guest], 10, 50);
        expect(guest.runtime.respawnCount).toBe(1);
    });

    it('is not taken back by a snapshot from before its return', () => {
        const { host, guest } = createRoom(GUEST);
        playUntilRespawned([host, guest], guest, 50);
        guest.runtime.input.moveZ = 1;
        playFrames([guest], 3, 50);
        const walkedTo = guest.runtime.localPlayer.position;
        guest.arena = toArenaSnapshot(eliminate(hydrateArenaSnapshot(guest.arena), GUEST), 'arena', clock.nowEpochMs);
        guest.runtime.input.moveZ = 0;
        playFrames([guest], 1, 50);
        expect(guest.runtime.localPlayer.vitals.health).toBe(100);
        expect(distance(guest.runtime.localPlayer.position, walkedTo)).toBeLessThan(0.5);
    });
});

interface Respawn {
    readonly atEpochMs: number;
    /** Every place the player was moved to at once. */
    readonly movedTo: readonly Vec3Tuple[];
}

function expectRespawnOnce({ atEpochMs, movedTo }: Respawn, sessionId: string): void {
    expect(atEpochMs).toBeGreaterThanOrEqual(RESPAWN_AT_EPOCH_MS);
    expect(atEpochMs).toBeLessThan(RESPAWN_AT_EPOCH_MS + FRAME_MS);
    expect(movedTo).toEqual([spawnPointOf(sessionId)]);
}

/** Plays past the respawn for long enough that both pages have heard of it. */
function playUntilRespawned(pages: readonly ArenaPage[], eliminated: ArenaPage, delayMs: number): Respawn {
    let atEpochMs = 0;
    const movedTo: Vec3Tuple[] = [];
    while (clock.nowEpochMs < RESPAWN_AT_EPOCH_MS + 1_000) {
        const { position } = eliminated.runtime.localPlayer;
        playFrames(pages, 1, delayMs);
        const { position: next, vitals } = eliminated.runtime.localPlayer;
        if (distance(position, next) > 1) {
            movedTo.push(next);
        }
        atEpochMs ||= vitals.health > 0 ? clock.nowEpochMs : 0;
    }
    return { atEpochMs, movedTo };
}

function playFrames(pages: readonly ArenaPage[], count: number, delayMs: number): void {
    for (let frame = 0; frame < count; frame += 1) {
        clock.nowEpochMs += FRAME_MS;
        for (const page of pages) {
            page.deliver(delayMs);
            page.draw();
        }
    }
}

function createRoom(eliminated: string | undefined) {
    const quiet = createQuietArena([HOST, GUEST]);
    const arena = toArenaSnapshot(eliminated ? eliminate(quiet, eliminated) : quiet, 'arena', START_EPOCH_MS);
    const host = new ArenaPage(HOST, { roomId: 'arena', directs: true, arena });
    const guest = new ArenaPage(GUEST, { roomId: 'arena', directs: false, arena });
    host.peer = guest;
    guest.peer = host;
    return { host, guest };
}

/** An arena whose first wave never starts, so nothing but the elimination happens. */
function createQuietArena(sessionIds: readonly string[]): ArenaSimulationState {
    const initial = createInitialArenaState(44, START_EPOCH_MS);
    const quiet = { ...initial, wave: { ...initial.wave, nextPhaseAtEpochMs: Number.MAX_SAFE_INTEGER } };
    return sessionIds.reduce(
        (state, sessionId) => upsertPlayerPose(state, createPlayerPoseFixture(sessionId, 0, START_EPOCH_MS), START_EPOCH_MS),
        quiet
    );
}

function eliminate(state: ArenaSimulationState, sessionId: string): ArenaSimulationState {
    const eliminated = { health: 0, maxHealth: 100, kills: 0, deaths: 1, deadUntilEpochMs: RESPAWN_AT_EPOCH_MS };
    return {
        ...state,
        players: state.players.map((player) => player.sessionId === sessionId ? { ...player, position: FELL_AT, vitals: eliminated } : player)
    };
}

function createAcceptedHit(attackerId: string, targetId: string): PlayerHitAccepted {
    const held = createQuietArena([attackerId, targetId]).players;
    const [attacker, target] = [attackerId, targetId].map((id) => held.find((player) => player.sessionId === id)!);
    return {
        intent: {
            shot: {
                sessionId: attackerId,
                username: attackerId,
                color: '#00ffaa',
                weaponKind: 'pulse-rifle',
                origin: attacker.position,
                direction: [0, 0, 1],
                seq: 1,
                sentAtEpochMs: START_EPOCH_MS
            },
            targetSessionId: targetId,
            targetSeq: 0,
            predictedImpact: target.position,
            sentAtEpochMs: START_EPOCH_MS
        },
        attacker,
        target,
        eliminated: false,
        hit: true,
        damage: 1,
        weaponKind: 'pulse-rifle',
        impact: target.position,
        revision: 1,
        acceptedAtEpochMs: clock.nowEpochMs
    };
}

function spawnPointOf(sessionId: string): Vec3Tuple {
    return pickSpawnPoint(createInitialArenaState(44, START_EPOCH_MS).layout, sessionId, 1);
}

function hostHeld(host: ArenaPage, sessionId: string) {
    return host.arena.players.find((player) => player.sessionId === sessionId);
}

function distance(from: Vec3Tuple, to: Vec3Tuple): number {
    return Math.hypot(to[0] - from[0], to[2] - from[2]);
}

interface ArenaPageOptions {
    readonly roomId: string | undefined;
    readonly directs: boolean;
    readonly arena?: ArenaSnapshot;
}

type SentMessage =
    & { readonly sentAtEpochMs: number; }
    & ({ readonly pose: PlayerPose; } | { readonly snapshot: ArenaSnapshot; });

/** One player's page: its scene, the arena it holds, and what it has been sent but not yet received. */
class ArenaPage {
    readonly runtime: ArenaSceneRuntime;
    peer: ArenaPage | undefined;
    arena: ArenaSnapshot;
    acceptedHits: readonly PlayerHitAccepted[] = [];
    losesSnapshots = false;
    /** Units a second, as this page tells the others its player moves. */
    readonly sentSpeeds: number[] = [];
    private readonly peerPoses = new Map<string, RemotePlayer>();
    private readonly sessionId: string;
    private readonly options: ArenaPageOptions;
    private readonly inbox: SentMessage[] = [];
    private directorIsFresh = true;

    constructor(sessionId: string, options: ArenaPageOptions) {
        this.sessionId = sessionId;
        this.options = options;
        this.arena = options.arena ?? toArenaSnapshot(createQuietArena([sessionId]), undefined, START_EPOCH_MS);
        const engine = new NullEngine();
        engines.push(engine);
        this.runtime = new ArenaSceneRuntime({
            canvas: document.createElement('canvas'),
            engine,
            props: { current: this.toProps() },
            mobileSettings: createDefaultMobileControlSettings(),
            audioSettings: createDefaultArenaAudioSettings(),
            clock: {
                nowEpochMs: () => clock.nowEpochMs,
                nowMonotonicMs: () => clock.nowEpochMs,
                compareDeadline: compareTestDeadline(() => clock.nowEpochMs)
            },
            tabStorage: sessionStorage
        });
        this.show(hydrateArenaSnapshot(this.arena));
    }

    /** Draws on from this arena, the page's own player as it stands there. */
    show(state: ArenaSimulationState): void {
        const { position, vitals } = state.players.find((player) => player.sessionId === this.sessionId)!;
        this.runtime.arenaState = state;
        this.runtime.localPlayer = { ...this.runtime.localPlayer, position, vitals };
    }

    draw(): void {
        runFrame({ ...this.toProps(), runtime: this.runtime });
    }

    publish(snapshot: ArenaSnapshot): void {
        this.arena = { ...snapshot, revision: snapshot.revision + 1 };
        this.peer?.inbox.push({ sentAtEpochMs: clock.nowEpochMs, snapshot: this.arena });
    }

    loseDirector(): void {
        this.directorIsFresh = false;
    }

    deliver(delayMs: number): void {
        while (this.inbox.length > 0 && this.inbox[0].sentAtEpochMs + delayMs <= clock.nowEpochMs) {
            const message = this.inbox.shift()!;
            if ('snapshot' in message) {
                this.arena = this.losesSnapshots ? this.arena : message.snapshot;
            }
            else {
                this.peerPoses.set(message.pose.sessionId, { pose: message.pose, lastSeenMonotonicMs: clock.nowEpochMs });
                if (this.options.directs) {
                    this.acceptPose(message.pose);
                }
            }
        }
    }

    private acceptPose(pose: PlayerPose): void {
        const state = upsertPlayerPose(hydrateArenaSnapshot(this.arena), pose, clock.nowEpochMs);
        this.arena = toArenaSnapshot(state, 'arena', clock.nowEpochMs);
    }

    private toProps(): BabylonArenaProps {
        const { roomId, directs } = this.options;
        return {
            localSessionId: this.sessionId,
            localUsername: this.sessionId,
            localColor: '#00ffaa',
            roomId,
            roomReady: roomId !== undefined,
            rejoining: false,
            networkEnabled: roomId !== undefined,
            spectating: false,
            authority: {
                roomId,
                sessionId: HOST,
                epoch: 1,
                local: directs,
                fresh: this.directorIsFresh,
                freshUntilEpochMs: Number.MAX_SAFE_INTEGER
            },
            linkState: { tone: 'live', label: 'Live', detail: '', playerCount: 2, actionNeeded: false },
            presenceNotices: [],
            remotePlayers: this.peerPoses,
            remoteShots: [],
            remotePlayerHits: this.acceptedHits,
            remoteEvents: [],
            getArenaSnapshot: () => roomId === undefined ? undefined : this.arena,
            onLocalPose: (pose) => {
                const own = { ...pose, sessionId: this.sessionId, username: this.sessionId, color: '#00ffaa' };
                this.sentSpeeds.push(Math.hypot(...(pose.velocity ?? [])));
                if (directs) {
                    this.acceptPose(own);
                }
                this.peer?.inbox.push({ sentAtEpochMs: clock.nowEpochMs, pose: own });
            },
            onLocalShot: () => {},
            onPlayerHitIntent: () => {},
            onPickupIntent: () => {},
            onLocalCombatChange: () => {},
            onLocalPlayerChange: () => {},
            onArenaSnapshot: (snapshot) => {
                this.arena = snapshot;
                this.peer?.inbox.push({ sentAtEpochMs: clock.nowEpochMs, snapshot });
                return true;
            }
        };
    }
}
