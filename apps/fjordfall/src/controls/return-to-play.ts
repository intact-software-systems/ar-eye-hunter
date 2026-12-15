import type { SoloPlay, WalkingView } from '../play/solo-play.ts';
import { inside } from '../terrain/voxel-world.ts';
import { COVE_GROUND } from '../world/cove.ts';
import type { FjordWorld } from '../world/fjord-world.ts';

export class ReturnToPlay {
    borrowedVersion?: string;
    private saved?: { world: string; creation: string | undefined; view: WalkingView; };
    remember(world: FjordWorld, creation: string | undefined, play: SoloPlay) {
        const view = play.walkingView();
        this.saved = view ? { world: world.id, creation, view } : undefined;
        return this.buildSpot(world);
    }
    buildSpot(world: FjordWorld) {
        if (!this.saved || this.saved.creation !== undefined || !this.available(world)) {
            return;
        }
        const { x, z, yaw } = this.saved.view;
        for (let distance = 4; distance > 0; distance -= .5) {
            const px = x - distance * Math.sin(yaw), pz = z - distance * Math.cos(yaw);
            const valid = world.terrain
                ? inside(world.terrain, px, pz)
                : COVE_GROUND.some((area) => px >= area.minX && px < area.maxX && pz >= area.minZ && pz < area.maxZ);
            if (valid) {
                return { x: px, z: pz };
            }
        }
        return { x, z };
    }
    available(world: FjordWorld) {
        const saved = this.saved;
        return !!saved && !world.game && saved.world === world.id &&
            (saved.creation === undefined || world.objects.some((item) => item.id === saved.creation));
    }
    clear() {
        this.saved = undefined;
        this.borrowedVersion = undefined;
    }
    resume(world: FjordWorld, play: SoloPlay) {
        if (this.saved && this.available(world)) {
            play.restoreWalk(this.saved.view);
        }
        this.clear();
    }
}
