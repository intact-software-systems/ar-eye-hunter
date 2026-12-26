import * as THREE from 'three';

import { fallenBranch } from '../../../play/physics/fallen-branch.ts';
import type { SoloFrame } from '../../../play/solo-play.ts';
import { swimClearance } from '../../../play/swimming/swimming-space.ts';
import { shellApproach } from '../../../terrain/shell-bank.ts';
import type { WorldObject } from '../../../world/fjord-world.ts';
import type { CreationMesh } from '../../creations/creation-mesh.ts';
import { disposeTree } from '../../dispose-tree.ts';
import { LandscapeBlocks } from '../landscape-blocks.ts';
import { ShellCove } from './shell-cove.ts';
import { ShoreMotion } from './shore-motion.ts';

const stems = [-4.8, -4.6, 1.1, 1.3, 1.5, 2.9, 3.2, 3.4, 4.2, 4.4];
const stones = 7;
const crests = 18;
function shoreDetails() {
    const blocks = new LandscapeBlocks();
    for (const x of stems) {
        blocks.add([x, 0, 0], [1, 1, 1], x % 1 > .3 ? 0x92bd43 : 0x459959);
    }
    for (let i = 0; i < stones; i++) {
        blocks.add([0, 0, 0], [1, 1, 1], i % 2 ? 0xd6c794 : 0x918575);
    }
    for (let i = 0; i < crests; i++) {
        blocks.add([0, 0, 0], [1, 1, 1], 0xbbfff3);
    }
    const mesh = blocks.createMesh(null);
    mesh.frustumCulled = false;
    return mesh;
}

function createBranch() {
    const wood = new LandscapeBlocks();
    const { x, z, width } = fallenBranch;
    wood.add([width / 2, 0, 0], [width, .42, .46], 0x85442b);
    wood.add([width / 2, .2, 0], [width - .16, .11, .3], 0xb36f3f);
    wood.add([width, 0, 0], [.05, .32, .36], 0xf3be79);
    wood.addBeam([.5, 0, 0], [1.2, .55, 0], 0x85442b);
    wood.addBeam([2.1, 0, 0], [2.8, .45, .18], 0xad6637);
    wood.add([1.32, .55, 0], [.49, .18, .35], 0x72a448);
    wood.add([2.83, .49, .19], [.5, .18, .35], 0xa5be47);
    for (const offset of [1.6, 1.82]) {
        wood.add([offset, 0, 0], [.09, .55, .5], 0xffc552);
    }
    const branch = wood.createMesh(null);
    branch.name = 'Fallen branch';
    branch.position.set(x - width / 2, .24, z);
    return branch;
}

interface ShoreFrame {
    readonly frame: SoloFrame;
    readonly objects: ReadonlyMap<string, CreationMesh>;
    readonly residents: boolean;
    readonly reduced: boolean;
}
export class ShoreLife extends THREE.Group {
    private readonly crest = new THREE.Color(0xbbfff3);
    private readonly stone = new THREE.Color(0xd6c794);
    private readonly branch = createBranch();
    private readonly cove = new ShellCove();
    private readonly rockBounds = new THREE.Box3().setFromObject(this.cove.rock).expandByScalar(.2);
    private readonly sight = new THREE.Ray();
    private readonly hit = new THREE.Vector3();
    private readonly motion = new ShoreMotion();
    private readonly details = shoreDetails();
    private readonly size = new WeakMap<WorldObject, number>();
    private readonly transform = new THREE.Object3D();
    constructor() {
        super();
        this.add(this.cove, this.details, this.branch);
    }

