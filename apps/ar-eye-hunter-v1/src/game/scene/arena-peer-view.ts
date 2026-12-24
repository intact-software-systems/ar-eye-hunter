import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

import { clamp } from '@ar-eye-hunter/arena-math.ts';
import { ExplorerOutfit } from '../../../../../packages/game-assets/explorer-outfit.ts';
import type { Action } from '../../../../../packages/game-assets/model-blend.ts';
import {
    canStartInteraction,
    computeModelTravel,
    resolveLocomotion
} from '../../../../../packages/game-assets/model-motion.ts';
import { placeExplorer } from '../../../../../packages/game-assets/place-explorer.ts';

import type {
    PlayerPose,
    RemotePlayer,
    RemoteShot
} from '../arena-contracts.ts';
import { avatarAccentForPalette } from '../avatarProfile.ts';
import type { RemoteAvatar } from './arena-scene-contracts.ts';
import { createImpact, createTracer } from './arena-scene-effects.ts';
import { vector3 } from './arena-scene-geometry.ts';
import type { ArenaSceneRuntime } from './arena-scene-runtime.ts';
import { ARENA_SCENE_THEME } from './arena-scene-theme.ts';
import { createArenaBillboard, createMatrixMaterial } from './arena-world-view.ts';

interface PeerAvatarScene
    extends Pick<ArenaSceneRuntime, 'scene' | 'avatars' | 'motionBuffer' | 'motionSampleKeys' | 'clock'> {
    readonly modelView: Pick<ArenaSceneRuntime['modelView'], 'models'>;
}

export function syncRemoteAvatars(
    runtime: PeerAvatarScene,
    remotePlayers: ReadonlyMap<string, RemotePlayer>
): void {
    syncRemoteMotionSamples(runtime, remotePlayers);
    const estimates = runtime.motionBuffer.sampleAll(runtime.clock.nowMonotonicMs());

    for (const [sessionId, remote] of remotePlayers) {
        const estimate = estimates.get(sessionId);
        const pose = estimate?.metadata ?? remote.pose;
        const position = estimate?.position ?? pose.position;
        const rotation = estimate?.rotation ?? pose.rotation;
        const now = runtime.clock.nowEpochMs();
        const avatar = runtime.avatars.get(sessionId) ?? createPeer(runtime, sessionId, pose);
        const frameMonotonicMs = runtime.clock.nowMonotonicMs();
        const elapsedSeconds = Math.max(0, (frameMonotonicMs - avatar.observedAtMs) / 1000);
        const previous = avatar.root.position;
        const { speed, direction } = computeModelTravel({
            deltaX: position[0] - previous.x,
            deltaZ: position[2] - previous.z,
            facing: rotation[1],
            elapsedSeconds
        });
        const wasAirborne = previous.y > 0.06;
        const height = Math.max(0, position[1] - 1.72);
        const airborne = height > 0.06;
        const alive = (pose.vitals?.deadUntilEpochMs ?? 0) <= now;
        let action: Action | undefined;
        if (elapsedSeconds && airborne !== wasAirborne) {
            action = airborne ? 'Jump' : 'Land';
        }
        else if (
            alive && avatar.root.isEnabled() && !airborne && !avatar.greeted &&
            resolveLocomotion(speed) !== 'Idle' && canStartInteraction(avatar.explorer.baseClip)
        ) {
            avatar.greeted = true;
            action = 'Interact';
        }
        avatar.explorer.update({ elapsedSeconds, speed, direction, action });
        avatar.observedAtMs = frameMonotonicMs;
        avatar.root.position.set(position[0], height, position[2]);
        avatar.root.rotation.y = rotation[1];
        avatar.root.setEnabled(alive);
        updatePeerIdentity(avatar, pose);
    }

    removeDepartedPeerAvatars(runtime, remotePlayers);
}

function removeDepartedPeerAvatars(runtime: PeerAvatarScene, remotePlayers: ReadonlyMap<string, RemotePlayer>): void {
    for (const [sessionId, avatar] of runtime.avatars) {
        if (remotePlayers.has(sessionId)) {
            continue;
        }
        // These meshes own their materials and label textures; release the entire avatar.
        avatar.root.dispose(false, true);
        runtime.motionBuffer.remove(sessionId);
        runtime.motionSampleKeys.delete(sessionId);
        runtime.avatars.delete(sessionId);
    }
}

function syncRemoteMotionSamples(
    runtime: PeerAvatarScene,
    remotePlayers: ReadonlyMap<string, RemotePlayer>
): void {
    for (const [sessionId, remote] of remotePlayers) {
        const sampleKey = `${remote.pose.seq}:${remote.lastSeenMonotonicMs}`;
        if (runtime.motionSampleKeys.get(sessionId) === sampleKey) {
            continue;
        }

        runtime.motionBuffer.push({
            entityId: sessionId,
            observedAtEpochMs: remote.lastSeenMonotonicMs,
            position: remote.pose.position,
            rotation: remote.pose.rotation,
            velocity: remote.pose.velocity,
            angularVelocity: remote.pose.angularVelocity,
            seq: remote.pose.seq,
            metadata: remote.pose
        });
        runtime.motionSampleKeys.set(sessionId, sampleKey);
    }

    runtime.motionBuffer.prune(runtime.clock.nowMonotonicMs());
}

