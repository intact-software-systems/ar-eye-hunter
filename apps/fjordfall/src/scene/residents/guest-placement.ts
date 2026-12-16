import * as THREE from 'three';

import {
    AREA,
    BLOCK_SIZE,
    computeVolume,
    GRID_SIZE
} from '../../drawing/extrusion.ts';
import type { ResidentGuest } from '../../play/resident-guest.ts';
import type { PlayFrame } from '../../play/solo-play.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';

interface Landing {
    readonly x: number;
    readonly z: number;
    readonly drop: number;
    readonly scale: number;
}

export class GuestPlacement {
    private readonly world: FjordWorld;
    private landing?: Landing;
    private target?: WorldObject;

    constructor(world: FjordWorld) {
        this.world = world;
    }

    place(root: THREE.Group, frame: PlayFrame, reduced: boolean) {
        const guest = frame.guest;
        if (!guest) {
            return;
        }
        const pose = frame.poses.find((item) => item.id === guest.id);
        if (!pose) {
            return;
        }
        if (this.target?.id !== guest.id) {
            this.target = this.world.objects.find((item) => item.id === guest.id);
            this.landing = undefined;
        }
        if (!this.target) {
            return;
        }
        root.visible = true;
        root.rotation.set(pose.rx, pose.yaw, pose.rz, 'YXZ');
        root.position.set(pose.x, pose.y, pose.z);
        if (guest.kind === 'pass') {
            const elapsed = frame.tick - guest.start;
            const progress = THREE.MathUtils.smoothstep(elapsed, 0, 100);
            const length = guest.depth + 1.3;
            const metres = reduced ? 0 : progress * length;
            root.translateZ((.5 - progress) * length);
            const turn = reduced ? Number(progress === 1) : THREE.MathUtils.smoothstep(elapsed, 98, 120);
            root.rotateY(Math.PI * (1 - turn));
            root.position.y = guest.deck + (reduced ? 0 : .075 * Math.abs(Math.sin(progress * Math.PI * 5)));
            root.scale.setScalar(Math.min(.88, guest.width * .56));
            return metres;
        }

        const ride = guest.kind === 'ride';
        this.landing ??= computeLanding(this.target, guest);
        const { x, drop, z, scale } = this.landing;
        root.translateX(x);
        root.translateZ(z);
        root.translateY(guest.deck - pose.y - drop);
        root.scale.setScalar(scale);
        if (ride) {
            // The passenger looks back at the player in chase view.
            root.rotateY(this.target.forward * Math.PI / 2);
            const { x, y, z } = root.position;
            const camera = frame.camera;
            root.visible = Math.hypot(camera.x - x, camera.y - (y + .6 * scale), camera.z - z) > .84 * scale;
        }
        return 0;
    }
}

// Find the top painted block near the front of the seat or beside the driver.
// The bounding box also contains the seat back and empty space around the roof.
function computeLanding(item: WorldObject, guest: ResidentGuest): Landing {
    const volume = computeVolume(item.sketch);
    const unit = BLOCK_SIZE * (item.scale ?? 1);
    const ride = guest.kind === 'ride';
    const besidePlayer = ride && item.abilities?.rideable;
    const span = Math.max(guest.width, guest.depth);
    const scale = besidePlayer
        ? Math.min(.72, Math.max(.35, (span - .64) / 3))
        : ride
        ? Math.min(.78, Math.max(.35, span * .49))
        : Math.min(.84, guest.depth * .91);
    const x = besidePlayer && guest.width >= guest.depth ? .34 + .78 * scale : 0;
    const z = besidePlayer && guest.depth > guest.width ? .34 + .78 * scale : ride ? 0 : guest.depth * .16;
    const column = Math.min(volume.maxX, Math.round((volume.minX + volume.maxX) / 2 + x / unit));
    const slice = Math.min(volume.maxZ, Math.round((volume.minZ + volume.maxZ) / 2 + z / unit));
    for (let row = volume.minRow; row <= volume.maxRow; row++) {
        if (volume.cells[slice * AREA + row * GRID_SIZE + column]) {
            return { x, z, drop: (row - volume.minRow) * unit, scale };
        }
    }
    return { x, z, drop: 0, scale };
}
