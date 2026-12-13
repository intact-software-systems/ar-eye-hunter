import type { SoloPlay, WalkingView } from '../play/solo-play.ts';
import type { FjordWorld } from '../world/fjord-world.ts';

export class ReturnToPlay {
    private saved?: { world: string; fish: string; view: WalkingView; };
    remember(world: FjordWorld, fish: string, play: SoloPlay) {
        const view = play.walkingView();
        this.saved = view ? { world: world.id, fish, view } : undefined;
    }
    available(world: FjordWorld) {
        const saved = this.saved;
        return !!saved && !world.game && saved.world === world.id &&
            world.objects.some((item) => item.id === saved.fish && item.swim);
    }
    clear() {
        this.saved = undefined;
    }
    resume(world: FjordWorld, play: SoloPlay) {
        if (this.saved && this.available(world)) {
            play.restoreWalk(this.saved.view);
        }
        this.clear();
    }
}