export function syncRemoteShots(runtime: ArenaSceneRuntime, remoteShots: readonly RemoteShot[]): void {
    for (const remoteShot of remoteShots) {
        if (runtime.remoteShotIds.has(remoteShot.id)) {
            continue;
        }

        runtime.remoteShotIds.add(remoteShot.id);
        const shot = remoteShot.accepted?.shot ?? remoteShot.shot;
        createTracer({
            runtime,
            origin: vector3(shot.origin),
            direction: vector3(shot.direction),
            color: shot.color,
            hit: !!remoteShot.accepted?.hit
        });
        if (remoteShot.accepted?.hit) {
            createImpact({
                runtime,
                point: vector3(remoteShot.accepted.impact),
                color: ARENA_SCENE_THEME.magenta,
                combo: remoteShot.accepted.combo
            });
        }
    }
}

function createPeer(runtime: PeerAvatarScene, sessionId: string, pose: PlayerPose): RemoteAvatar {
    const { scene, modelView } = runtime;
    const root = new TransformNode('remote-' + sessionId, scene);
    const explorer = placeExplorer(modelView.models, root);
    new ExplorerOutfit(explorer, scene).update({ headlamp: false, shoulderGuard: true });
    const accentMaterial = createMatrixMaterial({
        scene,
        name: 'peer-colour-' + sessionId,
        diffuseHex: pose.color,
        emissiveHex: pose.color,
        emissiveScale: 0.9,
        alpha: 0.9
    });
    const ring = MeshBuilder.CreateTorus('peer-ring-' + sessionId, {
        diameter: 1.05,
        thickness: 0.04,
        tessellation: 24
    }, scene);
    ring.parent = root;
    ring.position.y = 0.09;
    ring.material = accentMaterial;

    const status = createPeerStatus(runtime, root, sessionId);
    const avatar = {
        root,
        explorer,
        accentMaterial,
        ...status,
        observedAtMs: runtime.clock.nowMonotonicMs(),
        greeted: false
    };
    runtime.avatars.set(sessionId, avatar);
    return avatar;
}

function createPeerStatus(
    { scene }: PeerAvatarScene,
    root: TransformNode,
    sessionId: string
): Pick<RemoteAvatar, 'labelTexture' | 'health' | 'healthMaterial'> {
    const { labelTexture } = createArenaBillboard({
        scene,
        name: 'peer-label-' + sessionId,
        parent: root,
        position: [0, 2.45, 0],
        size: { width: 2.35, height: 0.58 },
        textureSize: { width: 512, height: 128 }
    });
    const healthMaterial = createMatrixMaterial({
        scene,
        name: 'peer-vitals-' + sessionId,
        diffuseHex: ARENA_SCENE_THEME.glass,
        emissiveHex: ARENA_SCENE_THEME.acid,
        emissiveScale: 0.95,
        alpha: 1
    });
    const health = MeshBuilder.CreateBox(
        'peer-health-' + sessionId,
        { width: 1.1, height: 0.055, depth: 0.055 },
        scene
    );
    health.parent = root;
    health.position.y = 2.1;
    health.material = healthMaterial;
    return { health, healthMaterial, labelTexture };
}

function updatePeerIdentity(avatar: RemoteAvatar, pose: PlayerPose): void {
    const { avatarProfile: profile, color, username, vitals, score, combo = 0 } = pose;
    const weaponKind = pose.loadout?.weaponKind;
    const accent = profile ? avatarAccentForPalette(profile.glowPalette) : color;
    const bulk = profile?.robotFrame === 'bulwark' ? 1.18 : profile?.robotFrame === 'reaper' ? 0.9 : 1;
    avatar.root.scaling.set(bulk, 1, bulk);
    avatar.accentMaterial.emissiveColor = Color3.FromHexString(accent);
    avatar.accentMaterial.diffuseColor = Color3.FromHexString(color);
    avatar.health.setEnabled(!!vitals);
    if (vitals) {
        const ratio = clamp(vitals.health / Math.max(1, vitals.maxHealth), 0, 1);
        avatar.health.scaling.x = Math.max(0.02, ratio);
        avatar.health.position.x = (ratio - 1) * 0.55;
        avatar.healthMaterial.emissiveColor = Color3.FromHexString(
            ratio <= 0.28 ? ARENA_SCENE_THEME.danger : ARENA_SCENE_THEME.acid
        );
    }
    const texture = avatar.labelTexture;
    const paint = texture.getContext();
    paint.clearRect(0, 0, 512, 128);
    const displayName = profile?.callsign || username;
    paint.fillStyle = 'rgba(1, 8, 8, 0.82)';
    paint.fillRect(10, 20, 492, 86);
    paint.strokeStyle = ARENA_SCENE_THEME.cyan;
    paint.globalAlpha = 0.34;
    paint.lineWidth = 2;
    paint.strokeRect(18, 28, 476, 70);
    paint.globalAlpha = 1;
    paint.strokeStyle = accent;
    paint.lineWidth = 5;
    paint.strokeRect(10, 20, 492, 86);
    paint.fillStyle = ARENA_SCENE_THEME.white;
    paint.font = '600 34px system-ui, sans-serif';
    paint.fillText(displayName.slice(0, 18), 34, 60);
    paint.fillStyle = ARENA_SCENE_THEME.acid;
    paint.font = '500 24px system-ui, sans-serif';
    const health = vitals ? ` hp ${Math.ceil(vitals.health)}` : '';
    const weapon = weaponKind ? ` ${weaponKind.replace('-', ' ')}` : '';
    const tag = profile ? ` ${profile.humourTag}` : '';
    paint.fillText(`score ${score}  x${combo}${health}${weapon}${tag}`.slice(0, 42), 34, 92);
    texture.update();
}
