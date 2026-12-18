import { Vector3, type Group } from 'three';

import { creationFit } from '../creations/creation-fit.ts';
import type { SceneStage } from '../rendering/scene-stage.ts';
import { fitFrame } from './camera-fit.ts';

function occupiedSpace(root: Group) {
    root.updateWorldMatrix(true, false);
    return creationFit(root).bounds.clone().applyMatrix4(root.matrixWorld);
}

// Stage the greeting for this frame only. The simulation keeps both real positions and owns travel.
export function frameEncounter({ camera, meeting, objects, cabins }: SceneStage, portal?: string) {
    const id = meeting?.answer?.id ?? portal;
    const host = id && objects.get(id);
    if (!host || !host.root.visible) {
        return;
    }
    const bounds = occupiedSpace(host.root);
    const visitor = meeting && objects.get(meeting.id);
    if (visitor?.root.visible) {
        const guest = occupiedSpace(visitor.root);
        // A home visit stays seated until the cabin releases its guest, even if the home is removed mid-greeting.
        if (!meeting?.atHome && !cabins.has(host.item.id)) {
            const gap = Math.max(.2, (bounds.max.x - bounds.min.x) * .12);
            const offset = new Vector3(
                bounds.max.x + gap - guest.min.x,
                0,
                host.root.position.z - visitor.root.position.z
            );
            visitor.root.position.add(offset);
            guest.translate(offset);
        }
        bounds.union(guest);
    }
    if (bounds.isEmpty()) {
        return;
    }
    const { x: width, y: height, z: depth } = bounds.getSize(new Vector3());
    const centre = bounds.getCenter(new Vector3());
    const elevation = .24;
    const yaw = meeting ? 0 : camera.rotation.y;
    const { distance } = fitFrame({ width, height, depth }, { yaw, elevation, aspect: camera.aspect });
    const reach = distance * Math.cos(elevation);
    camera.position.set(
        centre.x + reach * Math.sin(yaw),
        centre.y + distance * Math.sin(elevation),
        centre.z + reach * Math.cos(yaw)
    );
    camera.rotation.set(-elevation, yaw, 0, 'YXZ');
}
