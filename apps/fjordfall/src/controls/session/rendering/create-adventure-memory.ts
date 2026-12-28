import { adventureFor } from '../../../games/create-adventure.ts';
import type { PlayFrame, SoloPlay } from '../../../play/solo-play.ts';
import type { CompanionChoice } from '../../../world/companion-choice.ts';
import type { FjordWorld } from '../../../world/fjord-world.ts';

export function createAdventureMemory(world: FjordWorld, play: SoloPlay, choice: CompanionChoice) {
    const adventure = adventureFor(world);
    if (adventure !== 'Rescue' && adventure !== 'The Lost Lighthouse') {
        return;
    }
    const pickup = world.game!.objectives[0];
    const found = adventure === 'Rescue' ? 'Trout' : 'Sunstone';
    let collected = false;
    return function visit (frame: PlayFrame, worlds: readonly FjordWorld[]) {
        if (collected || !frame.game) {
            return;
        }
        // Consume the pickup once, even when the scout is absent. A later invitation cannot claim it.
        collected = frame.game.inventory.includes(found);
        const scout = play.adventureScout;
        const { bond } = choice.snapshot();
        if (!scout || !bond?.travelling || bond.object !== scout.id) {
            return;
        }
        const home = worlds.find((slot) => slot.id === bond.world);
        if (!home?.objects.includes(scout)) {
            return;
        }
        const discoveries = bond.discoveries ?? [];
        if (collected && !discoveries.includes(found)) {
            void choice.choose({ ...bond, discoveries: [...discoveries, found] });
        }
        if (play.companionTarget !== pickup.object || !discoveries.includes(found)) {
            return;
        }
        const goal = frame.poses.find((pose) => pose.id === pickup.object);
        const player = play.walkingView() ?? frame.poses.find((pose) => pose.id === frame.occupied);
        if (goal && player && Math.hypot(goal.x - player.x, goal.z - player.z) <= 10) {
            return found === 'Trout' ? 'We found the trout here!' : 'We found the Sunstone here!';
        }
    };
}
