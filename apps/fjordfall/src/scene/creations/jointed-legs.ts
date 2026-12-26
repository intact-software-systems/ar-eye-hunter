import * as THREE from 'three';

import type { Gait } from '../../abilities/travel/travel-design.ts';
import {
    AREA,
    BLOCK_SIZE,
    GRID_SIZE,
    type Volume
} from '../../drawing/extrusion.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import { StepSupport } from './step-support.ts';

const sole = 0x26243c;
const ivory = 0xfff5d1;
const brass = 0xffb139;

export namespace JointedLegs {
    export interface StrutInput {
        readonly from: THREE.Vector3;
        readonly to: THREE.Vector3;
        readonly width: number;
        readonly color: number;
    }

    export interface PoseInput {
        readonly distance: number;
        readonly tick: number;
        readonly flying: boolean;
        readonly terrain?: Terrain;
        readonly reduced: boolean;
    }
}

// Two separate bottom runs are a stronger attachment hint than the outer
// bounds of a raised trunk or tail. The travel frame faces local -X.
export function walkingStance(volume: Volume, forward: number) {
    if (forward % 2) {
        return;
    }
    const row = volume.maxRow * GRID_SIZE;
    const feet = new Set<number>();
    volume.cells.forEach((ink, i) => {
        const x = i % AREA - row;
        if (ink && x >= 0 && x < GRID_SIZE) {
            feet.add(x);
        }
    });
    const origins: number[] = [];
    for (let x = volume.minX; x <= volume.maxX; x++) {
        if (!feet.has(x)) {
            continue;
        }
        const left = x;
        while (feet.has(x + 1)) {
            x++;
        }
        origins.push((x + left - volume.minX - volume.maxX) * BLOCK_SIZE / 2 * (forward === 0 ? -1 : 1));
    }
    if (origins.length === 2) {
        return origins.sort((a, b) => a - b);
    }
}

// Work in units of leg height, with the floor at zero and the nose pointing down -X.
export class JointedLegs {
    readonly hips: THREE.Vector3[] = [];
    private readonly support: StepSupport;
    readonly mesh: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshLambertMaterial>;
    private readonly crawling: boolean;
    private readonly hip = new THREE.Vector3();
    private readonly knee = new THREE.Vector3();
    private readonly ankle = new THREE.Vector3();
    private readonly up = new THREE.Vector3(0, 1, 0);
    private readonly centre = new THREE.Vector3();
    private readonly midpoint = new THREE.Vector3();
    private readonly transform = new THREE.Matrix4();
    private readonly size = new THREE.Vector3();
    private readonly color = new THREE.Color();
    private readonly tint: number;
    private readonly height: number;
    private index = 0;
    private distance?: number;
    private lastTick = 0;
    private stoppedTicks = 0;
    private lift = 0;

    constructor(
        fit: { readonly clearance: number; readonly side: number; readonly length: number; },
        gait: { readonly kind: Gait; readonly tint: number; },
        stance?: readonly number[]
    ) {
        const { clearance: height, side, length } = fit;
        const { kind, tint } = gait;
        this.crawling = kind === 'Crawl';
        this.mesh = new THREE.InstancedMesh(
            new THREE.BoxGeometry(),
            new THREE.MeshLambertMaterial(),
            8 * (this.crawling ? 6 : 2)
        );
        this.height = height;
        this.tint = tint;
        this.mesh.scale.setScalar(height);
        this.mesh.position.y = -height;
        for (const sign of [-1, 1]) {
            if (this.crawling) {
                const spacing = Math.max(length * .36, height);
                for (const x of [-spacing, 0, spacing]) {
                    this.hips.push(new THREE.Vector3(x, -.28 * height, sign * (side + height * .05)));
                }
            }
            else {
                this.hips.push(
                    new THREE.Vector3(0, 0, stance?.[this.hips.length] ?? sign * (side * .72 + height * .24))
                );
            }
        }
        this.support = new StepSupport(this.hips, height, this.crawling);
        this.pose({ distance: 0, tick: 0, flying: false, reduced: false });
    }

    pose({ distance, tick, flying, terrain, reduced }: JointedLegs.PoseInput) {
        const adjust = this.support.prepare({
            mesh: this.mesh,
            floor: flying ? undefined : terrain,
            ticks: tick - this.lastTick,
            reduced
        });
        if (!adjust && distance === this.distance && (this.lift === 0 || tick === this.lastTick)) {
            return;
        }
        if (distance !== this.distance || tick < this.lastTick) {
            this.stoppedTicks = 0;
        }
        else if (!flying) {
            this.stoppedTicks = Math.min(12, this.stoppedTicks + tick - this.lastTick);
        }
        this.lastTick = tick;
        // Wait for two simulation ticks before easing only the airborne feet onto the floor.
        const progress = Math.max(0, this.stoppedTicks - 2) / 10;
        const lift = distance === 0 ? 0 : 1 - progress * progress * (3 - 2 * progress);
        if (!adjust && distance === this.distance && lift === this.lift) {
            return;
        }

        this.lift = lift;
        this.index = 0;
        const stride = this.crawling ? 1.04 : 1.36;
        for (const [i, hip] of this.support.stance.entries()) {
            const cycle = distance / (stride * this.height) + i * .5;
            const phase = cycle - Math.floor(cycle);
            const swing = Math.max(0, phase * 2 - 1);
            // The stance foot moves backwards exactly as far as the body moves forwards.
            const x = stride * (phase <= .5 ? phase - .25 : .25 * Math.cos(Math.PI * swing));
            const y = .18 + lift * .24 * Math.sin(Math.PI * swing) ** 2;
            this.support.place(i, x);
            if (this.crawling) {
                this.crawl(hip, x, y);
            }
            else {
                this.walk(x, y, hip.z / this.height);
            }
        }
        this.distance = distance;
        this.mesh.instanceMatrix.needsUpdate = true;
        this.mesh.boundingSphere = null;
        this.mesh.boundingBox = null;
    }