    draw({ frame, objects, residents, reduced }: ShoreFrame) {
        const { tick } = frame;
        this.branch.visible = frame.branchLift !== undefined;
        const lift = frame.branchLift ?? 0;
        this.branch.rotation.z = (reduced ? Math.floor(lift) : lift) * Math.PI / 2;
        this.motion.advance(tick);
        const { x, y, z } = frame.camera;
        this.sight.origin.set(x, y, z);
        this.cove.rock.visible = !this.rockBounds.containsPoint(this.sight.origin);
        for (const pose of frame.poses) {
            const item = objects.get(pose.id)?.item;
            // Decoration must not hide the player's drawing from its chase camera.
            if (this.cove.rock.visible && (pose.id === frame.occupied || (!frame.occupied && item?.swim))) {
                const direction = this.sight.direction.set(pose.x - x, pose.y - y, pose.z - z);
                const distance = direction.length();
                direction.normalize();
                // Swimming uses a centred chase view without occupying the fish.
                const ahead = -direction.x * Math.sin(frame.camera.yaw) - direction.z * Math.cos(frame.camera.yaw);
                if (
                    (frame.occupied || (distance < 16 && ahead > .7)) &&
                    this.sight.intersectBox(this.rockBounds, this.hit) &&
                    this.hit.distanceTo(this.sight.origin) < distance
                ) {
                    this.cove.rock.visible = false;
                }
            }
            if (item?.swim) {
                const height = this.size.get(item) ?? swimClearance(item).height;
                this.size.set(item, height);
                if (pose.y >= -height && pose.y <= 0) {
                    this.motion.observe(pose, tick, 'Swim');
                }
            }
            else if (item?.abilities?.enabled.includes('Drive') && Math.abs(pose.y) < .15) {
                this.motion.observe(pose, tick, 'Roll');
            }
        }
        this.cove.draw({ tick, residents, reduced, wake: this.motion.wake });
        this.drawBank(tick, reduced);
    }

    private drawBank(tick: number, reduced: boolean) {
        const part = this.transform;
        for (const [i, x] of stems.entries()) {
            const tilt = reduced ? 0 : this.motion.bend(x, tick);
            const length = .55 + (i % 3) * .18;
            part.rotation.set(-tilt, 0, .16 * (i % 3 - 1));
            part.scale.set(.1, length, .1);
            part.position.set(x, 0, 18.08);
            part.translateY(length / 2);
            part.updateMatrix();
            this.details.setMatrixAt(i, part.matrix);
        }
        const point = this.motion.scatter;
        this.details.count = stems.length;
        if (point && !reduced) {
            const t = (tick - point.tick) / 36;
            for (let i = 0; i < stones; i++) {
                const side = i % 2 ? 1 : -1;
                const forward = t * (i + 3) / 8;
                const across = side * (.4 + t * .9);
                const height = Math.sin(t * Math.PI) * (.18 + i * .05);
                part.position.set(
                    point.x + forward * point.dx - across * point.dz,
                    height,
                    point.z + forward * point.dz + across * point.dx
                );
                part.rotation.set(t * 5, i, side * t * 3);
                part.scale.setScalar(.14 * (1 - t * t));
                part.updateMatrix();
                this.details.setColorAt(this.details.count, this.stone);
                this.details.setMatrixAt(this.details.count++, part.matrix);
            }
        }
        const ripple = !reduced && this.motion.ripple(tick);
        if (ripple) {
            this.drawRipple(ripple);
        }
        this.details.instanceMatrix.needsUpdate = true;
        this.details.instanceColor!.needsUpdate = true;
    }

    private drawRipple({ x, z, radius }: { x: number; z: number; radius: number; }) {
        const part = this.transform;
        const { minX, maxX, minZ, maxZ } = shellApproach;
        for (let i = 0; i < crests; i++) {
            const angle = (i / (crests - 1) - .5) * Math.PI;
            const px = x + radius * Math.sin(angle);
            const pz = z - radius * Math.cos(angle);
            if (px < minX + .15 || px >= maxX - .15 || pz < minZ + .15 || pz >= maxZ - .15) {
                continue;
            }
            part.position.set(px, .025, pz);
            part.rotation.set(0, -angle, 0);
            part.scale.set(Math.min(.28, radius * .12), .025, .07);
            part.updateMatrix();
            this.details.setMatrixAt(this.details.count, part.matrix);
            this.details.setColorAt(this.details.count++, this.crest);
        }
    }

    dispose() {
        this.removeFromParent();
        disposeTree(this);
    }
}
