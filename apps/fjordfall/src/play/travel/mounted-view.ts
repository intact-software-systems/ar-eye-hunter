import {
    Euler,
    Quaternion,
    Vector3
} from 'three';

import { BLOCK_SIZE } from '../../drawing/extrusion.ts';
import { samplePartPose } from '../../parts/follow-turns.ts';
import { step } from '../participant.ts';
import type { PlayObject } from '../play-object.ts';
import type { PlayFrame } from '../solo-play.ts';

export function mountedView(driver: PlayObject, tick: number): PlayFrame['camera'] {
    const camera = driver.item.camera!;
    const radians = Math.PI / 180;
    const position = new Vector3().fromArray(driver.mount!);
    const orientation = new Quaternion().setFromEuler(
        new Euler(camera.pitch * radians, camera.yaw * radians, 0, 'YXZ')
    );
    for (const anchor of driver.cameraTracks) {
        const start = driver.animations.get(anchor.part.id);
        const elapsed = start === undefined ? undefined : (tick - start) * step;
        const pose = samplePartPose({
            part: anchor.part,
            elapsed,
            turnDegrees: driver.turn?.degrees,
            springs: driver.turn?.springs
        });
        const pivot = new Vector3().fromArray(anchor.pivot);
        const [x, y, z] = pose.rotation;
        const turn = new Quaternion().setFromEuler(new Euler(x * radians, y * radians, z * radians));
        position.sub(pivot).multiplyScalar(pose.scale).applyQuaternion(turn).add(pivot).addScaledVector(
            new Vector3(...pose.translation),
            BLOCK_SIZE * (driver.item.scale ?? 1)
        );
        orientation.premultiply(turn);
    }
    const parent = new Quaternion().setFromEuler(new Euler(0, driver.modelYaw(driver.box.yaw), 0));
    position.applyQuaternion(parent);
    const angles = new Euler().setFromQuaternion(orientation.premultiply(parent), 'YXZ');
    return {
        x: driver.box.x + position.x,
        z: driver.box.z + position.z,
        y: driver.elevation + (driver.travelSize?.clearance ?? 0) + position.y,
        yaw: angles.y,
        pitch: angles.x
    };
}
