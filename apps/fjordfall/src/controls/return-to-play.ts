import { computeSize, computeVolume } from '../drawing/extrusion.ts';
import type { SoloPlay, WalkingView } from '../play/solo-play.ts';
import type { SwimmerView } from '../play/swimming/swimmer-view.ts';
import { inside } from '../terrain/voxel-world.ts';
import { COVE_GROUND } from '../world/cove.ts';
import type {
    FjordWorld,
    GroundPoint,
    WorldObject
} from '../world/fjord-world.ts';
import { computeFootprint, projectedRadius } from '../world/geometry/footprint.ts';
import { placementSizes } from '../world/placement/placement-sizes.ts';
import { computePlacementPreview } from '../world/studio-view.ts';

interface ResidentPlacement {
    readonly pending: WorldObject;
    readonly resident: GroundPoint;
}

export namespace ReturnToPlay {
    export type HomeAction = 'Home' | 'Continue' | 'Open';

    export interface RememberInput {
        readonly world: FjordWorld;
        readonly play: SoloPlay;
        readonly creation?: string;
        readonly idea?: string;
    }

    export interface Suspended {
        readonly world: FjordWorld;
        readonly play: SoloPlay;
        readonly adventure: boolean;
        readonly subject: string | undefined;
        readonly occupied: string | undefined;
        readonly swimmer: SwimmerView | undefined;
        readonly progress: string | undefined;
    }

    export interface ResumeCue {
        readonly label: string;
        readonly item: WorldObject | undefined;
    }
}

export class ReturnToPlay {
    borrowedVersion?: string;
    private suspended?: ReturnToPlay.Suspended;
    private saved?: {
        world: string;
        creation: string | undefined;
        idea?: string;
        view: WalkingView;
        bank: GroundPoint | undefined;
    };
    // Only a round trip through Home in the same unmodified project may retain a live simulation.
    navigateHome(world: FjordWorld, action: ReturnToPlay.HomeAction) {
        if (this.suspended?.world !== world || (action === 'Open' && !this.suspended.adventure)) {
            this.clear();
        }
    }
    suspend(session: ReturnToPlay.Suspended) {
        this.clear();
        this.suspended = session;
    }
    resumeCue(world: FjordWorld): ReturnToPlay.ResumeCue | undefined {
        const session = this.suspended;
        if (session?.world !== world) {
            return;
        }
        const stage = session.progress?.match(/^Quest (\d+) \/ (\d+)/);
        const target = session.adventure ? session.subject : session.occupied ?? session.subject;
        return {
            label: stage ? 'Resume ' + stage[1] + '/' + stage[2] : 'Resume',
            item: world.objects.find((item) => item.id === target)
        };
    }
    takeSession(world: FjordWorld) {
        const session = this.suspended;
        this.suspended = undefined;
        return session?.world === world ? session : undefined;
    }
    remember({ world, play, creation, idea }: ReturnToPlay.RememberInput) {
        const view = play.walkingView();
        this.saved = view ? { world: world.id, creation, idea, view, bank: play.bridgeReturnBank() } : undefined;
        return this.buildSpot(world);
    }
    buildSpot(world: FjordWorld, borrowed?: ResidentPlacement) {
        if (!this.saved || this.saved.creation !== undefined || !this.available(world)) {
            return;
        }
        if (borrowed) {
            const { pending, resident } = borrowed;
            if (pending.swim) {
                // The swim preview already found water that fits this drawing.
                return;
            }
            const volume = computeVolume(pending.sketch);
            const size = computeSize(volume);
            const limit = 1.2 / Math.max(size.width, size.height, size.depth);
            const scale = Math.min(
                pending.scale ?? 1,
                placementSizes.findLast((value) => value <= limit) ?? placementSizes[0]
            );
            const footprint = computeFootprint({ ...pending, scale }, volume);
            // Keep the copy clear of the phone controls and behind the resident’s two-metre clearing.
            const setback = 1.1 + projectedRadius(footprint, Math.PI / 2);
            const x = resident.x === 0 ? 1.5 - projectedRadius(footprint, 0) : -Math.sign(resident.x) * .3;
            const spot = { x, z: resident.z - setback, scale };
            const preview = computePlacementPreview(world, 'copy', { pending: { ...pending, ...spot } });
            if (preview.pending && !preview.invalid) {
                return spot;
            }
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
        this.suspended = undefined;
        this.saved = undefined;
        this.borrowedVersion = undefined;
    }
    placedIdea(world: FjordWorld) {
        const idea = this.saved?.idea;
        if (idea && this.available(world) && world.objects.some((item) => item.id === idea)) {
            return idea;
        }
    }
    resume(world: FjordWorld, play: SoloPlay) {
        let creation: string | undefined;
        if (this.saved && this.available(world)) {
            creation = this.saved.creation;
            // Build from the live view, but the temporary deck is gone when play resumes.
            play.restoreWalk({ ...this.saved.view, ...this.saved.bank });
        }
        this.clear();
        return creation;
    }
}
