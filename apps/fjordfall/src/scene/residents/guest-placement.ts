import * as THREE from 'three';

import type { PlayFrame } from '../../play/solo-play.ts';
import { computeGuestLanding, type GuestLanding } from '../../play/village/resident-guest.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';

export class GuestPlacement {
    private readonly world: FjordWorld;
    private landing?: GuestLanding;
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
        this.landing ??= computeGuestLanding(this.target, guest.kind);
        if (!this.landing) {
            return;
        }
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
