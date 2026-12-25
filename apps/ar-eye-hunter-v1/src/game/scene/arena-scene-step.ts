import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';

import {
    estimateRallarMotionVelocity
} from '@shared/rallar-motion/mod.ts';

import type {
    ArenaSnapshot,
    PlayerArenaState,
    PlayerHitAccepted,
    PlayerInputState,
    ShotIntent,
    Vec3Tuple,
    WeaponKind
} from '@ar-eye-hunter/arena-contracts.ts';
import { isAwaitedBaseline } from '@ar-eye-hunter/arena-match.ts';
import {
    clamp,
    forwardFromAngles,
    round3
} from '@ar-eye-hunter/arena-math.ts';
import { stepLocalPlayer } from '@ar-eye-hunter/arena-player-state.ts';
import {
    resolveShot,
    stepArenaTargets,
    type ShotResolution
} from '@ar-eye-hunter/arena-targets.ts';
import { getWeaponStats } from '@ar-eye-hunter/arena-weapons.ts';
import {
    applyPlayerHitAccepted,
    findPickupNearPlayer,
    toArenaSnapshot,
    toRespawnedPlayer,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';
import {
    shouldFireHeldWeapon
} from '../mobile-input.ts';
import { syncRemoteAvatars, syncRemoteShots } from './arena-peer-view.ts';
import type {
    BabylonArenaProps,
    LocalPoseHistory,
    MutableInputState
} from './arena-scene-contracts.ts';
import {
    createArenaEventEffect,
    createImpact,
    createTracer,
    updateTransientEffects
} from './arena-scene-effects.ts';
import { syncAdaptiveAudio, triggerHaptic } from './arena-scene-feedback.ts';
import { vector3 } from './arena-scene-geometry.ts';
import type { ArenaSceneRuntime } from './arena-scene-runtime.ts';
import { ARENA_SCENE_THEME } from './arena-scene-theme.ts';
import { findPredictedPlayerHit } from './arena-shot-aim.ts';
import {
    isHostileEye,
    syncEyeAttackCues,
    syncPickupAvatars,
    syncTargetAvatars
} from './arena-target-view.ts';

const BASE_FOV = 0.94;

interface ArenaSceneStepInput extends BabylonArenaProps {
    readonly runtime: ArenaSceneRuntime;
}
export function runFrame(input: ArenaSceneStepInput): void {
    const { runtime } = input;
    const now = runtime.clock.nowEpochMs();
    const frameMonotonicMs = runtime.clock.nowMonotonicMs();
    const rawDtMs = frameMonotonicMs - runtime.lastFrameMonotonicMs;
    const dtMs = runtime.hitStopUntilMonotonicMs > frameMonotonicMs ? Math.min(rawDtMs, 8) : rawDtMs;
    runtime.lastFrameMonotonicMs = frameMonotonicMs;
    reconcileSceneObservations(input);
    if (input.tournament) {
        renderTournamentFrame(input, now);
        return;
    }
    if (input.spectating) {
        syncScenePresentation(input, now);
        runtime.camera.position = new Vector3(
            0,
            runtime.arenaState.layout.halfSize * 1.6,
            -runtime.arenaState.layout.halfSize
        );
        runtime.camera.setTarget(Vector3.Zero());
        return;
    }
    recordLocalTotals(input, now);
    advancePlayerPrediction(input, dtMs, now);
    syncScenePresentation(input, now);
    maybeFireHeldShot(input, now);
    if (input.networkEnabled) {
        detectLocalPickup(input);
    }
    input.onLocalPlayerChange({ vitals: runtime.localPlayer.vitals, loadout: runtime.localPlayer.loadout });
    if (
        input.networkEnabled && runtime.simulation.canPublish() &&
        runtime.lastSnapshotRevision !== runtime.arenaState.revision
    ) {
        const snapshot = toArenaSnapshot(runtime.arenaState, input.roomId, now);
        if (runtime.simulation.publishSnapshot(snapshot, input.onArenaSnapshot)) {
            runtime.lastSnapshotRevision = snapshot.revision;
        }
    }
    if (input.networkEnabled) {
        // Local-director pose delivery synchronously changes accepted state. Publish the frame first
        // so its exact predecessor still applies and the pose projects from that committed result.
        publishLocalPose(input, now);
    }
}
/** Tournament state is rendered directly; the browser never resolves a hit or publishes a score. */
function renderTournamentFrame(input: ArenaSceneStepInput, now: number): void {
    const { runtime, tournament } = input;
    const state = tournament?.snapshot.state;
    if (!state) {
        return;
    }
    runtime.arenaState = state.arena;
    const player = state.players.find((candidate) => candidate.principalId === input.localSessionId);
    if (player && !input.spectating) {
        const yaw = runtime.localPlayer.yaw;
        const pitch = runtime.localPlayer.pitch;
        runtime.localPlayer = { ...player.simulation, yaw, pitch };
        tournament.sendControls({ controls: freezeInput(runtime.input), yaw, pitch });
        input.onLocalCombatChange(player.simulation.combat);
        input.onLocalPlayerChange(player.simulation);
    }
    syncScenePresentation(input, now);
    if (input.spectating) {
        runtime.camera.position = new Vector3(0, state.arena.layout.halfSize * 1.6, -state.arena.layout.halfSize);
        runtime.camera.setTarget(Vector3.Zero());
    }
}

function reconcileSceneObservations(input: ArenaSceneStepInput): void {
    const { runtime, authority, remoteEvents } = input;
    const arenaSnapshot = input.getArenaSnapshot();
    if (runtime.simulation.reconcile({ snapshot: arenaSnapshot, authority }) && arenaSnapshot) {
        if (!input.spectating) {
            syncLocalPlayerFromSnapshot(runtime, input.localSessionId, arenaSnapshot);
        }
    }
    for (const event of remoteEvents) {
        if (runtime.appliedEventIds.has(event.id)) {
            continue;
        }
        runtime.appliedEventIds.add(event.id);
        runtime.simulation.applyEvent(event);
        createArenaEventEffect(runtime, event);
    }
}
function advancePlayerPrediction(input: ArenaSceneStepInput, dtMs: number, now: number): void {
    const { runtime } = input;
    runtime.localPlayer = stepLocalPlayer({
        player: runtime.localPlayer,
        input: freezeInput(runtime.input),
        dtMs,
        nowEpochMs: now,
        arenaHalfSize: runtime.arenaState.layout.halfSize
    });
    const localPlayerId = input.localSessionId ?? 'local';
    runtime.arenaState = upsertPlayerPose(runtime.arenaState, {
        sessionId: localPlayerId,
        username: input.localUsername,
        color: input.localColor,
        score: runtime.localPlayer.combat.score,
        position: runtime.localPlayer.position,
        rotation: [runtime.localPlayer.pitch, runtime.localPlayer.yaw, 0],
        vitals: runtime.localPlayer.vitals,
        loadout: runtime.localPlayer.loadout,
        seq: runtime.poseSeqRef.current,
        sentAtEpochMs: now
    }, now);
    runtime.simulation.advance(now);
    syncLocalPlayerFromArenaState(runtime, localPlayerId);
    runtime.arenaState = stepArenaTargets(runtime.arenaState, dtMs, now);
}
function syncScenePresentation(input: ArenaSceneStepInput, now: number): void {
    const { runtime } = input;
    const localPlayerId = input.localSessionId ?? 'local';
    syncPickupAvatars(runtime, now);
    syncTargetAvatars(runtime, now);
    syncEyeAttackCues(runtime, now);
    syncAdaptiveAudio({
        runtime,
        linkState: input.linkState,
        presenceNotices: input.presenceNotices,
        localPlayerId,
        now
    });
    runtime.audio.play({
        kind: 'eye-drone',
        threatCount: runtime.arenaState.targets.filter(isHostileEye).length,
        distanceFactor: runtime.audioSettings.reducedIntensity ? 0.55 : 1
    });
    const players = new Map(input.remotePlayers);
    for (const player of runtime.arenaState.players) {
        if (input.spectating || player.sessionId !== localPlayerId) {
            const existing = players.get(player.sessionId);
            if (!existing || existing.pose.seq <= player.seq) {
                players.set(player.sessionId, {
                    pose: { ...player, score: player.score ?? 0, sentAtEpochMs: player.updatedAtEpochMs },
                    lastSeenMonotonicMs: runtime.clock.nowMonotonicMs()
                });
            }
        }
    }
    syncRemoteAvatars(runtime, players);
    syncRemoteShots(runtime, input.remoteShots);
    syncRemotePlayerHits(runtime, input.remotePlayerHits, localPlayerId);
    syncCamera(runtime, now);
    updateTransientEffects(runtime);
}

function maybeFireHeldShot(input: ArenaSceneStepInput, nowEpochMs: number): void {
    if (
        shouldFireHeldWeapon(input.runtime.input.fire, nowEpochMs, input.runtime.localPlayer.combat.shotReadyAtEpochMs)
    ) {
        fireLocalShot(input);
    }
}

interface ArenaLocalShotInput extends BabylonArenaProps {
    readonly runtime: ArenaSceneRuntime;
    readonly directionOverride?: Vec3Tuple;
    readonly touchAssisted?: boolean;
}
interface ArenaLocalShot extends ShotIntent {
    readonly weaponKind: WeaponKind;
}
interface ArenaShotPresentation {
    readonly shot: ArenaLocalShot;
    readonly resolution: ShotResolution;
    readonly touchAssisted: boolean;
}
export function fireLocalShot(input: ArenaLocalShotInput): void {
    if (input.tournament && !input.spectating) {
        const direction = input.directionOverride;
        input.tournament.sendControls({
            controls: { ...freezeInput(input.runtime.input), fire: true },
            yaw: direction ? Math.atan2(direction[0], direction[2]) : input.runtime.localPlayer.yaw,
            pitch: direction
                ? -Math.atan2(direction[1], Math.hypot(direction[0], direction[2]))
                : input.runtime.localPlayer.pitch
        });
        return;
    }
    if (input.spectating) {
        return;
    }
    reconcileSceneObservations(input);
    const { runtime, localUsername, localColor, roomId } = input;
    const now = runtime.clock.nowEpochMs();
    const sessionId = input.localSessionId ?? 'local';
    const shot = createLocalShot(input, now);
    const resolution = resolveShot({
        state: runtime.arenaState,
        combat: runtime.localPlayer.combat,
        shot,
        nowEpochMs: now
    });
    presentLocalShot(runtime, { shot, resolution, touchAssisted: input.touchAssisted ?? false });
    // Before a pause no later frame would record the points at their own time.
    recordLocalTotals(input, shot.sentAtEpochMs);
    sendPredictedPlayerHit(input, shot);
    input.onLocalCombatChange(runtime.localPlayer.combat);
    if (!input.networkEnabled) {
        return;
    }
    input.onLocalShot(
        {
            origin: shot.origin,
            direction: shot.direction,
            charged: shot.charged,
            overdrive: shot.overdrive,
            seq: shot.seq,
            sentAtEpochMs: shot.sentAtEpochMs,
            weaponKind: shot.weaponKind
        },
        {
            ...resolution.accepted,
            shot: {
                ...resolution.accepted.shot,
                sessionId,
                username: localUsername,
                color: localColor
            }
        }
    );

    if (runtime.simulation.canPublish()) {
        const snapshot = toArenaSnapshot(runtime.arenaState, roomId, now);
        runtime.simulation.publishSnapshot(snapshot, input.onArenaSnapshot);
    }
}
function createLocalShot(input: ArenaLocalShotInput, now: number): ArenaLocalShot {
    const { runtime, localUsername, localColor, directionOverride } = input;
    const sessionId = input.localSessionId ?? 'local';
    const origin = runtime.localPlayer.position;
    const direction = directionOverride ?? forwardFromAngles(runtime.localPlayer.yaw, runtime.localPlayer.pitch);
    const weapon = getWeaponStats(runtime.localPlayer.loadout.weaponKind);
    runtime.shotSeqRef.current += 1;
    const shot: ArenaLocalShot = {
        sessionId,
        username: localUsername,
        color: localColor,
        origin,
        direction,
        weaponKind: weapon.kind,
        charged: runtime.input.altFire,
        overdrive: runtime.input.overdrive,
        seq: runtime.shotSeqRef.current,
        sentAtEpochMs: now
    };
    return shot;
}
function presentLocalShot(runtime: ArenaSceneRuntime, presentation: ArenaShotPresentation): void {
    const { shot, resolution, touchAssisted } = presentation;
    const weapon = getWeaponStats(shot.weaponKind);
    const origin = shot.origin;
    const direction = shot.direction;
    const localColor = shot.color;
    runtime.arenaState = resolution.state;
    runtime.localPlayer = {
        ...runtime.localPlayer,
        combat: resolution.combat
    };
    runtime.recoil = Math.min(1, runtime.recoil + (resolution.accepted.hit ? 0.38 : 0.22));
    runtime.hitStopUntilMonotonicMs = resolution.accepted.hit
        ? runtime.clock.nowMonotonicMs() + 38
        : runtime.hitStopUntilMonotonicMs;
    triggerHaptic(runtime, resolution.accepted.hit ? 24 : 9);
    runtime.audio.play({ kind: 'shot', weaponKind: weapon.kind });
    if (resolution.accepted.hit) {
        runtime.audio.play({ kind: 'hit' });
    }

    createTracer({
        runtime: runtime,
        origin: vector3(origin),
        direction: vector3(direction),
        color: localColor,
        hit: resolution.accepted.hit
    });
    if (touchAssisted) {
        runtime.touchAimAssistUntilMs = runtime.clock.nowMonotonicMs() + 360;
    }
    if (resolution.accepted.hit) {
        createImpact({
            runtime: runtime,
            point: vector3(resolution.accepted.impact),
            color: ARENA_SCENE_THEME.amber,
            combo: resolution.accepted.combo
        });
    }
}
function sendPredictedPlayerHit(input: ArenaLocalShotInput, shot: ArenaLocalShot): void {
    const playerHit = findPredictedPlayerHit({
        remotePlayers: input.remotePlayers,
        localSessionId: shot.sessionId,
        origin: shot.origin,
        direction: shot.direction,
        range: getWeaponStats(shot.weaponKind).range,
        nowEpochMs: shot.sentAtEpochMs
    });
    if (!playerHit) {
        return;
    }
    if (input.networkEnabled) {
        input.onPlayerHitIntent({
            shot,
            targetSessionId: playerHit.targetSessionId,
            targetSeq: playerHit.targetSeq,
            predictedImpact: playerHit.impact,
            sentAtEpochMs: shot.sentAtEpochMs
        });
    }
    createImpact({ runtime: input.runtime, point: vector3(playerHit.impact), color: ARENA_SCENE_THEME.cyan, combo: 1 });
}

function publishLocalPose(input: ArenaSceneStepInput, now: number): void {
    const player = input.runtime.localPlayer;
    const { poseSeqRef, localPoseRef } = input.runtime;
    const position = player.position;
    const rotation: Vec3Tuple = [
        round3(player.pitch),
        round3(player.yaw),
        0
    ];
    const current: LocalPoseHistory = {
        observedAtMonotonicMs: input.runtime.clock.nowMonotonicMs(),
        position,
        rotation
    };
    const previous = localPoseRef.current;
    const velocity = previous
        ? estimateLocalVelocity(previous, current, 'position')
        : player.velocity;
    const angularVelocity = previous
        ? estimateLocalVelocity(previous, current, 'rotation')
        : undefined;

    localPoseRef.current = current;
    poseSeqRef.current += 1;
    input.onLocalPose({
        position,
        rotation,
        velocity,
        angularVelocity,
        score: player.combat.score,
        combo: player.combat.combo,
        overdrive: player.combat.overdrive,
        vitals: player.vitals,
        loadout: player.loadout,
        seq: poseSeqRef.current,
        sentAtEpochMs: now
    }, isAwaitingLocalTotals(input) ? input.runtime.recentTotals.toRecentTotals(now) : undefined);
}

/** Only the time between the two poses counts, so it is the frames' time. */
function estimateLocalVelocity(
    previous: LocalPoseHistory,
    current: LocalPoseHistory,
    moved: 'position' | 'rotation'
): Vec3Tuple | undefined {
    const [from, to] = [previous, current].map((pose) => ({
        observedAtEpochMs: pose.observedAtMonotonicMs,
        position: pose[moved]
    }));
    return estimateRallarMotionVelocity(from, to);
}

function recordLocalTotals(input: ArenaSceneStepInput, now: number): void {
    const { runtime, roomId, localSessionId: sessionId } = input;
    if (!roomId || !sessionId) {
        runtime.recentTotals.record(runtime.localPlayer, now);
        return;
    }
    const place = { roomId, sessionId };
    const { score } = runtime.localPlayer.combat;
    runtime.localPlayer = runtime.matchTotals.count(runtime.localPlayer, place, now);
    if (runtime.localPlayer.combat.score !== score) {
        input.onLocalCombatChange(runtime.localPlayer.combat);
    }
    const match = input.getArenaSnapshot()?.match;
    if (match?.status === 'active') {
        runtime.matchTotals.store(match.matchId, place);
    }
    else if (match) {
        runtime.matchTotals.forget(match.matchId);
    }
}

function isAwaitingLocalTotals(input: ArenaSceneStepInput): boolean {
    const match = input.getArenaSnapshot()?.match;
    const baseline = match?.baseline[input.localSessionId ?? 'local'];
    return match?.status === 'active' && baseline !== undefined && isAwaitedBaseline(baseline);
}

function syncCamera(runtime: ArenaSceneRuntime, nowEpochMs: number): void {
    const player = runtime.localPlayer;
    const speed = Math.hypot(player.velocity[0], player.velocity[2]);
    const bob = player.grounded ? Math.sin(runtime.clock.nowMonotonicMs() / 82) * Math.min(0.045, speed * 0.004) : 0;
    const slideDrop = player.slideUntilEpochMs && player.slideUntilEpochMs > nowEpochMs ? -0.28 : 0;
    runtime.camera.position = vector3([
        player.position[0],
        player.position[1] + bob + slideDrop,
        player.position[2]
    ]);
    runtime.camera.rotation.x = player.pitch - runtime.recoil * 0.028;
    runtime.camera.rotation.y = player.yaw;
    runtime.camera.rotation.z = (player.dashUntilEpochMs && player.dashUntilEpochMs > nowEpochMs ? 0.04 : 0) +
        (player.slideUntilEpochMs && player.slideUntilEpochMs > nowEpochMs ? -0.055 : 0);
    runtime.camera.fov = BASE_FOV +
        Math.min(0.24, speed * 0.011) +
        runtime.recoil * 0.055;
    runtime.recoil *= 0.82;
}

export function applyLook(runtime: ArenaSceneRuntime, yawDelta: number, pitchDelta: number): boolean {
    if (yawDelta === 0 && pitchDelta === 0 || !runtime.beginInteraction()) {
        return false;
    }
    runtime.localPlayer = {
        ...runtime.localPlayer,
        yaw: runtime.localPlayer.yaw + yawDelta,
        pitch: clamp(
            runtime.localPlayer.pitch + pitchDelta,
            -1.22,
            1.1
        )
    };
    return true;
}

function detectLocalPickup(input: ArenaSceneStepInput): void {
    const { runtime } = input;
    const sessionId = input.localSessionId ?? 'local';
    const pickupSeqRef = runtime.pickupSeqRef;

    const now = runtime.clock.nowEpochMs();
    const pickup = findPickupNearPlayer(runtime.arenaState, sessionId, now);
    if (!pickup || runtime.sentPickupIds.has(pickup.id)) {
        return;
    }
    runtime.sentPickupIds.add(pickup.id);
    pickupSeqRef.current += 1;
    input.onPickupIntent({
        pickupId: pickup.id,
        sessionId,
        position: runtime.localPlayer.position,
        seq: pickupSeqRef.current,
        sentAtEpochMs: now
    });
    createImpact({ runtime: runtime, point: vector3(pickup.position), color: ARENA_SCENE_THEME.amber, combo: 3 });
    runtime.audio.play({ kind: 'pickup' });
    triggerHaptic(runtime, 28);
}

/**
 * The live arena can have lost a hit to a pose or snapshot sent before it, or hold a newer hit than React has rendered,
 * so the local player takes what the arena holds after the hit, not the hit's own copy.
 */
function syncRemotePlayerHits(
    runtime: ArenaSceneRuntime,
    remotePlayerHits: readonly PlayerHitAccepted[],
    localSessionId: string
): void {
    for (const accepted of remotePlayerHits) {
        const id =
            `${accepted.intent.shot.sessionId}:${accepted.target.sessionId}:${accepted.revision}:${accepted.intent.shot.seq}`;
        if (runtime.remoteHitIds.has(id)) {
            continue;
        }
        runtime.remoteHitIds.add(id);
        runtime.acceptedHitCount += 1;
        runtime.arenaState = applyPlayerHitAccepted(runtime.arenaState, accepted);
        const heldPlayer = runtime.arenaState.players.find((player) => player.sessionId === localSessionId);
        if (heldPlayer && accepted.attacker.sessionId === localSessionId) {
            runtime.localPlayer = { ...runtime.localPlayer, vitals: heldPlayer.vitals };
        }
        if (heldPlayer && accepted.target.sessionId === localSessionId) {
            // The snapshot sent beside the hit can have come first, and then its damage was heard already.
            const heard = heldPlayer.vitals.lastDamagedAtEpochMs === runtime.localPlayer.vitals.lastDamagedAtEpochMs;
            runtime.localPlayer = {
                ...runtime.localPlayer,
                vitals: heldPlayer.vitals,
                loadout: heldPlayer.loadout
            };
            if (!heard) {
                runtime.audio.play({ kind: 'damage' });
            }
        }
        createImpact({
            runtime: runtime,
            point: vector3(accepted.impact),
            color: accepted.eliminated ? ARENA_SCENE_THEME.danger : ARENA_SCENE_THEME.cyan,
            combo: accepted.eliminated ? 8 : 2
        });
    }
}

export function syncLocalPlayerFromSnapshot(
    runtime: ArenaSceneRuntime,
    localSessionId: string | undefined,
    snapshot: ArenaSnapshot
): void {
    const observed = localSessionId
        ? snapshot.players.find((candidate) => candidate.sessionId === localSessionId)
        : undefined;
    if (!observed) {
        return;
    }
    // A snapshot can still hold the elimination that this page's player has already come back from.
    const player = respawnLocalPlayer(runtime, observed);
    if (
        player.vitals.lastDamagedAtEpochMs &&
        player.vitals.lastDamagedAtEpochMs !== runtime.localPlayer.vitals.lastDamagedAtEpochMs
    ) {
        runtime.audio.play({ kind: 'damage' });
        triggerHaptic(runtime, 42);
    }
    const respawned = player.vitals.respawnedAtEpochMs !== runtime.localPlayer.vitals.respawnedAtEpochMs;
    runtime.localPlayer = {
        ...runtime.localPlayer,
        position: respawned ? player.position : runtime.localPlayer.position,
        vitals: player.vitals,
        loadout: player.loadout
    };
}

function syncLocalPlayerFromArenaState(runtime: ArenaSceneRuntime, localSessionId: string): void {
    const held = runtime.arenaState.players.find((candidate) => candidate.sessionId === localSessionId);
    if (!held) {
        return;
    }
    // The director's step has respawned everyone by now; on any other page nobody has.
    const player = respawnLocalPlayer(runtime, held);
    runtime.localPlayer = {
        ...runtime.localPlayer,
        position: player.position,
        vitals: player.vitals,
        loadout: player.loadout
    };
}

/** The arena takes the return too, or a hit accepted late would bring the elimination back from it. */
function respawnLocalPlayer(runtime: ArenaSceneRuntime, held: PlayerArenaState): PlayerArenaState {
    const { arenaState } = runtime;
    const player = toRespawnedPlayer(held, arenaState.layout, runtime.clock.nowEpochMs());
    if (player !== held) {
        runtime.arenaState = {
            ...arenaState,
            players: arenaState.players.map((entry) => entry.sessionId === player.sessionId ? player : entry)
        };
    }
    const { respawnedAtEpochMs } = player.vitals;
    if (respawnedAtEpochMs && respawnedAtEpochMs !== runtime.localPlayer.vitals.respawnedAtEpochMs) {
        // The way to the spawn point is not movement, so the next pose measures its speed anew.
        runtime.localPoseRef.current = undefined;
        runtime.respawnCount += 1;
        runtime.audio.play({ kind: 'respawn' });
        triggerHaptic(runtime, 30);
    }
    return player;
}

function freezeInput(input: MutableInputState): PlayerInputState {
    return {
        moveX: input.moveX,
        moveZ: input.moveZ,
        sprint: input.sprint,
        dash: input.dash,
        slide: input.slide,
        jump: input.jump,
        fire: input.fire,
        altFire: input.altFire,
        overdrive: input.overdrive,
        pause: input.pause
    };
}
