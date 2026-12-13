import { UniversalCamera } from '@babylonjs/core/Cameras/universalCamera.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { Scene } from '@babylonjs/core/scene.js';

import {
    findRelicCharacter,
    type RelicCharacter,
    type RelicPlayer,
    type RelicPublicSnapshot
} from '@relic-hunters/mod.ts';
import type { AdaptiveModel } from '../../../../../../packages/game-assets/adaptive-models.ts';
import { ExplorerOutfit } from '../../../../../../packages/game-assets/explorer-outfit.ts';
import { placeExplorer } from '../../../../../../packages/game-assets/place-explorer.ts';

import { facilityRoomPosition } from '../relic-scene-model.ts';
import {
    attachNeonMesh,
    createEmissiveMaterial,
    createLabelMaterial,
    type FacilityMaterials
} from './relic-materials.ts';
import { type RelicSceneRuntime } from './relic-scene-runtime.ts';
import { AVATAR_Y, FLOOR_Y } from './relic-scene-space.ts';

export interface AvatarBundle extends HunterAnchor {
    readonly local: boolean;
    readonly explorer: AdaptiveModel;
}

export interface FirstPersonRig {
    root: TransformNode;
}

interface HunterAnchor {
    playerId: string;
    root: TransformNode;
    action: 'Interact' | undefined;
    readonly feet: TransformNode;
    ring: Mesh;
    label: Mesh;
    labelTexture: DynamicTexture;
    materials: readonly StandardMaterial[];
    trail: Mesh;
    target: Vector3;
    lastPosition: Vector3;
}

export function createFirstPersonRig(
    scene: Scene,
    camera: UniversalCamera,
    materials: FacilityMaterials
): FirstPersonRig {
    const root = new TransformNode('neon-visor-rig', scene);
    root.parent = camera;
    root.position.set(0, 0, 0);
    root.setEnabled(false);
    const leftHand = attachNeonMesh(
        root,
        MeshBuilder.CreateBox('neon-visor-left-hand', { width: 0.22, height: 0.16, depth: 0.54 }, scene),
        materials.magenta
    );
    leftHand.position.set(-0.46, -0.44, 1.08);
    leftHand.rotation.set(0.18, -0.32, 0.28);

    const rightHand = attachNeonMesh(
        root,
        MeshBuilder.CreateBox('neon-visor-right-hand', { width: 0.24, height: 0.16, depth: 0.62 }, scene),
        materials.cyan
    );
    rightHand.position.set(0.42, -0.48, 1.02);
    rightHand.rotation.set(0.18, 0.28, -0.22);

    const blade = attachNeonMesh(
        root,
        MeshBuilder.CreateBox('neon-visor-katana-edge', { width: 0.045, height: 0.055, depth: 1.36 }, scene),
        materials.white
    );
    blade.position.set(0.64, -0.36, 1.55);
    blade.rotation.set(0.08, -0.35, 0.08);

    const scanner = attachNeonMesh(
        root,
        MeshBuilder.CreateBox('neon-visor-compliance-scanner', { width: 0.34, height: 0.12, depth: 0.34 }, scene),
        materials.amber
    );
    scanner.position.set(-0.66, -0.36, 1.32);
    scanner.rotation.set(0.12, 0.3, -0.16);

    return { root };
}

export function syncAvatars(runtime: RelicSceneRuntime, snapshot: RelicPublicSnapshot): void {
    const activePlayerIds = new Set(snapshot.players.map((player) => player.playerId));
    for (const [playerId, avatar] of runtime.avatars.entries()) {
        if (!activePlayerIds.has(playerId)) {
            disposeAvatar(avatar);
            runtime.avatars.delete(playerId);
        }
    }

    for (const player of snapshot.players) {
        const target = computeSnapshotPlayerPosition(snapshot, player, runtime.localPlayerId.value);
        const avatar = syncHunter(runtime, player, target);
        updateAvatarLabel(avatar, findRelicCharacter(player.characterId), player);
        avatar.root.setEnabled(!player.escaped && !player.defeated);
    }

    const localPlayer = snapshot.players.find((player) => player.playerId === runtime.localPlayerId.value);
    if (localPlayer && runtime.roamRoomId.value !== localPlayer.roomId) {
        runtime.roamRoomId.value = localPlayer.roomId;
        runtime.roamOffset.set(0, 0, 0);
        runtime.motion.buffer.remove(localPlayer.playerId);
        runtime.motion.kinematics.remove(localPlayer.playerId);
    }
}