    private crawl(base: THREE.Vector3, offset: number, y: number) {
        const hip = this.hip.copy(base).divideScalar(this.height);
        hip.y += 1;
        const sign = Math.sign(hip.z);
        const foot = this.ankle.set(hip.x + offset, y, hip.z + sign * this.support.sole.reach);
        // Bend upwards in the vertical plane through the foot, keeping both links the same length.
        const reach = hip.distanceTo(foot);
        const horizontal = Math.hypot(offset, this.support.sole.reach);
        const rise = Math.sqrt(.65 ** 2 - reach ** 2 / 4) / reach;
        const outward = (hip.y - y) * rise / horizontal;
        const knee = this.knee.lerpVectors(hip, foot, .5);
        knee.x += offset * outward;
        knee.z += sign * this.support.sole.reach * outward;
        knee.y += horizontal * rise;
        this.block(hip, this.size.set(.32, .30, .28), sole);
        this.strut({ from: hip, to: knee, width: .24, color: this.tint });
        this.strut({ from: knee, to: foot, width: .19, color: sole });
        this.block(knee, this.size.set(.31, .30, .32), this.tint);
        this.block(this.centre.set(knee.x, knee.y, knee.z + sign * .16), this.size.set(.16, .16, .05), brass);
        this.block(this.centre.set(foot.x, foot.y + .02, foot.z), this.size.set(.30, .10, .27), ivory);
        this.block(this.centre.set(foot.x, foot.y - .06, foot.z), this.size.set(.35, .12, .35), this.tint);
        this.block(
            this.centre.set(foot.x, foot.y - .15, foot.z),
            this.size.set(this.support.sole.length, .06, this.support.sole.width),
            sole
        );
    }

    private strut({ from, to, width, color }: JointedLegs.StrutInput) {
        this.transform.identity().lookAt(from, to, this.up).scale(this.size.set(width, width, .65)).setPosition(
            this.midpoint.lerpVectors(from, to, .5)
        );
        this.write(color);
    }

    private walk(x: number, y: number, z: number) {
        // Intersect two equal-length links. The forward solution keeps both knees facing the nose.
        const drop = 1 - y;
        const reach = Math.hypot(x, drop);
        const bend = Math.sqrt(.48 ** 2 - reach ** 2 / 4) / reach;
        const hip = this.hip.set(0, 1, z);
        const knee = this.knee.set(x / 2 - drop * bend, 1 - drop / 2 - x * bend, z);
        this.block(hip, this.size.set(.24, .18, .23), sole);
        this.link(hip, knee);
        this.link(knee, this.ankle.set(x, y, z));
        this.block(knee, this.size.set(.21, .21, .24), this.tint);
        this.block(knee, this.size.set(.11, .11, .26), brass);
        this.block(this.centre.set(x, y + .055, z), this.size.set(.26, .10, .29), ivory);
        this.block(this.centre.set(x - this.support.sole.toe, y - .045, z), this.size.set(.45, .17, .31), this.tint);
        this.block(
            this.centre.set(x - this.support.sole.toe, y - .145, z),
            this.size.set(this.support.sole.length, .07, this.support.sole.width),
            sole
        );
    }

    private link(from: THREE.Vector3, to: THREE.Vector3) {
        const angle = Math.atan2(from.x - to.x, to.y - from.y);
        this.transform.makeRotationZ(angle).scale(this.size.set(.13, .48, .13)).setPosition(
            this.midpoint.lerpVectors(from, to, .5)
        );
        this.write(sole);
    }

    private block(centre: THREE.Vector3, size: THREE.Vector3, color: number) {
        this.transform.makeScale(size.x, size.y, size.z).setPosition(centre);
        this.write(color);
    }

    private write(color: number) {
        this.transform.elements[12] += this.support.shift.x;
        this.transform.elements[14] += this.support.shift.z;
        this.mesh.setMatrixAt(this.index, this.transform);
        if (this.distance === undefined) {
            this.mesh.setColorAt(this.index, this.color.setHex(color));
        }
        this.index++;
    }

    dispose() {
        this.mesh.dispose();
        this.mesh.geometry.dispose();
        this.mesh.material.dispose();
    }
}
