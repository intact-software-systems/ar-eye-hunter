import * as THREE from 'three';

import {
    BLOCK_SIZE,
    type Volume
} from '../../drawing/extrusion.ts';
import { fishProfile } from '../../drawing/forms/fish-profile.ts';
import type { SoloFrame } from '../../play/solo-play.ts';
import { bellPulse } from '../../play/swimming/bell-pulse.ts';
import { resolveSwimHeading } from '../../play/swimming/resolve-swim-heading.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { VoxelMesh } from '../voxel-mesh.ts';

// Sample only displayed poses. Neither the shader nor the draw rate controls simulation.
export class SwimWave {
    readonly facesRight: boolean;
    private readonly pulsing: boolean;
    private readonly armLength: number;
    private readonly fin;
    private readonly base;
    private readonly center;
    private readonly width;
    constructor(item: WorldObject, volume: Volume) {
        this.pulsing = item.swim?.personality === 'Pulsing';
        this.armLength = item.swim?.personality === 'Rippling'
            ? (volume.maxRow - volume.minRow + 1) * BLOCK_SIZE * .55
            : 0;
        const shape = fishProfile(item.sketch, volume);
        this.facesRight = resolveSwimHeading(item, shape) === 'Right';
        this.width = (volume.maxX - volume.minX + 1) * BLOCK_SIZE;
        this.center = (volume.minX + volume.maxX) / 2;
        this.fin = new Set(shape?.fin.map((column) => column.x));
        this.base = shape ? (volume.maxRow + 1 - shape.base) * BLOCK_SIZE : 0;
    }
    // Two relative shapes encode sin(phase - lag). A third bends the tail and dorsal fin on turns.
    // Use whole-model coordinates before translating each part around its own pivot.
    attach(surface: VoxelMesh) {
        const { width, center, fin, base } = this;
        const mesh = surface.mesh;
        const geometry = mesh.geometry;
        const vertices = geometry.getAttribute('position');
        const sine = new THREE.BufferAttribute(new Float32Array(vertices.count * 3), 3);
        const cosine = new THREE.BufferAttribute(new Float32Array(vertices.count * 3), 3);
        const steering = new THREE.BufferAttribute(new Float32Array(vertices.count * 3), 3);
        for (let i = 0; i < vertices.count; i++) {
            if (this.armLength) {
                // Delay the wave down each arm. Shared vertices have the same phase across paint seams.
                const reach = Math.max(0, 1 - vertices.getY(i) / this.armLength);
                const curl = this.armLength * .16 * reach ** 2;
                const delay = vertices.getX(i) / width * 10 - reach * 4;
                sine.setXYZ(i, .6 * curl * Math.sin(delay), 0, curl * Math.cos(delay));
                cosine.setXYZ(i, .6 * curl * Math.cos(delay), 0, -curl * Math.sin(delay));
                continue;
            }
            const along = .5 + (this.facesRight ? -1 : 1) * vertices.getX(i) / width;
            const lag = along * Math.PI * 1.6;
            const amplitude = width * (.006 + .08 * along * along);
            const column = Math.round(vertices.getX(i) / BLOCK_SIZE + center - .5);
            const height = fin.has(column) || fin.has(column + 1) ? Math.max(0, vertices.getY(i) - base) : 0;
            steering.setZ(i, height * .45 + width * .035 * along * along);
            if (this.pulsing) {
                sine.setXYZ(i, -.14 * vertices.getX(i), -.06 * vertices.getY(i), -.14 * vertices.getZ(i));
                continue;
            }
            sine.setZ(i, amplitude * Math.cos(lag));
            cosine.setZ(i, -amplitude * Math.sin(lag));
        }
        geometry.morphTargetsRelative = true;
        geometry.morphAttributes.position = [sine, cosine, steering];
        mesh.updateMorphTargets();
    }

    private tick = -1;
    private previous?: SoloFrame['poses'][number];
    private phase = 0;
    private speed = 0;
    private turn = 0;
    reset() {
        this.previous = undefined;
    }
    preview(tick: number) {
        this.phase = this.pulsing ? bellPulse(tick) : tick / 60 * 4;
        this.speed = this.turn = 0;
    }
    advance(pose: SoloFrame['poses'][number], tick: number) {
        const before = this.previous;
        const elapsed = (tick - this.tick) / 60;
        if (!before || elapsed < 0 || elapsed > .5) {
            this.phase = tick / 60 * 4;
            this.speed = 0;
            this.turn = 0;
        }
        else if (elapsed > 0) {
            const distance = Math.hypot(pose.x - before.x, pose.z - before.z, pose.y - before.y);
            const speed = Math.min(8, distance / elapsed);
            const delta = pose.yaw - before.yaw;
            const rate = Math.atan2(Math.sin(delta), Math.cos(delta)) / elapsed;
            const blend = 1 - Math.exp(-elapsed * 10);
            this.turn += (Math.max(-1, Math.min(1, rate / 2)) - this.turn) * blend;
            this.speed += (speed - this.speed) * blend;
            this.phase += elapsed * (4 + speed);
        }
        if (this.pulsing) {
            this.phase = bellPulse(pose.swimTicks ?? tick);
        }
        this.previous = pose;
        this.tick = tick;
    }
    apply(surface: VoxelMesh, reduced: boolean) {
        const weights = surface.mesh.morphTargetInfluences!;
        const strength = reduced ? 0 : .6 + Math.min(.4, this.speed * .14);
        weights[0] = this.pulsing ? (reduced ? 0 : this.phase) : strength * Math.sin(this.phase);
        weights[1] = this.pulsing ? 0 : strength * Math.cos(this.phase);
        weights[2] = reduced ? 0 : this.facesRight ? -this.turn : this.turn;
    }
}
