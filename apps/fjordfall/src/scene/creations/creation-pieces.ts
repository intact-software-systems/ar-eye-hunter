import { jsonEquals } from '@shared/repository/state-utils.ts';
import * as THREE from 'three';
import { paintedWheelPair } from '../../abilities/travel-design.ts';
import { createClip } from '../../parts/animation.ts';

import { computeLooseMounts } from '../../drawing/block-mount.ts';
import { BLOCK_SIZE, blockCenter, computeSize, type Volume } from '../../drawing/extrusion.ts';
import { visibleSurface } from '../../drawing/sculpt/block-stroke.ts';
import type { PartPose } from '../../parts/animation.ts';
import { samplePartPose } from '../../parts/follow-turns.ts';
import type { ObjectPart, PartTool } from '../../parts/part-selection.ts';
import type { SoloFrame } from '../../play/solo-play.ts';
import { computeFinLength } from '../../play/swimming/swimmer-view.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { MountedFace } from '../face/mounted-face.ts';
import { computePaintFootprint, createVoxelMesh, type VoxelMesh } from '../voxel-mesh.ts';
import { MountedFin } from './mounted-fin.ts';
import { SurfaceNets } from './surface-nets.ts';
import { SwimWave } from './swim-wave.ts';

interface SurfaceArt {
    readonly fin: MountedFin | undefined;
    readonly face: MountedFace | undefined;
}

export interface Piece {
    readonly surface: VoxelMesh;
    readonly part?: ObjectPart;
    readonly pivot: THREE.Vector3;
    readonly selected: boolean;
    readonly wheelRadius?: number;
}

interface PieceAssembly {
    readonly fineCurves: boolean;
    readonly item: WorldObject;
    readonly tool: PartTool | undefined;
    readonly model: THREE.Group;
    readonly volume: Volume;
    readonly material: THREE.MeshLambertMaterial;
    readonly wave: SwimWave | undefined;
}

export function createPieces({ item, tool, model, volume, material, wave, fineCurves }: PieceAssembly) {
    const pieces: Piece[] = [];
    const wheels = paintedWheelPair(item);
    const remaining = volume.cells.slice();
    // Derive the contour before separating moving pieces so their joints stay unlit.
    const visible = tool?.isolate ? undefined : visibleSurface(volume, item.parts ?? []);
    const footprint = visible && computePaintFootprint(visible.cells);
    const corners = item.surface === 'Smooth' && visible ? new SurfaceNets(visible, fineCurves) : undefined;
    const add = (cells: Uint8Array, part?: ObjectPart, selected = false) => {
        if (!cells.some(Boolean)) {
            return;
        }
        const surface = createVoxelMesh({ ...volume, cells, corners, footprint }, material.clone(), item);
        wave?.attach(surface);
        const pivot = new THREE.Vector3();
        if (part) {
            const joint = selected ? tool?.turnPreview?.pivot ?? part.pivot : part.pivot;
            pivot.fromArray(blockCenter(volume, joint)).multiplyScalar(BLOCK_SIZE);
        }
        surface.mesh.geometry.translate(-pivot.x, -pivot.y, -pivot.z);
        // Only generated spins follow the road. Keep hand-edited tracks on their own clock.
        const wheelRadius = part?.clip && wheels?.includes(part) &&
                jsonEquals(part.clip, { ...createClip('Spin', 'z', part.travel), reverse: part.clip.reverse })
            ? pivot.y * (item.scale ?? 1)
            : undefined;
        pieces.push({ surface, part, pivot, selected, wheelRadius });
        model.add(surface.mesh);
    };
    const selected = new Uint8Array(remaining.length);
    for (const block of tool?.blocks ?? []) {
        selected[block] = remaining[block];
        remaining[block] = 0;
    }
    for (const part of item.parts ?? []) {
        if (part.whole) {
            continue;
        }
        const cells = new Uint8Array(remaining.length);
        for (const block of part.blocks) {
            cells[block] = remaining[block];
            remaining[block] = 0;
        }
        if (!part.hidden && !tool?.isolate) {
            add(cells, part);
        }
    }
    if (!tool?.isolate) {
        add(remaining);
    }
    if (tool) {
        add(selected, item.parts?.find((p) => p.id === tool.part), true);
    }
    return pieces;
}

export function mountSurfaceArt(item: WorldObject, volume: Volume, pieces: readonly Piece[]): SurfaceArt {
    const fin = item.swimDesign?.fin;
    const design = item.faceDesign;
    const finSurface = fin && findSurface(pieces, fin.face);
    const faceSurface = design && !computeLooseMounts(item, volume.cells).needsFace && findSurface(pieces, design.face);
    return {
        fin: fin && finSurface
            ? new MountedFin({ ...finSurface, fin, length: computeFinLength(computeSize(volume)) })
            : undefined,
        face: design && faceSurface
            ? new MountedFace({ ...faceSurface, design, volume, forward: item.forward })
            : undefined
    };
}
function findSurface(pieces: readonly Piece[], address: number) {
    for (const { surface } of pieces) {
        const index = surface.faces.indexOf(address);
        if (index >= 0) {
            return { owner: surface.mesh, corner: index * 4 };
        }
    }
}

export function transform(mesh: THREE.Object3D, pivot: THREE.Vector3, pose: PartPose) {
    mesh.position.copy(pivot).addScaledVector(new THREE.Vector3(...pose.translation), BLOCK_SIZE);
    const [x, y, z] = pose.rotation;
    const radians = Math.PI / 180;
    mesh.rotation.set(x * radians, y * radians, z * radians);
    mesh.scale.setScalar(pose.scale);
}

interface Motion {
    readonly pose: SoloFrame['poses'][number];
    readonly tick: number;
    readonly reduced: boolean;
    readonly wave?: SwimWave;
    readonly light: string;
}

export function pieceMotion({ pose, tick, reduced, wave, light }: Motion) {
    function elapsed(part?: ObjectPart) {
        if (!part || (reduced && wave && part.ability === 'Automatic')) {
            return;
        }
        const track = pose.animations.find((entry) => entry.id === part.id);
        return track && (tick - track.start) / 60;
    }
    return {
        whole: (part?: ObjectPart) => samplePartPose({ part, elapsed: elapsed(part) }),
        apply({ surface, part, pivot }: Piece) {
            wave?.apply(surface, reduced);
            const time = elapsed(part);
            transform(
                surface.mesh,
                pivot,
                samplePartPose({ part, elapsed: time, turnDegrees: pose.turnDegrees, springs: pose.springs })
            );
            const glow = time !== undefined && part?.ability === 'Light up'
                ? part.light
                : pose.lit && !reduced
                ? light
                : 0;
            surface.mesh.material.emissive.set(glow);
            if (!glow && time !== undefined && part?.clip?.name === 'Motor') {
                const turnsPerSecond = part.clip.speed / part.clip.duration;
                const strength = reduced || turnsPerSecond > .4
                    ? .23
                    : .2 + .10 * Math.cos(4 * Math.PI * time * turnsPerSecond);
                surface.mesh.material.emissive.setHex(0xffbb57).multiplyScalar(strength);
            }
        }
    };
}
