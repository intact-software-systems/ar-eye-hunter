import type { PlayFrame, SoloPlay } from '../../../play/solo-play.ts';
import type { CompanionChoice } from '../../../world/companion-choice.ts';
import type { FjordWorld, WorldObject } from '../../../world/fjord-world.ts';

export function createShellMemory(play: SoloPlay, choice: CompanionChoice) {
    let found: { friend: WorldObject; until: number; } | undefined;
    return function visit (frame: PlayFrame, worlds: readonly FjordWorld[]) {
        const friend = play.shoreFriend;
        if (!friend) {
            return;
        }
        const { bond } = choice.snapshot();
        if (
            !bond?.travelling || bond.object !== friend.id ||
            !worlds.find((world) => world.id === bond.world)?.objects.includes(friend)
        ) {
            return;
        }
        const discoveries = bond.discoveries ?? [];
        if (!discoveries.includes('Shell')) {
            void choice.choose({ ...bond, discoveries: [...discoveries, 'Shell'] });
            found = { friend, until: frame.tick + 180 };
        }
        if (found?.friend === friend && frame.tick < found.until) {
            return 'Shell found together · My companion → Decorate house';
        }
    };
}
