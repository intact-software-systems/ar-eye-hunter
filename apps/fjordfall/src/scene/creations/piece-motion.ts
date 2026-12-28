import * as THREE from 'three';

import { BLOCK_SIZE } from '../../drawing/extrusion.ts';
import type { PartPose } from '../../parts/animation/animation.ts';
import { samplePartPose } from '../../parts/follow-turns.ts';
import type { ObjectPart } from '../../parts/part-selection.ts';
import type { SoloFrame } from '../../play/solo-play.ts';
import type { Piece } from './creation-pieces.ts';
import type { RideBalance } from './ride-balance.ts';
import type { SwimWave } from './swim-wave.ts';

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
    readonly balance?: RideBalance;
    readonly clearance: number;
    readonly wheels: boolean;
}

export function pieceMotion({ pose, tick, reduced, wave, light, balance, clearance, wheels }: Motion) {
    function elapsed(part?: ObjectPart) {
        if (!part || (reduced && wave && part.ability === 'Automatic')) {
            return;
        }
        const track = pose.animations.find((entry) => entry.id === part.id);
        return track && (tick - track.start) / 60;
    }
    if (reduced) {
        balance?.reset();
    }
    const lean = reduced ? undefined : balance?.sample(pose, tick);
    // Wheels sit directly on the floor. Compress the sprung body towards the
    // axle while a load is hanging, never lower the vehicle through the road.
    const loaded = pose.hoist && wheels && !pose.travel?.flying;
    const suspension = Math.max(-.2 * clearance, balance?.rise ?? 0);
    return {
        whole: (part?: ObjectPart) => samplePartPose({ part, elapsed: elapsed(part) }),
        apply(piece: Piece) {
            const { surface, part, pivot } = piece;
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
            if (piece.wheelRadius && pose.travel) {
                surface.mesh.rotation.z = reduced
                    ? 0
                    : pose.travel.metres / piece.wheelRadius * (part?.clip?.reverse ? -1 : 1);
            }
            else {
                if (lean) {
                    surface.mesh.position.applyQuaternion(lean);
                    surface.mesh.quaternion.premultiply(lean);
                }
                if (loaded) {
                    surface.mesh.position.y *= .94;
                    surface.mesh.scale.y *= .94;
                }
                surface.mesh.position.y += suspension;
            }
        }
    };
}
