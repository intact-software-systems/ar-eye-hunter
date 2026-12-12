import { PointLight } from '@babylonjs/core/Lights/pointLight.js';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import { type StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

import { type RelicPublicSnapshot, type RelicRoom } from '@relic-hunters/mod.ts';

import { relicNeonAccentForRoom } from '../neonTheme.ts';
import {
    blackHumourSignForRoom,
    facilityRoomCallsign,
    facilityRoomPosition
} from '../relic-scene-model.ts';
import {
    createRoomAccentMaterial,
    createTextMaterial,
    createVaultFloor
} from './relic-materials.ts';
import { type RelicSceneRuntime } from './relic-scene-runtime.ts';
import { FLOOR_Y, ROOM_FLOOR_SIZE } from './relic-scene-space.ts';

interface RoomArchitecture {
    readonly runtime: RelicSceneRuntime;
    readonly room: RelicRoom;
    readonly root: TransformNode;
    readonly accent: PBRMaterial;
}

export interface RoomBundle {
    roomId: string;
    root: TransformNode;
    accent: PBRMaterial;
    light: PointLight;
    signMaterial: StandardMaterial;
}

export function createWorldBase(runtime: RelicSceneRuntime): void {
    const { scene, materials } = runtime;
    const base = MeshBuilder.CreateGround('vault-depths', { width: 240, height: 240 }, scene);
    base.position.y = -6;
    base.material = materials.floor;
    base.isPickable = false;
    materials.floorPanel.albedoTexture = createVaultFloor(scene);
}

export function rebuildFacility(runtime: RelicSceneRuntime, snapshot: RelicPublicSnapshot): void {
    clearFacility(runtime);
    const roomById = new Map(snapshot.map.map((room) => [room.id, room]));

    for (const room of snapshot.map) {
        runtime.rooms.set(room.id, createRoomBundle(runtime, room));
    }

    if (snapshot.map.length) {
        createVaultRibs(runtime);
    }
    const seenEdges = new Set<string>();
    for (const room of snapshot.map) {
        for (const neighborId of room.neighbors) {
            const neighbor = roomById.get(neighborId);
            if (!neighbor) {
                continue;
            }
            const key = [room.id, neighbor.id].sort().join(':');
            if (seenEdges.has(key)) {
                continue;
            }
            seenEdges.add(key);
            runtime.transientMeshes.push(...createCorridor(runtime, room, neighbor));
        }
    }
}

function createVaultRibs(runtime: RelicSceneRuntime): void {
    const { scene, materials } = runtime;
    const center = Vector3.Zero();
    for (const room of runtime.rooms.values()) {
        center.addInPlace(room.root.position);
    }
    center.scaleInPlace(1 / runtime.rooms.size);
    const radius =
        Math.max(...Array.from(runtime.rooms.values(), (room) => Vector3.Distance(center, room.root.position))) + 19;
    const columns: Mesh[] = [];
    const lamps: Mesh[] = [];
    for (let index = 0; index < 48; index++) {
        const angle = index * Math.PI / 24;
        const x = Math.sin(angle);
        const z = Math.cos(angle);
        const width = radius * 0.098;
        const column = MeshBuilder.CreateBox('vault-rib', { width, height: 40, depth: 2.8 }, scene);
        column.position.set(center.x + radius * x, 12, center.z + radius * z);
        column.rotation.y = angle;
        column.material = materials.wall;
        columns.push(column);
        const lamp = MeshBuilder.CreateBox('vault-sconce', {
            width: 0.17,
            height: index % 3 === 0 ? 14 : 6,
            depth: 0.12
        }, scene);
        lamp.position.set(center.x + (radius - 1.4) * x, 7, center.z + (radius - 1.4) * z);
        lamp.rotation.y = angle;
        lamp.material = materials.amber;
        lamps.push(lamp);
    }
    for (const segments of [columns, lamps]) {
        const merged = Mesh.MergeMeshes(segments);
        if (merged) {
            merged.isPickable = false;
            runtime.vaultBackdrop.push(merged);
        }
    }
}

export function clearFacility(runtime: RelicSceneRuntime): void {
    for (const bundle of runtime.rooms.values()) {
        bundle.light.dispose();
        bundle.accent.dispose();
        bundle.signMaterial.dispose(false, true);
        bundle.root.dispose();
    }
    runtime.rooms.clear();
    runtime.mapKey.value = undefined;
    for (const mesh of [...runtime.transientMeshes, ...runtime.vaultBackdrop]) {
        mesh.dispose();
    }
    runtime.transientMeshes = [];
    runtime.vaultBackdrop = [];
}

function createRoomBundle(runtime: RelicSceneRuntime, room: RelicRoom): RoomBundle {
    const { scene, materials } = runtime;
    const root = new TransformNode(`facility-room-${room.id}`, scene);
    const position = facilityRoomPosition(room);
    root.position.set(position.x, 0, position.z);

    const accent = createRoomAccentMaterial(scene, room);
    const skirt = MeshBuilder.CreateBox(
        `facility-room-${room.id}-skirt`,
        { width: ROOM_FLOOR_SIZE + 0.62, height: 0.7, depth: ROOM_FLOOR_SIZE + 0.62 },
        scene
    );
    skirt.position.y = -0.38;
    skirt.material = materials.wall;
    skirt.parent = root;

    const floor = MeshBuilder.CreateBox(
        `facility-room-${room.id}-floor`,
        { width: ROOM_FLOOR_SIZE, height: 0.24, depth: ROOM_FLOOR_SIZE },
        scene
    );
    floor.position.y = FLOOR_Y - 0.12;
    floor.material = room.collapsed ? materials.danger : materials.floorPanel;
    floor.metadata = { roomId: room.id };
    floor.parent = root;

    const architecture = { runtime, room, root, accent };
    createRoomRails(architecture);
    const signMaterial = createRoomSign(architecture);
    createSearchKiosk(runtime, room, root);
    for (const side of [-1, 1]) {
        const pillar = new TransformNode('vault-pillar', scene);
        pillar.parent = root;
        pillar.position.set(side * 5.85, FLOOR_Y, 5.86);
        pillar.scaling.setAll(1.17);
        runtime.models.place('signal-pillar', pillar, 4.8);
    }
    const light = new PointLight(
        `facility-room-${room.id}-accent-light`,
        new Vector3(position.x, 3.2, position.z),
        scene
    );
    light.diffuse = Color3.FromHexString(relicNeonAccentForRoom(room).emissive);
    light.range = 18;
    light.intensity = room.collapsed ? 1 : room.unstable ? 3 : 2;

    return {
        roomId: room.id,
        root,
        accent,
        light,
        signMaterial
    };
}

interface RoomStrip {
    readonly name: string;
    readonly width: number;
    readonly depth: number;
    readonly x: number;
    readonly z: number;
}

function createRoomRails({ runtime, room, root, accent }: RoomArchitecture): void {
    const halfFloor = ROOM_FLOOR_SIZE / 2;
    const strips: readonly RoomStrip[] = [
        { name: 'rail-n', width: ROOM_FLOOR_SIZE, depth: 0.08, x: 0, z: -halfFloor },
        { name: 'rail-s', width: ROOM_FLOOR_SIZE, depth: 0.08, x: 0, z: halfFloor },
        { name: 'rail-e', width: 0.08, depth: ROOM_FLOOR_SIZE, x: halfFloor, z: 0 },
        { name: 'rail-w', width: 0.08, depth: ROOM_FLOOR_SIZE, x: -halfFloor, z: 0 }
    ];
    for (const strip of strips) {
        const mesh = MeshBuilder.CreateBox(`facility-room-${room.id}-${strip.name}`, {
            width: strip.width,
            height: 0.07,
            depth: strip.depth
        }, runtime.scene);
        mesh.position.set(strip.x, 0.31, strip.z);
        mesh.material = accent;
        mesh.metadata = { roomId: room.id };
        mesh.parent = root;
    }
}

function createRoomSign({ runtime, room, root, accent }: RoomArchitecture): StandardMaterial {
    const signBack = MeshBuilder.CreateBox(
        `facility-room-${room.id}-sign-back`,
        { width: 3.6, height: 0.96, depth: 0.08 },
        runtime.scene
    );
    signBack.position.set(1.35, 2.89, ROOM_FLOOR_SIZE / 2);
    for (const side of [-1, 1]) {
        const support = MeshBuilder.CreateBox('lintel', { width: 0.2, height: 3.46, depth: 0.28 }, runtime.scene);
        support.position.set(1.35 + 1.9 * side, 1.93, ROOM_FLOOR_SIZE / 2);
        support.parent = root;
        support.material = runtime.materials.wall;
        support.metadata = { roomId: room.id };
    }
    signBack.material = accent;
    signBack.metadata = { roomId: room.id };
    signBack.parent = root;

    const sign = MeshBuilder.CreatePlane(`facility-room-${room.id}-sign`, { width: 3.46, height: 0.82 }, runtime.scene);
    sign.position.set(1.35, 2.89, ROOM_FLOOR_SIZE / 2 - 0.05);
    const material = createTextMaterial(runtime.scene, `sign-${room.id}`, {
        title: facilityRoomCallsign(room),
        detail: blackHumourSignForRoom(room),
        accent: relicNeonAccentForRoom(room).emissive
    });
    sign.material = material;
    sign.metadata = { roomId: room.id };
    sign.parent = root;
    return material;
}

function createSearchKiosk(
    runtime: RelicSceneRuntime,
    room: RelicRoom,
    root: TransformNode
): void {
    const kiosk = MeshBuilder.CreateBox(
        `facility-room-${room.id}-kiosk`,
        { width: 1.6, height: 3, depth: 1.6 },
        runtime.scene
    );
    kiosk.position.set(4.1, FLOOR_Y + 1.5, 2.85);
    kiosk.visibility = 0;
    const beacon = new TransformNode('atlas', runtime.scene);
    beacon.parent = root;
    beacon.position.set(kiosk.position.x, FLOOR_Y, kiosk.position.z);
    runtime.models.place('atlas-beacon', beacon, 2.93);
    const pad = MeshBuilder.CreateCylinder(
        'search-pad',
        { height: 0.04, diameter: 1.65, tessellation: 24 },
        runtime.scene
    );
    pad.position.copyFrom(beacon.position);
    pad.parent = root;
    pad.metadata = { roomId: room.id, primeAction: 'search' };
    pad.material = room.kind === 'trap' || room.unstable ? runtime.materials.danger : runtime.materials.cyan;
    kiosk.metadata = { roomId: room.id, primeAction: 'search' };
    kiosk.parent = root;
}

function createCorridor(
    runtime: RelicSceneRuntime,
    from: RelicRoom,
    to: RelicRoom
): Mesh[] {
    const a = facilityRoomPosition(from);
    const b = facilityRoomPosition(to);
    const mid = Vector3.Center(a, b);
    const dx = Math.abs(a.x - b.x);
    const dz = Math.abs(a.z - b.z);
    const alongX = dx >= dz;
    const length = Math.max(1.1, (alongX ? dx : dz) - ROOM_FLOOR_SIZE + 0.9);
    const floor = MeshBuilder.CreateBox(
        `facility-corridor-${from.id}-${to.id}`,
        {
            width: alongX ? length : 3.25,
            height: 0.18,
            depth: alongX ? 3.25 : length
        },
        runtime.scene
    );
    floor.position.set(mid.x, 0.12, mid.z);
    floor.material = runtime.materials.corridor;
    floor.metadata = { roomId: to.id };

    const seam = MeshBuilder.CreateBox(
        `facility-corridor-${from.id}-${to.id}-seam`,
        {
            width: alongX ? length : 0.12,
            height: 0.05,
            depth: alongX ? 0.12 : length
        },
        runtime.scene
    );
    seam.position.set(mid.x, 0.27, mid.z);
    seam.material = from.unstable || to.unstable ? runtime.materials.danger : runtime.materials.cyan;
    seam.metadata = { roomId: to.id };
    return [floor, seam];
}

export function updateRoomHighlights(runtime: RelicSceneRuntime): void {
    const snapshot = runtime.snapshot.value;
    const selectedRoomId = runtime.selectedRoomId.value;
    const localPlayer = snapshot.players.find((player) => player.playerId === runtime.localPlayerId.value);
    for (const room of snapshot.map) {
        const bundle = runtime.rooms.get(room.id);
        if (!bundle) {
            continue;
        }
        const strength = room.id === selectedRoomId ? 1.45 : room.id === localPlayer?.roomId ? 1.05 : 0.8;
        bundle.accent.emissiveColor = Color3.FromHexString(relicNeonAccentForRoom(room).emissive).scale(strength);
    }
}