function syncHunter(runtime: RelicSceneRuntime, player: RelicPlayer, target: Vector3): AvatarBundle {
    const local = player.playerId === runtime.localPlayerId.value;
    const existing = runtime.avatars.get(player.playerId);
    let hunter: HunterAnchor;
    if (existing) {
        existing.target.copyFrom(target);
        if (existing.local === local) {
            return existing;
        }
        existing.explorer.dispose();
        hunter = existing;
    }
    else {
        hunter = createHunterAnchor(runtime.scene, player, target);
        hunter.root.rotation.y = local ? runtime.cameraYaw.value : 2.6;
    }

    const explorer = placeExplorer(runtime.models, hunter.feet, local ? 'rallar-explorer' : 'rallar-scout');
    if (!local) {
        new ExplorerOutfit(explorer, runtime.scene).update({ headlamp: true, shoulderGuard: false });
    }
    const avatar = { ...hunter, local, explorer };
    runtime.avatars.set(player.playerId, avatar);
    return avatar;
}

function createHunterAnchor(
    scene: Scene,
    player: RelicPlayer,
    target: Vector3
): HunterAnchor {
    const root = new TransformNode(`hunter-${player.playerId}`, scene);
    root.position.copyFrom(target);
    const feet = new TransformNode(`boots-${player.playerId}`, scene);
    feet.parent = root;
    feet.position.y = FLOOR_Y - AVATAR_Y;
    return {
        playerId: player.playerId,
        root,
        action: undefined,
        feet,
        ...createHunterMarkers(feet, root, player),
        target,
        lastPosition: target.clone()
    };
}

function createHunterMarkers(
    feet: TransformNode,
    root: TransformNode,
    player: RelicPlayer
): Pick<HunterAnchor, 'ring' | 'trail' | 'label' | 'labelTexture' | 'materials'> {
    const scene = root.getScene();
    const character = findRelicCharacter(player.characterId);
    const accent = createEmissiveMaterial({
        scene,
        name: `hunter-${player.playerId}-accent`,
        diffuse: '#06111f',
        emissive: character.colors.accent,
        emissiveScale: 0.9
    });
    const ring = attachNeonMesh(
        feet,
        MeshBuilder.CreateTorus('hunter-ring', {
            diameter: 1.15,
            thickness: 0.022,
            tessellation: 48
        }, scene),
        accent
    );
    ring.position.y = 0.022;
    const trail = attachNeonMesh(
        feet,
        MeshBuilder.CreateBox('hunter-trail', {
            width: 0.13,
            height: 0.012,
            depth: 0.74
        }, scene),
        accent
    );
    trail.position.set(0, 0.022, -0.87);
    trail.setEnabled(false);
    const labelTexture = new DynamicTexture('hunter-name', { width: 512, height: 128 }, scene, false);
    const label = MeshBuilder.CreatePlane('hunter-label', { width: 1.22, height: 0.305 }, scene);
    label.billboardMode = Mesh.BILLBOARDMODE_ALL;
    label.parent = root;
    label.position.y = 1.68;
    const material = createLabelMaterial(scene, 'hunter-label', labelTexture);
    label.material = material;
    return { ring, trail, label, labelTexture, materials: [accent, material] };
}

function computeSnapshotPlayerPosition(
    snapshot: RelicPublicSnapshot,
    player: RelicPlayer,
    localPlayerId: string | undefined
): Vector3 {
    const room = snapshot.map.find((candidate) => candidate.id === player.roomId);
    if (!room) {
        return new Vector3(0, AVATAR_Y, 0);
    }
    const world = facilityRoomPosition(room);
    // Local roaming, camera and pickups share the center, even when the local player joined last.
    const sameRoomIndex = snapshot.players
        .filter((candidate) => candidate.roomId === player.roomId && !candidate.escaped && !candidate.defeated)
        .sort((a, b) => Number(b.playerId === localPlayerId) - Number(a.playerId === localPlayerId))
        .findIndex((candidate) => candidate.playerId === player.playerId);
    const angle = 2.35 - (sameRoomIndex - 1) * 0.92;
    const radius = sameRoomIndex <= 0 ? 0 : 1.78;
    return new Vector3(
        world.x + Math.cos(angle) * radius,
        AVATAR_Y,
        world.z + Math.sin(angle) * radius
    );
}

function updateAvatarLabel(
    avatar: Pick<HunterAnchor, 'labelTexture'>,
    character: RelicCharacter,
    player: RelicPlayer
): void {
    const drawing = avatar.labelTexture.getContext();
    drawing.clearRect(0, 0, 512, 128);
    drawing.fillStyle = 'rgba(5, 12, 22, 0.78)';
    drawing.fillRect(0, 0, 512, 128);
    drawing.strokeStyle = character.colors.accent;
    drawing.lineWidth = 5;
    drawing.strokeRect(4, 4, 504, 120);
    drawing.fillStyle = '#eefcff';
    drawing.font = '700 52px monospace';
    drawing.fillText(player.username.slice(0, 18), 22, 56, 466);
    drawing.fillStyle = '#9eeaff';
    drawing.font = '600 38px monospace';
    drawing.fillText(character.role.toUpperCase(), 22, 102, 466);
    avatar.labelTexture.update();
}

function disposeAvatar(avatar: AvatarBundle): void {
    avatar.explorer.dispose();
    avatar.root.dispose();
    avatar.labelTexture.dispose();
    for (const material of avatar.materials) {
        material.dispose();
    }
}
