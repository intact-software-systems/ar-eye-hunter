import type { SoloPlay, WalkingView } from '../play/solo-play.ts';
import type { FjordWorld } from '../world/fjord-world.ts';

export class ReturnToPlay {
    private saved?: { world: string; creation: string; view: WalkingView; };
    remember(world: FjordWorld, creation: string, play: SoloPlay) {
        const view = play.walkingView();
        this.saved = view ? { world: world.id, creation, view } : undefined;
    }
    available(world: FjordWorld) {
        const saved = this.saved;
        return !!saved && !world.game && saved.world === world.id &&
            world.objects.some((item) => item.id === saved.creation);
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
