import * as THREE from 'three';

import type { SoloFrame } from '../../play/solo-play.ts';
import { creationFit } from '../creations/creation-fit.ts';
import type { CreationMesh } from '../creations/creation-mesh.ts';
import { hitsVisibleActor } from '../hits-visible-actor.ts';
import type { Attention } from './invention-interest.ts';

export interface AttentionView {
    readonly scene: THREE.Scene;
    readonly objects: ReadonlyMap<string, CreationMesh>;
    readonly camera: THREE.PerspectiveCamera;
    readonly reduced: boolean;
    readonly busy?: boolean;
    readonly focus?: string;
}

interface Search {
    readonly friend: string;
    readonly origin: THREE.Vector3;
    readonly attention?: Attention;
}

export function attentionTarget(
    frame: SoloFrame,
    { friend, origin, attention }: Search,
    { objects, focus, camera }: AttentionView
) {
    let best = 6;
    let nearest: { toy: CreationMesh; to: THREE.Vector3; } | undefined;
    for (const pose of frame.poses) {
        const lookingElsewhere = focus && focus !== friend && focus !== pose.id;
        if (pose.id === friend || (!attention && pose.animations.length) || lookingElsewhere) {
            continue;
        }
        const entry = objects.get(pose.id);
        if (
            !entry?.root.visible ||
            (pose.id !== attention?.favourite &&
                !(attention && entry.item.travelDesign?.wings && !pose.travel?.flying) &&
                !entry.item.parts?.some((part) => !part.whole && !part.hidden))
        ) {
            continue;
        }
        const range = origin.distanceTo(entry.root.position);
        const favourite = pose.id === attention?.favourite;
        const to = range < 6 && (favourite || range < best) && pin(entry, camera);
        if (to) {
            nearest = { toy: entry, to };
            best = favourite ? 0 : range;
        }
    }
    return nearest;
}

export function pin(entry: CreationMesh, camera: THREE.PerspectiveCamera) {
    const { bounds } = creationFit(entry.root);
    const point = bounds.getCenter(new THREE.Vector3());
    point.y = bounds.max.y;
    entry.root.localToWorld(point).project(camera);
    if (Math.abs(point.x) < .93 && Math.abs(point.y) < .9 && Math.abs(point.z) < 1) {
        return point;
    }
}

export function centre(entry: CreationMesh) {
    return entry.root.localToWorld(creationFit(entry.root).bounds.getCenter(new THREE.Vector3()));
}

export function visible(entry: CreationMesh, { camera, scene }: Pick<AttentionView, 'camera' | 'scene'>) {
    entry.root.updateMatrixWorld(true);
    const direction = centre(entry).sub(camera.position).normalize();
    return hitsVisibleActor(new THREE.Raycaster(camera.position, direction), scene, entry.root);
}
